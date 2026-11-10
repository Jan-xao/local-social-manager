import type { PdfWatermarkElement, PdfWatermarkSettings } from "@/types/desktop"
import {
  FONT_FAMILY,
  GUIDE_COLOR,
  HANDLE_SIZE,
  MIN_LINE_LENGTH_PX,
  MIN_SHAPE_SIDE_PX,
  PREVIEW_PX_PER_INCH,
  SELECTION_COLOR,
  STROKE_COLOR,
  STROKE_WIDTH_PERCENT,
  TEXT_COLOR,
  TEXT_SHADOW_BLUR_INCH,
  TEXT_SHADOW_COLOR,
} from "./constants"
import { CORNERS, getBackgroundRect, getElementGeometry, getSelectionFrame, rotationBadgeAnchor, type GeometryContext } from "./geometry"
import { clampNumber, computeTileCenters, elementTextContent, elementVisibleOnPage, isPageElement } from "./math"
import type { DrawingTool, EditorGuides, ElementGeometry } from "./types"
import { canvasFont } from "./utils"

export interface RenderContextOptions {
  canvasWidth: number
  canvasHeight: number
  watermarkImages: Map<string, HTMLImageElement>
  imageStatus: Record<string, "loading" | "ok" | "error">
}

/**
 * 绘制手绘笔迹 / 形状。
 * 先按 scaleX/scaleY 缩放画布，再在「基准尺寸」坐标系里绘制，
 * 保证缩放元素时图形与线宽同步变化，和导出端的 SVG 拉伸效果一致。
 */
export function drawStrokeContent(
  context: CanvasRenderingContext2D,
  element: PdfWatermarkElement,
  geometry: ElementGeometry,
  canvasWidth: number,
) {
  const scaleX = Math.max(0.2, Math.min(5, Number(element.scaleX) || 1))
  const scaleY = Math.max(0.2, Math.min(5, Number(element.scaleY) || 1))
  // 基准宽度 = 几何宽度 / 缩放倍数；高度按包围盒比例推导
  const baseWidth = geometry.width / scaleX
  const aspect = Math.min(20, Math.max(0.02, Number(element.aspect) || 1))
  const baseHeight = baseWidth * aspect
  // 线宽以页面宽度为基准，与导出端保持一致
  const stroke = Math.max(0.5, (canvasWidth * clampNumber(element.strokeWidth, 0.1, 5, STROKE_WIDTH_PERCENT)) / 100)
  const color = element.strokeColor || STROKE_COLOR

  context.save()
  context.scale(scaleX, scaleY)
  context.strokeStyle = color
  context.fillStyle = color
  context.lineWidth = stroke
  context.lineCap = "round"
  context.lineJoin = "round"
  // 虚线样式：线宽越粗，虚线段与间隔同比放大
  const dashStyle = element.dashStyle ?? "solid"
  context.setLineDash(
    dashStyle === "dashed"
      ? [stroke * 3, stroke * 2]
      : dashStyle === "dotted"
        ? [Math.max(1, stroke * 0.4), stroke * 1.6]
        : dashStyle === "dotted-large"
          ? [Math.max(1, stroke * 1.2), stroke * 2]
          : [],
  )
  // 填充色只对闭合图形生效，且必须是标准 #rrggbb
  const fillColor =
    (element.shapeKind === "rect" || element.shapeKind === "ellipse") &&
    element.fillColor &&
    /^#[0-9a-fA-F]{6}$/.test(element.fillColor)
      ? element.fillColor
      : ""

  // 归一化坐标 → 以元素中心为原点的本地坐标
  const points = (element.points ?? []).map((point) => ({
    x: (point.x - 0.5) * baseWidth,
    y: (point.y - 0.5) * baseHeight,
  }))

  if (element.type === "draw") {
    if (points.length <= 1) {
      // 单点：画圆点，保证点一下也有可见反馈
      const point = points[0] ?? { x: 0, y: 0 }
      context.beginPath()
      context.arc(point.x, point.y, stroke / 2, 0, Math.PI * 2)
      context.fill()
    } else {
      context.beginPath()
      context.moveTo(points[0].x, points[0].y)
      for (let index = 1; index < points.length; index++) {
        context.lineTo(points[index].x, points[index].y)
      }
      context.stroke()
    }
    context.restore()
    return
  }

  if (element.shapeKind === "rect") {
    // 与绘制预览保持一致：描边以元素边界为中心，不向内收缩
    // （编辑器画布与导出容器都不裁切描边，无需留出半个线宽）
    const radius = Math.max(
      0,
      Math.min(
        (Math.abs(baseWidth) * (Number(element.cornerRadius) || 0)) / 100,
        Math.min(Math.abs(baseWidth), Math.abs(baseHeight)) / 2,
      ),
    )
    context.beginPath()
    if (radius > 0) {
      // roundRect 让矩形支持圆角，半径不能超过短边的一半
      context.roundRect(-baseWidth / 2, -baseHeight / 2, baseWidth, baseHeight, radius)
    } else {
      context.rect(-baseWidth / 2, -baseHeight / 2, baseWidth, baseHeight)
    }
    if (fillColor) {
      context.fillStyle = fillColor
      context.fill()
    }
    context.stroke()
  } else if (element.shapeKind === "ellipse") {
    context.beginPath()
    // 半径取元素边界的一半：与预览时的拖拽范围完全一致
    context.ellipse(0, 0, Math.max(0.5, baseWidth / 2), Math.max(0.5, baseHeight / 2), 0, 0, Math.PI * 2)
    if (fillColor) {
      context.fillStyle = fillColor
      context.fill()
    }
    context.stroke()
  } else {
    // 直线 / 箭头：使用首尾两点（归一化坐标已包含起止方向）
    const start = points[0] ?? { x: -baseWidth / 2, y: 0 }
    const end = points[points.length - 1] ?? { x: baseWidth / 2, y: 0 }
    context.beginPath()
    context.moveTo(start.x, start.y)
    context.lineTo(end.x, end.y)
    context.stroke()
    if (element.shapeKind === "arrow") {
      // 箭头两翼：统一按「线段两端位移」计算，与绘制预览规则一致
      const angle = Math.atan2(end.y - start.y, end.x - start.x)
      const head = Math.max(
        stroke * 3.2,
        Math.min(Math.abs(end.x - start.x), Math.abs(end.y - start.y)) * 0.18,
      )
      context.beginPath()
      context.moveTo(end.x - head * Math.cos(angle - 0.5), end.y - head * Math.sin(angle - 0.5))
      context.lineTo(end.x, end.y)
      context.lineTo(end.x - head * Math.cos(angle + 0.5), end.y - head * Math.sin(angle + 0.5))
      context.stroke()
    }
  }
  context.restore()
}

/** 在指定中心点绘制元素内容 */
export function drawElementContent(
  context: CanvasRenderingContext2D,
  element: PdfWatermarkElement,
  cx: number,
  cy: number,
  geometry: ElementGeometry,
  options: RenderContextOptions,
) {
  context.save()
  context.globalAlpha = clampNumber(element.opacity, 0, 100, 30) / 100
  context.translate(cx, cy)
  context.rotate(geometry.radians)
  // 水平/垂直翻转：在元素本地坐标系里取反，不影响位置、尺寸与旋转
  const flipX = element.flipX ? -1 : 1
  const flipY = element.flipY ? -1 : 1
  if (flipX !== 1 || flipY !== 1) context.scale(flipX, flipY)
  if (element.type === "image") {
    const image = options.watermarkImages.get(element.imagePath)
    if (image && image.naturalWidth > 0) {
      // 图片按 scale 后的尺寸绘制，保持原始宽高比
      context.drawImage(image, -geometry.width / 2, -geometry.height / 2, geometry.width, geometry.height)
    } else {
      // 图片缺失时绘制虚线占位与文字说明：让「未选择 / 加载中 / 加载失败」在画布上可见
      const status = element.imagePath ? options.imageStatus[element.imagePath] : undefined
      const label = !element.imagePath ? "未选择图片" : status === "error" ? "图片加载失败" : "图片加载中…"
      context.setLineDash([5, 4])
      context.lineWidth = 1.5
      context.strokeStyle = status === "error" ? "rgba(220, 38, 38, 0.55)" : "rgba(100, 116, 139, 0.5)"
      context.strokeRect(-geometry.width / 2, -geometry.height / 2, geometry.width, geometry.height)
      context.setLineDash([])
      context.fillStyle = status === "error" ? "#dc2626" : "#64748b"
      // 占位文字字号随元素尺寸自适应，避免小尺寸下糊成一团
      const labelSize = Math.max(9, Math.min(13, geometry.width / 12))
      context.font = `500 ${labelSize}px ${FONT_FAMILY}`
      context.textAlign = "center"
      context.textBaseline = "middle"
      context.fillText(label, 0, 0)
    }
  } else if (element.type === "draw" || element.type === "shape") {
    // 手绘笔迹 / 形状：独立的描边绘制分支
    drawStrokeContent(context, element, geometry, options.canvasWidth)
  } else {
    const sizePx = (options.canvasWidth * element.sizePercent) / 100
    // 字体族/粗细/斜体/颜色都来自元素配置，实时反映右侧面板的修改
    const color = element.color || TEXT_COLOR
    context.font = canvasFont(element, sizePx)
    context.fillStyle = color
    // 字母间距：按字号百分比换算成像素，测量与绘制保持一致
    context.letterSpacing = `${(sizePx * (Number(element.letterSpacing) || 0)) / 100}px`
    // 水平对齐：左/右对齐以「最宽一行」为基准，缺省居中（与导出端 text-align 一致）
    const align = element.align === "left" ? "left" : element.align === "right" ? "right" : "center"
    context.textAlign = align
    // 与导出端 text-shadow: 0 0 0.02in 保持一致：按物理尺寸换算成预览像素
    context.shadowColor = TEXT_SHADOW_COLOR
    context.shadowBlur = TEXT_SHADOW_BLUR_INCH * PREVIEW_PX_PER_INCH
    // 先测量字体盒（measureText 不受后续缩放影响），再应用与导出端 transform:scale 等价的缩放
    const displayText = elementTextContent(element)
    const textMetrics = context.measureText(displayText)
    const ascent = textMetrics.fontBoundingBoxAscent
    const descent = textMetrics.fontBoundingBoxDescent
    const hasBoxMetrics = Number.isFinite(ascent) && Number.isFinite(descent)
    // 多行文本：按行拆分，整体围绕元素中心垂直居中；行距默认 1.2，可叠加用户增量
    const lines = displayText.split(/\r?\n/)
    const lineHeight = sizePx * (1.2 + Math.max(0, Number(element.lineHeight) || 0) / 100)
    // 每行宽度在缩放前测量：用于对齐锚点与下划线/删除线的绘制范围
    const lineWidths = lines.map((line) => context.measureText(line || " ").width)
    const maxLineWidth = Math.max(1, ...lineWidths)
    // 对齐锚点：左对齐从最左端开始，右对齐到最右端，居中为 0
    const anchorX = align === "left" ? -maxLineWidth / 2 : align === "right" ? maxLineWidth / 2 : 0
    context.scale(element.scaleX, element.scaleY)
    // 与导出端 line-height:1.2 的盒子垂直居中保持一致
    context.textBaseline = hasBoxMetrics ? "alphabetic" : "middle"
    lines.forEach((line, index) => {
      const offsetY = hasBoxMetrics
        ? (index - (lines.length - 1) / 2) * lineHeight + (ascent - descent) / 2
        : (index - (lines.length - 1) / 2) * lineHeight
      context.fillText(line, anchorX, offsetY)
      // 下划线/删除线：Canvas 没有原生 text-decoration，按每行实际宽度手动画线
      if (!element.underline && !element.strike) return
      const lineWidth = lineWidths[index]
      if (lineWidth <= 0) return
      // 装饰线起点跟随对齐方式，保证与文字本身位置一致
      const lineStartX =
        align === "left" ? anchorX : align === "right" ? anchorX - lineWidth : anchorX - lineWidth / 2
      context.save()
      // 装饰线不需要文字柔光，避免出现一圈白色晕边
      context.shadowColor = "transparent"
      context.shadowBlur = 0
      context.strokeStyle = color
      context.lineWidth = Math.max(1, sizePx * 0.06)
      if (element.underline) {
        // 有字体盒度量时贴在基线下方，退化模式下贴在视觉中心偏下
        const underlineY = offsetY + (hasBoxMetrics ? sizePx * 0.12 : sizePx * 0.32)
        context.beginPath()
        context.moveTo(lineStartX, underlineY)
        context.lineTo(lineStartX + lineWidth, underlineY)
        context.stroke()
      }
      if (element.strike) {
        // 删除线大致落在文字视觉中部
        const strikeY = offsetY - (hasBoxMetrics ? sizePx * 0.28 : 0)
        context.beginPath()
        context.moveTo(lineStartX, strikeY)
        context.lineTo(lineStartX + lineWidth, strikeY)
        context.stroke()
      }
      context.restore()
    })
  }
  context.restore()
}

/** 绘制单个元素内容（含旋转、缩放、透明度、平铺） */
export function drawElement(
  context: CanvasRenderingContext2D,
  geometry: ElementGeometry,
  options: RenderContextOptions,
) {
  const element = geometry.element
  // 平铺：位置来自统一的排版函数，与导出端保存的布局一一对应
  if (element.tile) {
    const { centers } = computeTileCenters(element, geometry, options.canvasWidth, options.canvasHeight)
    for (const center of centers) {
      drawElementContent(context, element, center.x, center.y, geometry, options)
    }
    return
  }
  drawElementContent(context, element, geometry.cx, geometry.cy, geometry, options)
}

/** 绘制选中框与四个角手柄（跟随元素旋转） */
export function drawSelection(context: CanvasRenderingContext2D, geometry: ElementGeometry, hoverHandle: string | null) {
  const element = geometry.element
  context.save()
  context.translate(geometry.cx, geometry.cy)
  context.rotate(geometry.radians)
  // 虚线选中框
  context.strokeStyle = SELECTION_COLOR
  context.lineWidth = 1.5
  context.setLineDash([5, 3])
  context.strokeRect(-geometry.width / 2, -geometry.height / 2, geometry.width, geometry.height)
  context.setLineDash([])

  // 四个角手柄（正方形，悬停/角旋转感应区命中时填充主题色）
  for (const corner of CORNERS) {
    const isHovered =
      hoverHandle === `${element.id}:resize:${corner.key}` ||
      hoverHandle === `${element.id}:rotatecorner:${corner.key}`
    const x = (geometry.width / 2) * corner.dx
    const y = (geometry.height / 2) * corner.dy
    context.beginPath()
    context.rect(x - HANDLE_SIZE / 2, y - HANDLE_SIZE / 2, HANDLE_SIZE, HANDLE_SIZE)
    context.fillStyle = isHovered ? SELECTION_COLOR : "#ffffff"
    context.fill()
    context.strokeStyle = SELECTION_COLOR
    context.lineWidth = 1.5
    context.stroke()
  }
  context.restore()
}

/** 给组合/多选的每个成员画一层细虚线，明确当前选中了哪些元素 */
export function drawMemberOutline(context: CanvasRenderingContext2D, geometry: ElementGeometry) {
  context.save()
  context.translate(geometry.cx, geometry.cy)
  context.rotate(geometry.radians)
  context.strokeStyle = "rgba(37, 99, 235, 0.45)"
  context.lineWidth = 1
  context.setLineDash([4, 3])
  context.strokeRect(-geometry.width / 2, -geometry.height / 2, geometry.width, geometry.height)
  context.restore()
}

/** 绘制组合/多选的整组外接框与四个角手柄（轴对齐，不跟随单个元素旋转） */
export function drawGroupSelection(
  context: CanvasRenderingContext2D,
  frame: { cx: number; cy: number; width: number; height: number },
  hoverHandle: string | null,
) {
  const left = frame.cx - frame.width / 2
  const top = frame.cy - frame.height / 2
  context.save()
  // 实线外接框：与单个元素的虚线框区分，表示这是一个整体
  context.strokeStyle = SELECTION_COLOR
  context.lineWidth = 1.5
  context.strokeRect(left, top, frame.width, frame.height)
  for (const corner of CORNERS) {
    const isHovered =
      hoverHandle === `group:resize:${corner.key}` || hoverHandle === `group:rotatecorner:${corner.key}`
    const x = frame.cx + (corner.dx * frame.width) / 2
    const y = frame.cy + (corner.dy * frame.height) / 2
    context.beginPath()
    context.rect(x - HANDLE_SIZE / 2, y - HANDLE_SIZE / 2, HANDLE_SIZE, HANDLE_SIZE)
    context.fillStyle = isHovered ? SELECTION_COLOR : "#ffffff"
    context.fill()
    context.strokeStyle = SELECTION_COLOR
    context.lineWidth = 1.5
    context.stroke()
  }
  context.restore()
}

/** 绘制框选矩形：半透明主题色填充 + 细边框 */
export function drawMarquee(
  context: CanvasRenderingContext2D,
  rect: { x: number; y: number; width: number; height: number },
) {
  context.save()
  context.fillStyle = "rgba(37, 99, 235, 0.12)"
  context.strokeStyle = SELECTION_COLOR
  context.lineWidth = 1
  context.fillRect(rect.x, rect.y, rect.width, rect.height)
  // +0.5 像素让边框落在像素中心，避免模糊
  context.strokeRect(rect.x + 0.5, rect.y + 0.5, rect.width, rect.height)
  context.restore()
}

/** 绘制参考线（贯穿整个画布的红色虚线） */
export function drawGuides(
  context: CanvasRenderingContext2D,
  guides: EditorGuides,
  canvasWidth: number,
  canvasHeight: number,
) {
  context.save()
  context.strokeStyle = GUIDE_COLOR
  context.lineWidth = 1
  context.setLineDash([4, 3])
  for (const x of guides.v) {
    context.beginPath()
    context.moveTo(x + 0.5, 0)
    context.lineTo(x + 0.5, canvasHeight)
    context.stroke()
  }
  for (const y of guides.h) {
    context.beginPath()
    context.moveTo(0, y + 0.5)
    context.lineTo(canvasWidth, y + 0.5)
    context.stroke()
  }
  context.restore()
}

/** 绘制旋转角度提示（锚点由调用方提供：单个元素用顶边，组合用外接框顶边） */
export function drawAngleHud(
  context: CanvasRenderingContext2D,
  anchorX: number,
  anchorY: number,
  angle: number,
  canvasWidth: number,
  canvasHeight: number,
) {
  // 顶部旋转手柄已移除，角度气泡直接贴选择框顶边显示，不影响四周手柄区域
  const text = `${angle}°`
  context.save()
  context.font = `600 12px ${FONT_FAMILY}`
  const width = context.measureText(text).width + 16
  const height = 22
  const x = Math.min(canvasWidth - width - 2, Math.max(2, anchorX - width / 2))
  const y = Math.max(2, Math.min(canvasHeight - height - 2, anchorY - height - 6))
  context.fillStyle = "rgba(17, 24, 39, 0.92)"
  context.beginPath()
  context.rect(x, y, width, height)
  context.fill()
  context.fillStyle = "#ffffff"
  context.textAlign = "center"
  context.textBaseline = "middle"
  context.fillText(text, x + width / 2, y + height / 2)
  context.restore()
}

/**
 * 绘制中的草稿预览：使用画布逻辑坐标直接绘制，
 * 与最终元素保持同样的线宽与箭头样式，松手后视觉不跳变。
 */
export function drawDraftDrawing(
  context: CanvasRenderingContext2D,
  drawing: { tool: DrawingTool; points: Array<{ x: number; y: number }> },
  canvasWidth: number,
  toolWidth: number,
  toolColor: string,
) {
  // 线宽与颜色与调色条保持一致，松手后视觉不跳变
  const stroke = Math.max(1, (canvasWidth * toolWidth) / 100)
  context.save()
  context.strokeStyle = toolColor
  context.fillStyle = toolColor
  context.lineWidth = stroke
  context.lineCap = "round"
  context.lineJoin = "round"
  const points = drawing.points

  if (drawing.tool === "pencil") {
    if (points.length <= 1) {
      // 单点：预览一个圆点
      const point = points[0] ?? { x: 0, y: 0 }
      context.beginPath()
      context.arc(point.x, point.y, stroke / 2, 0, Math.PI * 2)
      context.fill()
    } else {
      context.beginPath()
      context.moveTo(points[0].x, points[0].y)
      for (let index = 1; index < points.length; index++) context.lineTo(points[index].x, points[index].y)
      context.stroke()
    }
    context.restore()
    return
  }

  const start = points[0]
  const end = points[points.length - 1] ?? start
  if (!start || !end) {
    context.restore()
    return
  }
  const dx = end.x - start.x
  const dy = end.y - start.y
  if (drawing.tool === "rect" || drawing.tool === "ellipse") {
    // 与落笔共用同一阈值：不足最小尺寸时不预览，避免「看到图形但松手后消失」
    if (Math.abs(dx) < MIN_SHAPE_SIDE_PX || Math.abs(dy) < MIN_SHAPE_SIDE_PX) {
      context.restore()
      return
    }
  } else if (Math.hypot(dx, dy) < MIN_LINE_LENGTH_PX) {
    // 直线/箭头同样按落笔阈值过滤
    context.restore()
    return
  }

  if (drawing.tool === "rect") {
    // 描边以拖拽框边界为中心，与落笔后的元素渲染完全一致
    context.strokeRect(Math.min(start.x, end.x), Math.min(start.y, end.y), Math.abs(dx), Math.abs(dy))
  } else if (drawing.tool === "ellipse") {
    context.beginPath()
    // 半径取拖拽框的一半，与落笔后的元素渲染完全一致
    context.ellipse((start.x + end.x) / 2, (start.y + end.y) / 2, Math.abs(dx) / 2, Math.abs(dy) / 2, 0, 0, Math.PI * 2)
    context.stroke()
  } else {
    context.beginPath()
    context.moveTo(start.x, start.y)
    context.lineTo(end.x, end.y)
    context.stroke()
    if (drawing.tool === "arrow") {
      // 箭头两翼：按线段两端位移计算，落笔与导出使用同一规则
      const angle = Math.atan2(dy, dx)
      const head = Math.max(stroke * 3.2, Math.min(Math.abs(dx), Math.abs(dy)) * 0.18)
      context.beginPath()
      context.moveTo(end.x - head * Math.cos(angle - 0.5), end.y - head * Math.sin(angle - 0.5))
      context.lineTo(end.x, end.y)
      context.lineTo(end.x - head * Math.cos(angle + 0.5), end.y - head * Math.sin(angle + 0.5))
      context.stroke()
    }
  }
  context.restore()
}

export interface DrawPageParams {
  canvas: HTMLCanvasElement
  imagePath: string
  active: boolean
  displayWidth?: number
  draft: PdfWatermarkSettings
  canvasWidth: number
  canvasHeight: number
  editMode: "watermark" | "image"
  pageImages: Map<string, HTMLImageElement>
  watermarkImages: Map<string, HTMLImageElement>
  imageStatus: Record<string, "loading" | "ok" | "error">
  geometryCtx: GeometryContext
  selectedIds: string[]
  hudValue: number | null
  hoverHandle: string | null
  marqueeRect: { x: number; y: number; width: number; height: number } | null
  guides: EditorGuides
  draftDrawing: { tool: DrawingTool; points: Array<{ x: number; y: number }> } | null
  toolWidth: number
  toolColor: string
  textDraftElementId?: string
}

/**
 * 绘制单页：白底 + 该页底图 + 全部叠加元素。
 * active 为 true 时额外叠加选中框、角度气泡、框选矩形与参考线（只在当前编辑页显示）。
 */
export function drawPage(params: DrawPageParams) {
  const {
    canvas,
    imagePath,
    active,
    displayWidth,
    draft,
    canvasWidth,
    canvasHeight,
    editMode,
    pageImages,
    watermarkImages,
    imageStatus,
    geometryCtx,
    selectedIds,
    hudValue,
    hoverHandle,
    marqueeRect,
    guides,
    draftDrawing,
    toolWidth,
    toolColor,
    textDraftElementId,
  } = params

  const context = canvas.getContext("2d")
  if (!context) return
  // 位图分辨率按画布实际显示尺寸换算（主画布随缩放变化，缩略图按自身宽度缩小），
  // 上限 3 倍，避免多页 + 高倍缩放时显存占用过大
  // 主画布在缩放过渡期间尺寸仍在变化，直接传入目标显示宽度，保证位图按最终倍率生成
  const cssWidth = displayWidth ?? canvas.clientWidth
  const scale = Math.min(3, (window.devicePixelRatio || 1) * (cssWidth > 0 ? cssWidth / canvasWidth : 1))
  const pixelWidth = Math.round(canvasWidth * scale)
  const pixelHeight = Math.round(canvasHeight * scale)
  // 尺寸不变时不要重复赋值，否则每次重绘都会清空位图并重新分配内存
  if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
    canvas.width = pixelWidth
    canvas.height = pixelHeight
  }
  context.setTransform(scale, 0, 0, scale, 0, 0)
  context.clearRect(0, 0, canvasWidth, canvasHeight)

  // 页面白底
  context.fillStyle = "#ffffff"
  context.fillRect(0, 0, canvasWidth, canvasHeight)

  // 该页底图：先按 contain 完整显示，再按设置做整体缩放与位移（与导出端 CSS 公式等价）；
  // 还没解码完成或没有图片时画浅灰占位
  const background = imagePath ? pageImages.get(imagePath) : undefined
  if (background && background.naturalWidth > 0) {
    const { left, top, width, height } = getBackgroundRect(background, canvasWidth, canvasHeight, draft)
    context.drawImage(background, left, top, width, height)
  } else {
    context.fillStyle = "#f4f4f5"
    context.fillRect(12, 12, canvasWidth - 24, canvasHeight - 24)
  }

  const renderOptions: RenderContextOptions = {
    canvasWidth,
    canvasHeight,
    watermarkImages,
    imageStatus,
  }

  // 逐个绘制叠加元素：水印每页都画，贴图只画在目标图片页；关闭总开关时不绘制
  if (draft.enabled) {
    /**
     * 分两轮绘制，保证全局水印始终位于所有页面元素之上：
     * 1. 先画页面元素（贴图），内部顺序与图层面板一致；
     * 2. 再画全局水印，水印之间的顺序由水印面板自身调整。
     */
    const drawScope = (pageElements: boolean) => {
      for (const element of draft.elements) {
        // 按作用范围分组绘制，避免页面元素盖住水印
        if (isPageElement(element) !== pageElements) continue
        // 正在行内编辑的文字元素不绘制：由输入框实时呈现，避免与画布文字重影
        if (active && element.id === textDraftElementId) continue
        // 贴图在其他页不渲染，保证每张贴图只出现在自己的图片上
        if (!elementVisibleOnPage(element, imagePath)) continue
        drawElement(context, getElementGeometry(element, geometryCtx), renderOptions)
      }
    }
    drawScope(true)
    drawScope(false)
  }

  // 绘制中的草稿：直接按画布坐标预览，实时反馈笔迹/形状
  if (active && draftDrawing) drawDraftDrawing(context, draftDrawing, canvasWidth, toolWidth, toolColor)

  // 关闭水印、非编辑页或底图视图下都不画交互用的选中框与手柄
  if (!draft.enabled || !active || editMode === "image") return

  // 选中框与手柄（平铺元素不支持画布操作）
  const frame = getSelectionFrame(selectedIds, geometryCtx)
  if (frame?.kind === "single") {
    drawSelection(context, frame.geometry, hoverHandle)
    if (hudValue !== null) {
      // 单个元素的角度气泡贴在元素顶边外侧
      const anchor = rotationBadgeAnchor(frame.geometry)
      drawAngleHud(context, anchor.x, anchor.y, hudValue, canvasWidth, canvasHeight)
    }
  } else if (frame?.kind === "group") {
    // 先给每个成员画细虚线，再画整组外接框与手柄
    for (const id of frame.ids) {
      const element = draft.elements.find((item) => item.id === id)
      if (element && !element.tile) drawMemberOutline(context, getElementGeometry(element, geometryCtx))
    }
    drawGroupSelection(context, frame, hoverHandle)
    if (hudValue !== null) {
      // 组合的角度气泡贴在外接框顶边外侧
      drawAngleHud(context, frame.cx, frame.cy - frame.height / 2 - 12, hudValue, canvasWidth, canvasHeight)
    }
  }

  // 框选矩形最后绘制，保证浮在最上层
  if (marqueeRect) drawMarquee(context, marqueeRect)

  drawGuides(context, guides, canvasWidth, canvasHeight)
}

/**
 * 把选中图层单独渲染到离屏画布：
 * 用选中框的紧致外接框裁切（保留少量边距防止抗锯齿被切掉），背景默认透明。
 */
export async function renderSelectionToPngCanvas(
  ids: string[],
  draft: PdfWatermarkSettings,
  geometryCtx: GeometryContext,
  renderOptions: RenderContextOptions,
  options: { pixelRatio?: number; mime?: string; quality?: number; background?: string } = {},
): Promise<{ blob: Blob; width: number; height: number } | null> {
  const targets = draft.elements.filter((element) => ids.includes(element.id))
  if (targets.length === 0) return null
  // 求选中图层的轴对齐外接框：平铺图层覆盖整页，直接用页面尺寸兜底
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const element of targets) {
    if (element.tile) {
      minX = 0
      minY = 0
      maxX = Math.max(maxX, renderOptions.canvasWidth)
      maxY = Math.max(maxY, renderOptions.canvasHeight)
      continue
    }
    const geometry = getElementGeometry(element, geometryCtx)
    minX = Math.min(minX, geometry.cx - geometry.boxWidth / 2)
    minY = Math.min(minY, geometry.cy - geometry.boxHeight / 2)
    maxX = Math.max(maxX, geometry.cx + geometry.boxWidth / 2)
    maxY = Math.max(maxY, geometry.cy + geometry.boxHeight / 2)
  }
  if (!Number.isFinite(minX) || !Number.isFinite(minY)) return null
  // 四周留 8 个逻辑像素的透明边距，避免描边或阴影被裁掉
  const padding = 8
  const pixelRatio = options.pixelRatio ?? 3
  const outputWidth = Math.max(1, Math.round((maxX - minX + padding * 2) * pixelRatio))
  const outputHeight = Math.max(1, Math.round((maxY - minY + padding * 2) * pixelRatio))
  const canvas = document.createElement("canvas")
  canvas.width = outputWidth
  canvas.height = outputHeight
  const context = canvas.getContext("2d")
  if (!context) return null
  // JPG 不支持透明通道：先铺满背景色（默认白色），PNG / WebP 保持透明
  if (options.background) {
    context.fillStyle = options.background
    context.fillRect(0, 0, outputWidth, outputHeight)
  }
  // 把画布坐标平移到外接框左上角，再按像素密度整体放大
  context.scale(pixelRatio, pixelRatio)
  context.translate(padding - minX, padding - minY)
  // 按图层顺序逐个绘制，保持选中内容之间的前后关系
  for (const element of draft.elements) {
    if (!ids.includes(element.id)) continue
    drawElement(context, getElementGeometry(element, geometryCtx), renderOptions)
  }
  const blob = await new Promise<Blob | null>((resolve) =>
    canvas.toBlob(resolve, options.mime ?? "image/png", options.quality),
  )
  return blob ? { blob, width: outputWidth, height: outputHeight } : null
}
