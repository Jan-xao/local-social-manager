/**
 * 原生 PDF 1.7 导出核心引擎（零 Electron 依赖，纯 Node/TS）。
 *
 * 流程：
 * 1) 预处理图片水印与页面底图（无损原图直通 / WebP-AVIF 全分辨率预算编码 / 主动有损控质）；
 * 2) 构建纯矢量 Form XObject（文字轮廓 / 形状 / 手绘 / SVG）与全局去重 Image XObject；
 * 3) 按「先白底 → 底图 → 页面贴图 → 全局水印」顺序生成紧凑页面内容流；
 * 4) 经 PdfDocumentBuilder 输出带 /ObjStm + /XRef 的 PDF 1.7 二进制缓冲。
 */

import { computeImageBox } from "./geometry.cjs"
import { buildTextVectorForm } from "./pdf-fonts.cjs"
import { exifOrientationMatrix, prepareImageAsset, type PreparedImageAsset } from "./pdf-image.cjs"
import { buildStrokeVectorForm, buildSvgVectorForm } from "./pdf-vector.cjs"
import {
  fmt,
  matrixToPdfOp,
  mulMatrix,
  PdfDocumentBuilder,
  rotateClockwiseMatrix,
  scaleMatrix,
  translateMatrix,
  type PdfMatrix,
} from "./pdf-writer.cjs"
import type { PdfWatermarkElement, PdfWatermarkSettings, PdfWorkInput } from "./pdf.cjs"

/** 页面宽高（英寸）默认值：3:4 竖版 */
export const DEFAULT_PAGE_WIDTH_INCH = 7.5
export const DEFAULT_PAGE_HEIGHT_INCH = 10
/** 导出画质默认值：100 表示无损直通（强烈推荐） */
export const DEFAULT_EXPORT_QUALITY = 100

const PT_PER_INCH = 72

function clamp(value: number, min: number, max: number) {
  if (!Number.isFinite(value)) return min
  return Math.min(max, Math.max(min, value))
}

export function normalizeExportQuality(settings: PdfWatermarkSettings): number {
  const value = Math.round(Number(settings.exportQuality))
  if (!Number.isFinite(value)) return DEFAULT_EXPORT_QUALITY
  return Math.min(100, Math.max(1, value))
}

export function normalizePageSettings(settings: PdfWatermarkSettings) {
  const clampSize = (value: unknown, fallback: number) => {
    const parsed = Number(value)
    if (!Number.isFinite(parsed) || parsed <= 0) return fallback
    return Math.min(30, Math.max(1, parsed))
  }
  return {
    width: clampSize(settings.pageWidthInch, DEFAULT_PAGE_WIDTH_INCH),
    height: clampSize(settings.pageHeightInch, DEFAULT_PAGE_HEIGHT_INCH),
    imageScale: Number.isFinite(Number(settings.imageScale)) ? clamp(Number(settings.imageScale), 0.5, 4) : 1,
    offsetX: Number.isFinite(Number(settings.imageOffsetXPercent)) ? Number(settings.imageOffsetXPercent) : 0,
    offsetY: Number.isFinite(Number(settings.imageOffsetYPercent)) ? Number(settings.imageOffsetYPercent) : 0,
  }
}

export interface PdfEngineOptions {
  /** 批量导出多份 PDF 时复用已完成图片解析/编码的缓存 */
  watermarkCache?: Map<string, PreparedImageAsset>
}

interface CompiledImageAsset {
  kind: "raster"
  xObjectName: string
  displayWidth: number
  displayHeight: number
  orientation: number
}

interface CompiledSvgAsset {
  kind: "svg"
  xObjectName: string
  aspect: number
}

type CompiledWatermarkImage = CompiledImageAsset | CompiledSvgAsset

/** 为未固化 tileOffsets 的旧平铺配置计算兜底格心百分比 */
function computeFallbackTileOffsets(
  element: PdfWatermarkElement,
  pageWidthInch: number,
  pageHeightInch: number,
  textWidthPt?: number,
  textHeightPt?: number,
): Array<{ xPercent: number; yPercent: number }> {
  const sizeInch = (pageWidthInch * clamp(Number(element.sizePercent), 1, 100)) / 100
  const scaleX = clamp(Number(element.scaleX ?? 1), 0.2, 5)
  const scaleY = clamp(Number(element.scaleY ?? 1), 0.2, 5)
  const strokeAspect = clamp(Number(element.aspect ?? 1), 0.02, 20)
  const textLength = Math.max(1, (element.text ?? "").length)

  const approxWidth =
    element.type === "image"
      ? sizeInch * scaleX
      : element.type === "text"
        ? (textWidthPt ? (textWidthPt / PT_PER_INCH) * scaleX : sizeInch * textLength * 0.95 * scaleX)
        : sizeInch * scaleX
  const approxHeight =
    element.type === "image"
      ? sizeInch * 0.75 * scaleY
      : element.type === "text"
        ? (textHeightPt ? (textHeightPt / PT_PER_INCH) * scaleY : sizeInch * 1.3 * scaleY)
        : sizeInch * strokeAspect * scaleY

  const rotationRad = (Math.abs(clamp(Number(element.rotation), -180, 180)) * Math.PI) / 180
  const cellWidth = approxWidth * Math.cos(rotationRad) + approxHeight * Math.sin(rotationRad)
  const cellHeight = approxWidth * Math.sin(rotationRad) + approxHeight * Math.cos(rotationRad)

  const gap = (pageWidthInch * clamp(Number(element.tileGap ?? 5), 0, 30)) / 100
  const usableWidth = Math.max(0.1, pageWidthInch - gap * 2)
  const usableHeight = Math.max(0.1, pageHeightInch - gap * 2)
  const columns = Math.max(1, Math.floor(usableWidth / Math.max(0.05, cellWidth + gap)))
  const rows = Math.max(1, Math.floor(usableHeight / Math.max(0.05, cellHeight + gap)))

  const centers: Array<{ xPercent: number; yPercent: number }> = []
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      if (centers.length >= 2000) return centers
      const centerX = gap + (column + 0.5) * (usableWidth / columns)
      const centerY = gap + (row + 0.5) * (usableHeight / rows)
      centers.push({
        xPercent: (centerX / pageWidthInch) * 100,
        yPercent: (centerY / pageHeightInch) * 100,
      })
    }
  }
  return centers
}

/**
 * 为单个作品生成完整 PDF 1.7 二进制 Buffer。
 * 可独立于 Electron 运行（单元测试/后台批处理/Web 同构皆可用）。
 */
export async function generateWorkPdfBuffer(
  work: PdfWorkInput,
  settings: PdfWatermarkSettings,
  options?: PdfEngineOptions,
): Promise<Buffer> {
  if (work.images.length === 0) {
    throw new Error("该作品没有图片，无法导出 PDF。")
  }

  const pageCfg = normalizePageSettings(settings)
  const quality = normalizeExportQuality(settings)
  const pageWidthPt = pageCfg.width * PT_PER_INCH
  const pageHeightPt = pageCfg.height * PT_PER_INCH

  const doc = new PdfDocumentBuilder()
  const watermarkCache = options?.watermarkCache ?? new Map<string, PreparedImageAsset>()
  const compiledWmImages = new Map<string, CompiledWatermarkImage>()

  // 1. 预加载并注册所有图片水印（全文件仅存 1 份 Image/Form XObject）
  const elements = settings.enabled && Array.isArray(settings.elements) ? settings.elements : []
  for (const element of elements) {
    if (element.type !== "image" || !element.imagePath) continue
    if (compiledWmImages.has(element.imagePath)) continue

    let prepared = watermarkCache.get(element.imagePath)
    if (!prepared) {
      try {
        // 水印图片始终保持最高清晰度（无损直通 / 全分辨率预算），避免放大发虚
        prepared = await prepareImageAsset(element.imagePath, 100)
        watermarkCache.set(element.imagePath, prepared)
      } catch (error) {
        throw new Error(`水印图片读取失败：${error instanceof Error ? error.message : String(error)}`)
      }
    }

    if (prepared.kind === "svg") {
      const svgForm = buildSvgVectorForm(doc, prepared.svgText, `wm-svg:${element.imagePath}`)
      if (svgForm) {
        compiledWmImages.set(element.imagePath, {
          kind: "svg",
          xObjectName: svgForm.formName,
          aspect: svgForm.aspect,
        })
      }
    } else {
      const reg = doc.registerImage(`wm-img:${element.imagePath}`, prepared.spec)
      compiledWmImages.set(element.imagePath, {
        kind: "raster",
        xObjectName: reg.name,
        displayWidth: prepared.displayWidth,
        displayHeight: prepared.displayHeight,
        orientation: prepared.orientation,
      })
    }
  }

  // 2. 预编译所有矢量叠加元素（文字轮廓 / 形状 / 手绘 → Form XObject，跨页和平铺全复用）
  const orderedElements = [
    ...elements.filter((el) => el.scope === "pages"),
    ...elements.filter((el) => el.scope !== "pages"),
  ]

  interface CompiledElement {
    element: PdfWatermarkElement
    gsName: string
    xObjectName: string
    /** 绘制在本地中心坐标系前的附加归一化矩阵（如位图缩放与 EXIF 方向） */
    localBoxMatrix: PdfMatrix
    textWidthPt?: number
    textHeightPt?: number
  }

  const compiledElements: CompiledElement[] = []
  for (const element of orderedElements) {
    const opacity = clamp(Number(element.opacity ?? 30), 0, 100) / 100
    if (opacity <= 0) continue

    if (element.type === "text") {
      const built = await buildTextVectorForm(doc, element, pageWidthPt)
      if (!built) continue
      compiledElements.push({
        element,
        gsName: doc.registerExtGState(opacity),
        xObjectName: built.formName,
        localBoxMatrix: [1, 0, 0, 1, 0, 0],
        textWidthPt: built.widthPt,
        textHeightPt: built.heightPt,
      })
    } else if (element.type === "draw" || element.type === "shape") {
      const formName = buildStrokeVectorForm(doc, element, pageWidthPt)
      if (!formName) continue
      compiledElements.push({
        element,
        gsName: doc.registerExtGState(opacity),
        xObjectName: formName,
        localBoxMatrix: [1, 0, 0, 1, 0, 0],
      })
    } else if (element.type === "image" && element.imagePath) {
      const wmImg = compiledWmImages.get(element.imagePath)
      if (!wmImg) continue
      const sizePt = (pageWidthPt * clamp(Number(element.sizePercent), 1, 100)) / 100
      if (wmImg.kind === "svg") {
        const w = sizePt
        const h = sizePt * wmImg.aspect
        compiledElements.push({
          element,
          gsName: doc.registerExtGState(opacity),
          xObjectName: wmImg.xObjectName,
          // SVG Form XObject bbox 为 [0, 0, 1, aspect]
          localBoxMatrix: [w, 0, 0, w, -w / 2, -h / 2],
        })
      } else {
        const aspect = wmImg.displayWidth > 0 ? wmImg.displayHeight / wmImg.displayWidth : 0.75
        const w = sizePt
        const h = sizePt * aspect
        const centerUnitToBox: PdfMatrix = [w, 0, 0, h, -w / 2, -h / 2]
        const localBoxMatrix = mulMatrix(centerUnitToBox, exifOrientationMatrix(wmImg.orientation))
        compiledElements.push({
          element,
          gsName: doc.registerExtGState(opacity),
          xObjectName: wmImg.xObjectName,
          localBoxMatrix,
        })
      }
    }
  }

  // 3. 逐页组装底图与叠加层（支持同一作品内相同底图去重复用）
  const pageImageCache = new Map<string, PreparedImageAsset>()
  for (const image of work.images) {
    let prepared = pageImageCache.get(image.absolutePath)
    if (!prepared) {
      prepared = await prepareImageAsset(image.absolutePath, quality)
      pageImageCache.set(image.absolutePath, prepared)
    }

    const contentOps: string[] = []
    const usedXObjects: string[] = []
    const usedExtGStates: string[] = []

    // 白底
    contentOps.push(`1 1 1 rg 0 0 ${fmt(pageWidthPt)} ${fmt(pageHeightPt)} re f`)

    // 底图：使用与编辑器画布完全一致的 computeImageBox
    if (prepared.kind === "svg") {
      const svgForm = buildSvgVectorForm(doc, prepared.svgText, `page-svg:${image.absolutePath}`)
      if (svgForm) {
        const box = computeImageBox({
          pageWidth: pageWidthPt,
          pageHeight: pageHeightPt,
          imageWidth: 1000,
          imageHeight: Math.round(1000 * svgForm.aspect),
          scale: pageCfg.imageScale,
          offsetXPercent: pageCfg.offsetX,
          offsetYPercent: pageCfg.offsetY,
        })
        const w = (box.widthPercent / 100) * pageWidthPt
        const left = (box.leftPercent / 100) * pageWidthPt
        const top = (box.topPercent / 100) * pageHeightPt
        const h = (box.heightPercent / 100) * pageHeightPt
        const bottom = pageHeightPt - top - h
        contentOps.push(`q ${fmt(w)} 0 0 ${fmt(w)} ${fmt(left)} ${fmt(bottom)} cm ${svgForm.formName} Do Q`)
        usedXObjects.push(svgForm.formName)
      }
    } else {
      const reg = doc.registerImage(`page-img:${quality}:${image.absolutePath}`, prepared.spec)
      const box = computeImageBox({
        pageWidth: pageWidthPt,
        pageHeight: pageHeightPt,
        imageWidth: prepared.displayWidth,
        imageHeight: prepared.displayHeight,
        scale: pageCfg.imageScale,
        offsetXPercent: pageCfg.offsetX,
        offsetYPercent: pageCfg.offsetY,
      })
      const w = (box.widthPercent / 100) * pageWidthPt
      const h = (box.heightPercent / 100) * pageHeightPt
      const left = (box.leftPercent / 100) * pageWidthPt
      const top = (box.topPercent / 100) * pageHeightPt
      const bottom = pageHeightPt - top - h
      const placeMatrix: PdfMatrix = [w, 0, 0, h, left, bottom]
      const finalMatrix = mulMatrix(placeMatrix, exifOrientationMatrix(prepared.orientation))
      contentOps.push(`q ${matrixToPdfOp(finalMatrix)} ${reg.name} Do Q`)
      usedXObjects.push(reg.name)
    }

    // 叠加水印 / 页面贴图
    for (const item of compiledElements) {
      const el = item.element
      if (el.scope === "pages" && !(el.pagePaths ?? []).includes(image.absolutePath)) continue

      usedXObjects.push(item.xObjectName)
      usedExtGStates.push(item.gsName)

      const rotation = clamp(Number(el.rotation ?? 0), -180, 180)
      const scaleX = clamp(Number(el.scaleX ?? 1), 0.2, 5) * (el.flipX ? -1 : 1)
      const scaleY = clamp(Number(el.scaleY ?? 1), 0.2, 5) * (el.flipY ? -1 : 1)

      const drawAtPercent = (xPercent: number, yPercent: number) => {
        const cxPt = (pageWidthPt * clamp(xPercent, -100, 200)) / 100
        const cyPdf = pageHeightPt - (pageHeightPt * clamp(yPercent, -100, 200)) / 100

        let m = translateMatrix(cxPt, cyPdf)
        if (rotation !== 0) m = mulMatrix(m, rotateClockwiseMatrix(rotation))
        if (scaleX !== 1 || scaleY !== 1) m = mulMatrix(m, scaleMatrix(scaleX, scaleY))
        m = mulMatrix(m, item.localBoxMatrix)

        contentOps.push(`q ${item.gsName} gs ${matrixToPdfOp(m)} ${item.xObjectName} Do Q`)
      }

      if (!el.tile) {
        drawAtPercent(Number(el.xPercent ?? 50), Number(el.yPercent ?? 85))
      } else {
        const savedOffsets = Array.isArray(el.tileOffsets) ? el.tileOffsets.slice(0, 2000) : []
        const offsets =
          savedOffsets.length > 0
            ? savedOffsets
            : computeFallbackTileOffsets(el, pageCfg.width, pageCfg.height, item.textWidthPt, item.textHeightPt)
        for (const offset of offsets) {
          drawAtPercent(Number(offset?.xPercent ?? 50), Number(offset?.yPercent ?? 50))
        }
      }
    }

    doc.addPage(pageWidthPt, pageHeightPt, contentOps.join("\n"), {
      xObjects: usedXObjects,
      extGStates: usedExtGStates,
    })
  }

  return doc.toBuffer()
}
