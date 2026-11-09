import type { LibraryAsset, PdfWatermarkElement, PdfWatermarkSettings } from "@/types/desktop"
import {
  FONT_FAMILY,
  ROTATION_SENSOR_CONFIG,
  TEXT_COLOR,
  TEXT_STYLE_PRESETS_KEY,
} from "./constants"
import { clampNumber } from "./math"
import type { TextStylePreset } from "./types"

/**
 * 生成带方向的圆弧旋转光标（SVG data URI）。
 * rotateDeg 为箭头相对基准方向（向右）的顺时针旋转角度：
 * 左上 -45°、右上 45°、右下 135°、左下 225°，形成与拖动方向一致的光标。
 */
export function buildRotationCursor(rotateDeg: number) {
  const { cursorSize, cursorHotspot, cursorColor, cursorHaloColor } = ROTATION_SENSOR_CONFIG
  // 白色 halo 在下、深色主体在上，保证光标在任意颜色背景上都清晰可见
  const svg =
    `<svg xmlns="http://www.w3.org/2000/svg" width="${cursorSize}" height="${cursorSize}" viewBox="0 0 28 28">` +
    `<g transform="rotate(${rotateDeg} 14 14)">` +
    `<path d="M23 14A9 9 0 1 0 14 23" fill="none" stroke="${cursorHaloColor}" stroke-width="4"/>` +
    `<path d="M23 14A9 9 0 1 0 14 23" fill="none" stroke="${cursorColor}" stroke-width="1.8"/>` +
    `<path d="M19.4 23L13.6 19.4L13.6 26.6Z" fill="${cursorColor}" stroke="${cursorHaloColor}" stroke-width="0.8"/>` +
    `</g></svg>`
  // encodeURIComponent 规避特殊字符导致的浏览器兼容问题；末尾带兜底光标
  return `url("data:image/svg+xml,${encodeURIComponent(svg)}") ${cursorHotspot} ${cursorHotspot}, crosshair`
}

/** 四个角各自的旋转光标（方向与对应角的切线方向一致） */
export const ROTATION_CURSORS = {
  tl: buildRotationCursor(-45),
  tr: buildRotationCursor(45),
  br: buildRotationCursor(135),
  bl: buildRotationCursor(225),
} as const

/** 读取用户保存的文字样式预设；解析失败时回落为空列表，不影响编辑器 */
export function loadTextStylePresets(): TextStylePreset[] {
  try {
    const raw = window.localStorage.getItem(TEXT_STYLE_PRESETS_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw) as TextStylePreset[]
    if (!Array.isArray(parsed)) return []
    return parsed
      .filter((preset) => preset && typeof preset.id === "string" && typeof preset.name === "string" && preset.style)
      .slice(0, 50)
  } catch {
    return []
  }
}

/** 持久化用户自定义文字样式预设 */
export function saveTextStylePresets(presets: TextStylePreset[]) {
  try {
    window.localStorage.setItem(TEXT_STYLE_PRESETS_KEY, JSON.stringify(presets))
  } catch {
    // 存储不可用（隐私模式等）时忽略，不影响编辑
  }
}

/**
 * 生成 Canvas 的 font 字符串：斜体 + 字重 + 字号 + 字体族。
 * 测量与绘制共用同一份配置，避免选中框尺寸与实际文字不一致。
 */
export function canvasFont(element: PdfWatermarkElement, sizePx: number) {
  const weight = Math.round(clampNumber(element.fontWeight, 100, 900, 400) / 100) * 100
  return `${element.italic ? "italic " : ""}${weight} ${sizePx}px ${element.fontFamily || FONT_FAMILY}`
}

/**
 * 冻结配置为历史快照字符串。
 * 统一剔除 tileOffsets（保存时才计算），保证「初始快照」与后续比较口径一致。
 */
export function freezeSettings(source: PdfWatermarkSettings) {
  return JSON.stringify({
    ...source,
    elements: source.elements.map((element) => ({ ...element, tileOffsets: undefined })),
  })
}

/** 生成一个短 id（仅用于界面选中） */
export function createId() {
  return `wm_${Math.random().toString(36).slice(2, 10)}`
}

/** 生成一个组合 id（同组元素共享该 id） */
export function createGroupId() {
  return `grp_${Math.random().toString(36).slice(2, 10)}`
}

/** 新建一个文字元素：默认放在中下部，30% 不透明度；scope=pages 时作为贴图只作用于目标页 */
export function createTextElement(scope: "all" | "pages" = "all", pagePath = ""): PdfWatermarkElement {
  return {
    id: createId(),
    // 作用范围与目标页：水印作用于全部页，贴图只作用于 pagePath 对应图片
    scope,
    pagePaths: scope === "pages" ? [pagePath] : [],
    type: "text",
    // 默认文案按作用范围区分：贴图不出现「水印」字样
    text: scope === "pages" ? "贴图文字" : "水印文字",
    // 默认文字样式：与旧版画布/导出保持一致（系统默认字体、半粗、黑色、无装饰）
    fontFamily: FONT_FAMILY,
    fontWeight: 600,
    italic: false,
    underline: false,
    strike: false,
    color: TEXT_COLOR,
    imagePath: "",
    // 水印默认 30% 更含蓄；贴图是独立素材，默认不透明
    opacity: scope === "pages" ? 100 : 30,
    sizePercent: 14,
    scaleX: 1,
    scaleY: 1,
    xPercent: 50,
    yPercent: 85,
    rotation: 0,
    tile: false,
    tileGap: 5,
    lockAspect: true,
  }
}

/** 新建一个图片元素：默认居中、占满页宽（基准尺寸 100%）、完全不透明（透明度 100%）；scope=pages 时作为贴图 */
export function createImageElement(scope: "all" | "pages" = "all", pagePath = ""): PdfWatermarkElement {
  return {
    id: createId(),
    // 作用范围与目标页：水印作用于全部页，贴图只作用于 pagePath 对应图片
    scope,
    pagePaths: scope === "pages" ? [pagePath] : [],
    type: "image",
    text: "",
    imagePath: "",
    opacity: 100,
    sizePercent: 100,
    scaleX: 1,
    scaleY: 1,
    xPercent: 50,
    yPercent: 50,
    rotation: 0,
    tile: false,
    tileGap: 5,
    lockAspect: true,
  }
}

/**
 * 新建一个手绘/形状元素：绑定到绘制时的页面（页面元素范畴）。
 * 带 shapeKind 的一律归为「形状」，只有铅笔笔迹（没有 shapeKind）才是「手绘」。
 * 笔迹点使用「相对包围盒 0~1」的归一化坐标，元素缩放时图形不变形。
 */
export function createStrokeElement(params: {
  shapeKind?: "rect" | "line" | "arrow" | "ellipse"
  pagePath: string
  points: Array<{ x: number; y: number }>
  aspect: number
  widthPercent: number
  xPercent: number
  yPercent: number
  /** 描边颜色：来自绘制工具调色条 */
  strokeColor: string
  /** 描边线宽（页面宽度百分比）：来自绘制工具调色条 */
  strokeWidth: number
}): PdfWatermarkElement {
  return {
    id: createId(),
    scope: "pages",
    pagePaths: [params.pagePath],
    // 形状菜单添加的元素统一为 shape；铅笔没有 shapeKind，保持 draw
    type: params.shapeKind ? "shape" : "draw",
    shapeKind: params.shapeKind,
    points: params.points,
    aspect: params.aspect,
    strokeColor: params.strokeColor,
    strokeWidth: params.strokeWidth,
    text: "",
    imagePath: "",
    opacity: 100,
    sizePercent: params.widthPercent,
    scaleX: 1,
    scaleY: 1,
    xPercent: params.xPercent,
    yPercent: params.yPercent,
    rotation: 0,
    tile: false,
    tileGap: 5,
    lockAspect: true,
  }
}

/**
 * 用离屏 canvas 测量文本块尺寸：
 * 与画布绘制使用同一套字体配置，保证输入框、落笔元素与最终渲染的定位一致。
 */
export function measureTextBlock(
  text: string,
  fontFamily: string,
  fontWeight: number,
  sizePx: number,
  /** 可选样式：双击编辑已有文字时传入元素自身的斜体与字距，保证输入框宽度与画布一致 */
  options: { italic?: boolean; letterSpacing?: number } = {},
) {
  const lines = text.split(/\r?\n/)
  const context = document.createElement("canvas").getContext("2d")
  if (!context) {
    // 极端环境（无 canvas）下的兜底估算，避免流程中断
    return { width: Math.max(1, sizePx * 0.6 * text.length), height: sizePx * 1.2 * lines.length }
  }
  // 与画布绘制使用完全相同的字体串（斜体 + 字重 + 字号 + 字体族）
  context.font = `${options.italic ? "italic " : ""}${fontWeight} ${sizePx}px ${fontFamily}`
  // 字母间距按字号百分比换算成像素，与画布/导出的换算规则一致
  context.letterSpacing = `${(sizePx * (Number(options.letterSpacing) || 0)) / 100}px`
  const width = Math.max(1, ...lines.map((line) => context.measureText(line || " ").width))
  return { width, height: sizePx * 1.2 * lines.length }
}

/** 元素类型的英文名称：图层面板与设置详情统一使用（矩形/直线/箭头/椭圆都归为 Shape） */
export function elementTypeLabel(element: PdfWatermarkElement) {
  if (element.type === "text") return "Text"
  if (element.type === "image") return "Image"
  if (element.type === "draw") return "Drawing"
  return "Shape"
}

/** 图层名称：优先使用自定义名称；未命名时文字/图片显示内容，画笔与形状显示英文类型名 */
export function layerDisplayName(element: PdfWatermarkElement) {
  const custom = element.name?.trim()
  if (custom) return custom
  if (element.type === "text") return element.text.trim() || "（空文字）"
  if (element.type === "image") return element.imagePath.split(/[/\\]/).pop() || "（未选择图片）"
  // 画笔与形状统一按英文类型名展示：矩形/直线/箭头/椭圆都归为 Shape
  return elementTypeLabel(element)
}

/** Blob → dataURL：读取系统剪贴板图片时使用 */
export function blobToDataUrl(blob: Blob) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(String(reader.result))
    reader.onerror = () => reject(reader.error ?? new Error("读取图片失败"))
    reader.readAsDataURL(blob)
  })
}

export function loadImageFromSrc(src: string) {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image()
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error("图片解码失败"))
    image.src = src
  })
}

/** 解码 dataURL 图片：用于在落盘前拿到真实宽高，保证左上角定位准确 */
export function loadImageFromDataUrl(dataUrl: string) {
  return loadImageFromSrc(dataUrl)
}

/**
 * 导出体积预估（参考值）：
 * - 无损直通（100）：底图原图字节 + 去重后每张水印图单份字节（矢量文字/形状与 PDF 骨架仅数 KB）；
 * - 有损轻量化（<100）：90–99 保持原尺寸高画质压缩，<90 单调降尺度，且绝不超过无损体积。
 */
export function estimateExportBytes(params: {
  quality: number
  pagePaths: string[]
  previewImageSizes?: Record<string, number>
  draft: PdfWatermarkSettings
  assets: LibraryAsset[]
  pageImages: Map<string, HTMLImageElement>
  watermarkImages: Map<string, HTMLImageElement>
}) {
  const { quality, pagePaths, previewImageSizes, draft, assets, pageImages, watermarkImages } = params
  const sizes = previewImageSizes ?? {}
  let total = 0
  let hasSource = false
  for (const imagePath of pagePaths) {
    const source = sizes[imagePath]
    if (!source) continue
    hasSource = true
    if (quality >= 100) {
      total += source
      continue
    }
    const isPng = /\.png$/i.test(imagePath)
    const image = pageImages.get(imagePath)
    const clampedQ = Math.min(99, Math.max(1, quality))
    const scale = clampedQ >= 90 ? 1 : 0.55 + 0.45 * (clampedQ / 90)
    const qualityFactor = clampedQ >= 90 ? 0.55 + 0.35 * ((clampedQ - 90) / 9) : 0.35 + 0.4 * (clampedQ / 90)
    if (isPng && image && image.naturalWidth > 0) {
      const approxJpeg = image.naturalWidth * image.naturalHeight * 0.38 * scale * scale * qualityFactor
      total += Math.min(source, approxJpeg)
    } else {
      total += source * Math.min(1, scale * scale * qualityFactor)
    }
  }
  if (!hasSource) return null

  // 水印体积：原生引擎对相同图片水印全局只存 1 份，文字/形状/手绘均为纯矢量（仅数 KB）
  let watermarkBytes = 0
  if (draft.enabled) {
    const seenWmPaths = new Set<string>()
    for (const element of draft.elements) {
      if (element.type !== "image" || !element.imagePath || seenWmPaths.has(element.imagePath)) continue
      seenWmPaths.add(element.imagePath)
      const assetMatch = assets.find((asset) => asset.path === element.imagePath)
      if (assetMatch && assetMatch.size > 0) {
        watermarkBytes += assetMatch.size
      } else {
        const wmImg = watermarkImages.get(element.imagePath)
        watermarkBytes +=
          wmImg && wmImg.naturalWidth > 0 ? Math.min(300 * 1024, wmImg.naturalWidth * wmImg.naturalHeight * 0.35) : 50 * 1024
      }
    }
    // 矢量文字/形状/手绘与平铺指令合计仅数 KB
    watermarkBytes += 4 * 1024
  }
  // PDF 1.7 /ObjStm + /XRef 结构开销极小（每页 < 500 字节），与 JPEG 元数据剥离基本抵消
  return total + watermarkBytes + pagePaths.length * 512
}
