/**
 * 跨平台系统字体定位与纯矢量文字轮廓生成引擎（基于 fontkit）。
 *
 * 核心能力：
 * 1) 惰性扫描 macOS / Windows / Linux 系统字体目录（含 macOS AssetsV2 中的 PingFang/Kaiti/Yuanti）；
 * 2) 解析 CSS font-family 字体栈与字重/斜体偏好，为每个字符自动匹配可用回退字体（不缺字、不乱码）；
 * 3) 将字形轮廓直接转换为 PDF 三次贝塞尔矢量路径并封装为 Form XObject，放大 6400% 绝对锐利，
 *    且体积仅 1–3 KB，支持全文档跨页/平铺复用；
 * 4) 用纯矢量半透明浅色细描边取代会触发低 DPI 光栅化的 CSS text-shadow。
 */

import * as fsp from "node:fs/promises"
import * as os from "node:os"
import * as path from "node:path"
import * as fontkit from "fontkit"
import type { Font, FontCollection, Glyph } from "fontkit"
import { fmt, hexToRgb, PdfDocumentBuilder } from "./pdf-writer.cjs"
import type { PdfWatermarkElement } from "./pdf.cjs"

interface IndexedFontEntry {
  filePath: string
  postscriptName: string
  familyLower: string
  weight: number
  italic: boolean
  isCollection: boolean
}

const SYSTEM_GENERIC_FALLBACKS: Record<string, string[]> = {
  "system-ui": ["PingFang SC", "Microsoft YaHei", "SF Pro Text", "SF Pro", "Segoe UI", "Noto Sans CJK SC", "Hiragino Sans GB", "Arial"],
  "-apple-system": ["PingFang SC", "SF Pro Text", "SF Pro", "Hiragino Sans GB", "Arial"],
  "sans-serif": ["PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", "Hiragino Sans GB", "Heiti SC", "Arial", "Helvetica"],
  "serif": ["Songti SC", "SimSun", "Noto Serif CJK SC", "Georgia", "Times New Roman", "Times"],
  "monospace": ["SFMono-Regular", "SF Mono", "Menlo", "Consolas", "Courier New", "PingFang SC"],
  "cursive": ["Comic Sans MS", "Chalkboard SE", "Segoe Print", "Kaiti SC", "KaiTi", "PingFang SC"],
}

/** 全局绝对兜底字体（覆盖中英文、标点、数字） */
const GLOBAL_FALLBACK_FAMILIES = [
  "PingFang SC",
  "Hiragino Sans GB",
  "Heiti SC",
  "STHeiti",
  "Microsoft YaHei",
  "Noto Sans CJK SC",
  "Songti SC",
  "SimSun",
  "Arial Unicode MS",
  "SF Pro Text",
  "Arial",
  "Helvetica",
  "Menlo",
]

/** CSS 字体名 → 磁盘常见家族名别名映射 */
const FAMILY_ALIASES: Record<string, string[]> = {
  "sfmono-regular": ["sf mono", "sfnsmono", "sfmono-regular", "menlo"],
  "sf mono": ["sf mono", "sfnsmono", "menlo"],
  "pingfang sc": ["pingfang sc", "pingfang"],
  "songti sc": ["songti sc", "stsong", "songti"],
  "kaiti sc": ["kaiti sc", "stkaiti", "kaiti"],
  "yuanti sc": ["yuanti sc", "styuanti", "yuanti"],
  "heiti sc": ["heiti sc", "stheiti", "heiti"],
  "microsoft yahei": ["microsoft yahei", "msyh"],
  "simsun": ["simsun", "songti sc"],
  "kaiti": ["kaiti", "kaiti sc", "stkaiti"],
  "youyuan": ["youyuan", "yuanti sc"],
}

let fontIndexPromise: Promise<Map<string, IndexedFontEntry[]>> | null = null
const loadedFontCache = new Map<string, Font>()

async function collectFontFiles(dir: string, maxDepth: number, out: string[]) {
  if (maxDepth < 0) return
  let entries
  try {
    entries = await fsp.readdir(dir, { withFileTypes: true })
  } catch {
    return
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      // macOS AssetsV2 只扫描 Font* 目录，避免遍历无关系统资源
      if (dir === "/System/Library/AssetsV2" && !entry.name.startsWith("com_apple_MobileAsset_Font")) {
        continue
      }
      await collectFontFiles(full, maxDepth - 1, out)
    } else if (entry.isFile() && /\.(ttc|ttf|otf)$/i.test(entry.name)) {
      out.push(full)
    }
  }
}

function getSystemFontRoots(): Array<{ dir: string; depth: number }> {
  const home = os.homedir()
  if (process.platform === "darwin") {
    return [
      { dir: "/System/Library/Fonts", depth: 2 },
      { dir: "/System/Library/AssetsV2", depth: 3 },
      { dir: "/Library/Fonts", depth: 2 },
      { dir: path.join(home, "Library/Fonts"), depth: 2 },
    ]
  }
  if (process.platform === "win32") {
    const winDir = process.env.WINDIR || "C:\\Windows"
    const localAppData = process.env.LOCALAPPDATA || path.join(home, "AppData/Local")
    return [
      { dir: path.join(winDir, "Fonts"), depth: 1 },
      { dir: path.join(localAppData, "Microsoft/Windows/Fonts"), depth: 1 },
    ]
  }
  return [
    { dir: "/usr/share/fonts", depth: 3 },
    { dir: "/usr/local/share/fonts", depth: 3 },
    { dir: path.join(home, ".local/share/fonts"), depth: 3 },
    { dir: path.join(home, ".fonts"), depth: 3 },
  ]
}

function addToIndex(map: Map<string, IndexedFontEntry[]>, family: string, entry: IndexedFontEntry) {
  const key = family.trim().toLowerCase()
  if (!key) return
  let list = map.get(key)
  if (!list) {
    list = []
    map.set(key, list)
  }
  list.push(entry)
}

function isFontCollection(obj: Font | FontCollection): obj is FontCollection {
  return "fonts" in obj && Array.isArray((obj as FontCollection).fonts)
}

function indexSingleFontFace(map: Map<string, IndexedFontEntry[]>, font: Font, filePath: string, isCollection: boolean) {
  const familyName = (font.familyName || "").trim()
  const fullName = (font.fullName || "").trim()
  const subfamily = (font.subfamilyName || "").toLowerCase()
  const weight = Number(font["OS/2"]?.usWeightClass) || (subfamily.includes("bold") ? 700 : 400)
  const italic = Boolean(font["OS/2"]?.fsSelection?.italic || font["OS/2"]?.fsSelection?.oblique || /italic|oblique/i.test(subfamily))

  const entry: IndexedFontEntry = {
    filePath,
    postscriptName: font.postscriptName,
    familyLower: familyName.toLowerCase(),
    weight,
    italic,
    isCollection,
  }
  addToIndex(map, familyName, entry)
  if (fullName && fullName.toLowerCase() !== familyName.toLowerCase()) {
    addToIndex(map, fullName, entry)
  }
  // 把文件基本名也登记为索引键，方便识别 SFNS.ttf / Songti.ttc 等
  const baseName = path.basename(filePath, path.extname(filePath)).toLowerCase()
  if (baseName) addToIndex(map, baseName, entry)
}

async function buildFontIndex(): Promise<Map<string, IndexedFontEntry[]>> {
  const files: string[] = []
  for (const root of getSystemFontRoots()) {
    await collectFontFiles(root.dir, root.depth, files)
  }

  const index = new Map<string, IndexedFontEntry[]>()
  for (const filePath of files) {
    try {
      const opened = await fontkit.open(filePath)
      if (isFontCollection(opened)) {
        for (const face of opened.fonts) {
          indexSingleFontFace(index, face, filePath, true)
        }
      } else {
        indexSingleFontFace(index, opened, filePath, false)
      }
    } catch {
      // 个别损坏或非标准字体直接跳过
    }
  }
  return index
}

async function getFontIndex(): Promise<Map<string, IndexedFontEntry[]>> {
  if (!fontIndexPromise) {
    fontIndexPromise = buildFontIndex()
  }
  return fontIndexPromise
}

async function loadFontFromEntry(entry: IndexedFontEntry): Promise<Font | null> {
  const cacheKey = `${entry.filePath}::${entry.postscriptName}`
  const cached = loadedFontCache.get(cacheKey)
  if (cached) return cached

  try {
    const opened = entry.isCollection
      ? await fontkit.open(entry.filePath, entry.postscriptName)
      : await fontkit.open(entry.filePath)
    if (isFontCollection(opened)) {
      const face = opened.fonts.find((f) => f.postscriptName === entry.postscriptName) ?? opened.fonts[0]
      if (!face) return null
      loadedFontCache.set(cacheKey, face)
      return face
    }
    loadedFontCache.set(cacheKey, opened)
    return opened
  } catch {
    return null
  }
}

/** 解析 CSS font-family 字符串并展开通用族与全局兜底链 */
function parseFontFamilyList(fontFamilyCss: string | undefined): string[] {
  const rawList = (fontFamilyCss ?? "")
    .split(",")
    .map((item) => item.trim().replace(/^["']|["']$/g, ""))
    .filter(Boolean)

  const expanded: string[] = []
  const seen = new Set<string>()
  const pushName = (name: string) => {
    const low = name.toLowerCase()
    if (!seen.has(low)) {
      seen.add(low)
      expanded.push(name)
    }
  }

  for (const name of rawList) {
    const low = name.toLowerCase()
    if (SYSTEM_GENERIC_FALLBACKS[low]) {
      for (const mapped of SYSTEM_GENERIC_FALLBACKS[low]) pushName(mapped)
    } else {
      pushName(name)
    }
  }
  for (const fb of GLOBAL_FALLBACK_FAMILIES) pushName(fb)
  return expanded
}

/** 按家族名、字重、斜体挑选最匹配字体链 */
async function resolveFontFallbackChain(
  fontFamilyCss: string | undefined,
  targetWeight: number,
  targetItalic: boolean,
): Promise<Font[]> {
  const index = await getFontIndex()
  const families = parseFontFamilyList(fontFamilyCss)
  const resolved: Font[] = []
  const seenPostscript = new Set<string>()

  const pickBestEntry = (entries: IndexedFontEntry[], preferredLower: string): IndexedFontEntry | null => {
    if (entries.length === 0) return null
    let best = entries[0]
    let bestScore = Infinity
    for (const e of entries) {
      const exactFamilyPenalty = e.familyLower === preferredLower ? 0 : 2000
      const italicPenalty = e.italic === targetItalic ? 0 : 1500
      const weightDiff = Math.abs(e.weight - targetWeight)
      const score = exactFamilyPenalty + italicPenalty + weightDiff
      if (score < bestScore) {
        bestScore = score
        best = e
      }
    }
    return best
  }

  for (const family of families) {
    const low = family.toLowerCase()
    const lookupKeys = [low, ...(FAMILY_ALIASES[low] ?? [])]
    for (const key of lookupKeys) {
      const entries = index.get(key)
      if (!entries || entries.length === 0) continue
      const best = pickBestEntry(entries, key)
      if (!best || seenPostscript.has(best.postscriptName)) continue
      const font = await loadFontFromEntry(best)
      if (font) {
        seenPostscript.add(font.postscriptName)
        resolved.push(font)
      }
    }
  }

  // 若仍空，任意取索引中第一个可用字体兜底
  if (resolved.length === 0) {
    for (const entries of index.values()) {
      for (const entry of entries) {
        const font = await loadFontFromEntry(entry)
        if (font) {
          resolved.push(font)
          return resolved
        }
      }
    }
  }

  return resolved
}

/** 为单行文本按 codePoint 切分成连续字体段，确保不缺字 */
function segmentLineByFont(line: string, chain: Font[]): Array<{ font: Font; text: string }> {
  const segments: Array<{ font: Font; text: string }> = []
  if (!line || chain.length === 0) return segments

  let currentFont: Font | null = null
  let currentText = ""

  for (const ch of line) {
    const cp = ch.codePointAt(0) ?? 32
    let picked = chain[0]
    for (const font of chain) {
      try {
        if (font.hasGlyphForCodePoint(cp)) {
          picked = font
          break
        }
      } catch {
        // 忽略个别字库表异常
      }
    }
    if (currentFont === picked) {
      currentText += ch
    } else {
      if (currentFont && currentText) segments.push({ font: currentFont, text: currentText })
      currentFont = picked
      currentText = ch
    }
  }
  if (currentFont && currentText) segments.push({ font: currentFont, text: currentText })
  return segments
}

/** 把单个字形轮廓转为 PDF 路径操作（TrueType 二次贝塞尔无损升阶为三次贝塞尔） */
function glyphPathToPdfOps(
  glyph: Glyph,
  originX: number,
  originY: number,
  scale: number,
  syntheticSkew: number,
): string {
  const cmds = glyph.path?.commands
  if (!cmds || cmds.length === 0) return ""

  const tx = (x: number, y: number) => originX + (x + y * syntheticSkew) * scale
  const ty = (y: number) => originY + y * scale

  const parts: string[] = []
  let curX = 0
  let curY = 0

  for (const cmd of cmds) {
    const a = cmd.args
    if (cmd.command === "moveTo") {
      curX = a[0]
      curY = a[1]
      parts.push(`${fmt(tx(curX, curY))} ${fmt(ty(curY))} m`)
    } else if (cmd.command === "lineTo") {
      curX = a[0]
      curY = a[1]
      parts.push(`${fmt(tx(curX, curY))} ${fmt(ty(curY))} l`)
    } else if (cmd.command === "quadraticCurveTo") {
      const qx = a[0]
      const qy = a[1]
      const ex = a[2]
      const ey = a[3]
      // 二次贝塞尔 (P0, Q, E) 精确等价升阶为三次贝塞尔 (P0, C1, C2, E)
      const c1x = curX + (2 / 3) * (qx - curX)
      const c1y = curY + (2 / 3) * (qy - curY)
      const c2x = ex + (2 / 3) * (qx - ex)
      const c2y = ey + (2 / 3) * (qy - ey)
      parts.push(
        `${fmt(tx(c1x, c1y))} ${fmt(ty(c1y))} ${fmt(tx(c2x, c2y))} ${fmt(ty(c2y))} ${fmt(tx(ex, ey))} ${fmt(ty(ey))} c`,
      )
      curX = ex
      curY = ey
    } else if (cmd.command === "bezierCurveTo") {
      parts.push(
        `${fmt(tx(a[0], a[1]))} ${fmt(ty(a[1]))} ${fmt(tx(a[2], a[3]))} ${fmt(ty(a[3]))} ${fmt(tx(a[4], a[5]))} ${fmt(ty(a[5]))} c`,
      )
      curX = a[4]
      curY = a[5]
    } else if (cmd.command === "closePath") {
      parts.push("h")
    }
  }
  return parts.join(" ")
}

function clamp(value: number, min: number, max: number) {
  if (!Number.isFinite(value)) return min
  return Math.min(max, Math.max(min, value))
}

export interface BuiltTextForm {
  formName: string
  /** 视觉包围盒宽高（不含 scaleX/scaleY），供定位参考 */
  widthPt: number
  heightPt: number
}

/**
 * 将文字水印元素转为纯矢量 PDF Form XObject（以 (0,0) 为元素中心）。
 * 返回注册后的 Form XObject 名称，可直接通过 cm + Do 无限次复用。
 */
export async function buildTextVectorForm(
  doc: PdfDocumentBuilder,
  element: PdfWatermarkElement,
  pageWidthPt: number,
): Promise<BuiltTextForm | null> {
  const rawText = element.text ?? ""
  if (!rawText.trim()) return null

  const displayText = element.textCase === "upper" ? rawText.toUpperCase() : rawText
  const sizePt = (pageWidthPt * clamp(Number(element.sizePercent), 1, 100)) / 100
  const targetWeight = Math.round(clamp(Number(element.fontWeight ?? 600), 100, 900) / 100) * 100
  const targetItalic = Boolean(element.italic)
  const align = element.align === "left" || element.align === "right" ? element.align : "center"
  const lineHeightPt = sizePt * (1.2 + clamp(Number(element.lineHeight ?? 0), 0, 200) / 100)
  const letterSpacingPt = (sizePt * clamp(Number(element.letterSpacing ?? 0), 0, 100)) / 100
  const elementOpacity = clamp(Number(element.opacity ?? 30), 0, 100) / 100
  const [r, g, b] = hexToRgb(element.color, [17 / 255, 17 / 255, 17 / 255])

  const dedupeKey = JSON.stringify({
    k: "text",
    displayText,
    sizePt: Number(sizePt.toFixed(4)),
    fontFamily: element.fontFamily ?? "",
    targetWeight,
    targetItalic,
    align,
    lineHeightPt: Number(lineHeightPt.toFixed(4)),
    letterSpacingPt: Number(letterSpacingPt.toFixed(4)),
    color: element.color ?? "#111111",
    opacity: Number(elementOpacity.toFixed(4)),
    underline: Boolean(element.underline),
    strike: Boolean(element.strike),
  })

  const chain = await resolveFontFallbackChain(element.fontFamily, targetWeight, targetItalic)
  if (chain.length === 0) return null

  const primaryFont = chain[0]
  const ascentPt = (Math.max(0, primaryFont.ascent || primaryFont.unitsPerEm * 0.8) / primaryFont.unitsPerEm) * sizePt
  const descentPt = (Math.abs(primaryFont.descent || primaryFont.unitsPerEm * 0.2) / primaryFont.unitsPerEm) * sizePt

  const lines = displayText.split(/\r?\n/)
  const measuredLines: Array<{
    widthPt: number
    runs: Array<{ font: Font; glyphs: Glyph[]; positions: Array<{ xAdvance: number; xOffset: number; yOffset: number }> }>
  }> = []

  for (const line of lines) {
    const segments = segmentLineByFont(line, chain)
    let lineWidth = 0
    let glyphCount = 0
    const runs: Array<{
      font: Font
      glyphs: Glyph[]
      positions: Array<{ xAdvance: number; xOffset: number; yOffset: number }>
    }> = []

    for (const seg of segments) {
      const run = seg.font.layout(seg.text)
      const scale = sizePt / seg.font.unitsPerEm
      for (let i = 0; i < run.glyphs.length; i++) {
        lineWidth += (run.positions[i]?.xAdvance ?? run.glyphs[i].advanceWidth ?? 0) * scale
        glyphCount++
      }
      runs.push({ font: seg.font, glyphs: run.glyphs, positions: run.positions })
    }
    // 字符间距加在相邻字形之间，对齐 Canvas letterSpacing 测量
    if (glyphCount > 1 && letterSpacingPt !== 0) {
      lineWidth += (glyphCount - 1) * letterSpacingPt
    }
    if (lineWidth <= 0) {
      lineWidth = sizePt * 0.25
    }
    measuredLines.push({ widthPt: lineWidth, runs })
  }

  const maxLineWidth = Math.max(1, ...measuredLines.map((l) => l.widthPt))
  const totalHeight = lineHeightPt * lines.length
  const anchorX = align === "left" ? -maxLineWidth / 2 : align === "right" ? maxLineWidth / 2 : 0

  const ops: string[] = []
  const usedGs: string[] = []
  const haloPathOps: string[] = []
  const glyphFillOps: Array<{ path: string; syntheticBoldWidth: number }> = []
  const decoOps: string[] = []

  for (let index = 0; index < measuredLines.length; index++) {
    const lineInfo = measuredLines[index]
    const lineWidth = lineInfo.widthPt
    const startX =
      align === "left" ? anchorX : align === "right" ? anchorX - lineWidth : anchorX - lineWidth / 2
    // PDF Y 轴向上：第一行在最上方；与 Canvas `offsetY = (i - (n-1)/2)*LH + (asc - desc)/2` 精准反向
    const baselineY = ((lines.length - 1) / 2 - index) * lineHeightPt - (ascentPt - descentPt) / 2

    let penX = startX
    let glyphIdxInLine = 0
    for (const run of lineInfo.runs) {
      const font = run.font
      const scale = sizePt / font.unitsPerEm
      const fontWeight = Number(font["OS/2"]?.usWeightClass) || 400
      const fontIsItalic = Boolean(
        font["OS/2"]?.fsSelection?.italic ||
          font["OS/2"]?.fsSelection?.oblique ||
          /italic|oblique/i.test(font.subfamilyName || ""),
      )
      const syntheticSkew = targetItalic && !fontIsItalic ? 0.2125 : 0
      // 若系统字体没有对应粗体 face，用微描边合成粗体
      const syntheticBoldWidth = targetWeight >= 600 && targetWeight - fontWeight >= 150 ? sizePt * 0.025 : 0

      for (let i = 0; i < run.glyphs.length; i++) {
        const glyph = run.glyphs[i]
        const pos = run.positions[i]
        if (glyphIdxInLine > 0 && letterSpacingPt !== 0) {
          penX += letterSpacingPt
        }
        const gx = penX + (pos?.xOffset ?? 0) * scale
        const gy = baselineY + (pos?.yOffset ?? 0) * scale

        const p = glyphPathToPdfOps(glyph, gx, gy, scale, syntheticSkew)
        if (p) {
          haloPathOps.push(p)
          glyphFillOps.push({ path: p, syntheticBoldWidth })
        }
        penX += (pos?.xAdvance ?? glyph.advanceWidth ?? 0) * scale
        glyphIdxInLine++
      }
    }

    // 下划线 / 删除线（纯矢量直线，无晕边）
    if ((element.underline || element.strike) && lineWidth > 0) {
      const decoW = Math.max(0.5, sizePt * 0.06)
      decoOps.push(`${fmt(r)} ${fmt(g)} ${fmt(b)} RG ${fmt(decoW)} w 0 J`)
      if (element.underline) {
        const underlineY = baselineY - sizePt * 0.12
        decoOps.push(`${fmt(startX)} ${fmt(underlineY)} m ${fmt(startX + lineWidth)} ${fmt(underlineY)} l S`)
      }
      if (element.strike) {
        const strikeY = baselineY + sizePt * 0.28
        decoOps.push(`${fmt(startX)} ${fmt(strikeY)} m ${fmt(startX + lineWidth)} ${fmt(strikeY)} l S`)
      }
    }
  }

  // 纯矢量防撞色浅白细描边（替代会触发低 DPI 光栅化的 CSS text-shadow）
  // 在 q...Q 内部设置叠加透明度（0.35 * elementOpacity），出 Q 后自动恢复父级透明度
  if (haloPathOps.length > 0) {
    const haloGs = doc.registerExtGState(0.35 * elementOpacity)
    usedGs.push(haloGs)
    const haloWidth = Math.min(1.44, sizePt * 0.045)
    ops.push(
      `q ${haloGs} gs 1 1 1 RG ${fmt(haloWidth)} w 1 J 1 j`,
      ...haloPathOps,
      `S Q`,
    )
  }

  // 主体字形填充（若需合成粗体则填充+同色细描边 B，否则纯非零环绕填充 f）
  if (glyphFillOps.length > 0) {
    ops.push(`${fmt(r)} ${fmt(g)} ${fmt(b)} rg ${fmt(r)} ${fmt(g)} ${fmt(b)} RG 1 J 1 j`)
    for (const item of glyphFillOps) {
      if (item.syntheticBoldWidth > 0) {
        ops.push(`${fmt(item.syntheticBoldWidth)} w ${item.path} B`)
      } else {
        ops.push(`${item.path} f`)
      }
    }
  }

  if (decoOps.length > 0) {
    ops.push(...decoOps)
  }

  const pad = Math.max(4, sizePt * 0.35)
  const bbox: [number, number, number, number] = [
    -(maxLineWidth / 2 + pad),
    -(totalHeight / 2 + pad),
    maxLineWidth / 2 + pad,
    totalHeight / 2 + pad,
  ]

  const formName = doc.registerFormXObject(dedupeKey, {
    bbox,
    content: ops.join("\n"),
    extGStates: usedGs,
  })

  return { formName, widthPt: maxLineWidth, heightPt: totalHeight }
}
