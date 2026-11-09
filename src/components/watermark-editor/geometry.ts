import { computeImageRect } from "../../../electron/geometry.cjs"
import type { PdfWatermarkElement, PdfWatermarkSettings } from "@/types/desktop"
import {
  HANDLE_HIT_RADIUS,
  IMAGE_SCALE_MIN,
  IMAGE_SCALE_MAX,
  MAX_TILES_PER_ELEMENT,
  ROTATION_SENSOR_CONFIG,
  SNAP_RELEASE_THRESHOLD,
  SNAP_THRESHOLD,
} from "./constants"
import {
  computeTileCenters,
  computeTileGrid,
  elementTextContent,
  elementVisibleOnPage,
  isPageElement,
  wrapRotation,
} from "./math"
import type {
  DragPreview,
  ElementGeometry,
  HitResult,
  Interaction,
  PanelTab,
  RotationPreview,
  SelectionFrame,
} from "./types"
import { canvasFont, ROTATION_CURSORS } from "./utils"

export function getBackgroundRect(image: HTMLImageElement, pageWidth: number, pageHeight: number, draft: PdfWatermarkSettings) {
  return computeImageRect({
    imageWidth: image.naturalWidth, imageHeight: image.naturalHeight, pageWidth, pageHeight,
    scale: Math.min(IMAGE_SCALE_MAX, Math.max(IMAGE_SCALE_MIN, Number(draft.imageScale) || 1)),
    offsetXPercent: Number(draft.imageOffsetXPercent) || 0,
    offsetYPercent: Number(draft.imageOffsetYPercent) || 0,
  })
}

export type MeasureBaseSizeCache = WeakMap<
  PdfWatermarkElement,
  { canvasWidth: number; imageVersion: number; width: number; height: number }
>

export interface GeometryContext {
  canvasWidth: number
  canvasHeight: number
  elements: PdfWatermarkElement[]
  watermarkImages: Map<string, HTMLImageElement>
  imageVersion: number
  measureCache: MeasureBaseSizeCache
  measureContext: CanvasRenderingContext2D | null
  interaction: Interaction | null
  dragPreview: DragPreview
  rotationPreview: RotationPreview
  panelTab: PanelTab
  activePagePath: string
}

/** 四个角手柄配置（顺时针方向系数：向右拖变大或变小） */
export const CORNERS: Array<{
  key: string
  dx: -1 | 1
  dy: -1 | 1
  direction: 1 | -1
  cursor: string
  /** 该角外圈感应区对应的方向旋转光标 */
  rotateCursor: string
}> = [
  { key: "tl", dx: -1, dy: -1, direction: -1, cursor: "nwse-resize", rotateCursor: ROTATION_CURSORS.tl },
  { key: "tr", dx: 1, dy: -1, direction: 1, cursor: "nesw-resize", rotateCursor: ROTATION_CURSORS.tr },
  { key: "bl", dx: -1, dy: 1, direction: -1, cursor: "nesw-resize", rotateCursor: ROTATION_CURSORS.bl },
  { key: "br", dx: 1, dy: 1, direction: 1, cursor: "nwse-resize", rotateCursor: ROTATION_CURSORS.br },
]

/**
 * 画布上可被命中的对象：按当前视图区分，保证两类内容互不误选。
 * - 页面元素视图：只命中当前页的页面元素；
 * - 水印视图：只命中全局水印，用于在画布上直接选中并拖动定位；
 * - 页面与底图视图：不命中任何叠加内容。
 * 全选与框选另有单独限制，水印不会通过这两条路径被选中。
 */
export function isCanvasSelectable(element: PdfWatermarkElement, panelTab: PanelTab, activePagePath: string) {
  if (panelTab === "sticker") return isPageElement(element) && elementVisibleOnPage(element, activePagePath)
  if (panelTab === "watermark") return !isPageElement(element)
  return false
}

/** 真正的基础尺寸计算：与画布绘制使用同一套字体配置 */
export function computeBaseSize(element: PdfWatermarkElement, ctx: GeometryContext): { width: number; height: number } {
  const basePx = (ctx.canvasWidth * element.sizePercent) / 100
  // 手绘/形状：基准宽度就是元素宽度，高度由绘制时的包围盒比例推导
  if (element.type === "draw" || element.type === "shape") {
    const aspect = Math.min(20, Math.max(0.02, Number(element.aspect) || 1))
    return { width: basePx, height: basePx * aspect }
  }
  if (element.type === "image") {
    const image = ctx.watermarkImages.get(element.imagePath)
    const ratio = image && image.naturalWidth > 0 ? image.naturalHeight / image.naturalWidth : 0.75
    return { width: basePx, height: basePx * ratio }
  }
  const context = ctx.measureContext
  if (!context || !element.text) return { width: basePx, height: basePx * 1.2 }
  context.save()
  // 与绘制使用同一套字体配置，保证选中框/平铺排版与文字实际尺寸一致
  context.font = canvasFont(element, basePx)
  // 字母间距与行距参与尺寸测量，避免设置后面板尺寸与画布不一致
  context.letterSpacing = `${(basePx * (Number(element.letterSpacing) || 0)) / 100}px`
  // 多行文本：宽度取最长一行，高度按行数累加
  const lines = elementTextContent(element).split(/\r?\n/)
  const width = Math.max(...lines.map((line) => context.measureText(line || " ").width))
  context.restore()
  // 行距增量：0 表示默认 1.2，输入数值按百分比叠加
  const lineHeight = 1.2 + Math.max(0, Number(element.lineHeight) || 0) / 100
  return { width, height: basePx * lineHeight * lines.length }
}

/** 元素的基础内容尺寸（scale=1 时）：文字按字号测量，图片按原始宽高比，笔迹按包围盒比例 */
export function measureBaseSize(element: PdfWatermarkElement, ctx: GeometryContext): { width: number; height: number } {
  // 拖动等高频重绘场景：元素对象未变化时直接复用上次测量结果，避免每帧重复 measureText
  const cached = ctx.measureCache.get(element)
  if (cached && cached.canvasWidth === ctx.canvasWidth && cached.imageVersion === ctx.imageVersion) {
    return { width: cached.width, height: cached.height }
  }
  const measured = computeBaseSize(element, ctx)
  ctx.measureCache.set(element, {
    canvasWidth: ctx.canvasWidth,
    imageVersion: ctx.imageVersion,
    width: measured.width,
    height: measured.height,
  })
  return measured
}

/** 计算元素的完整几何信息（含缩放与旋转外接框） */
export function getElementGeometry(element: PdfWatermarkElement, ctx: GeometryContext): ElementGeometry {
  const base = measureBaseSize(element, ctx)
  const width = base.width * element.scaleX
  const height = base.height * element.scaleY
  // 元素中心先取草稿值，旋转预览时再用临时位置覆盖
  let cx = (ctx.canvasWidth * element.xPercent) / 100
  let cy = (ctx.canvasHeight * element.yPercent) / 100
  // 元素角度先取草稿值，旋转预览时再用临时角度覆盖
  let rotation = element.rotation
  /*
   * 旋转预览：手势进行中草稿还没更新，这里直接用预览里的临时角度 / 位置参与绘制，
   * 保证元素本体、选中框、角度气泡都能逐帧跟手，同时不需要写 React 状态。
   */
  const rotatePreview = ctx.interaction === "rotate" ? ctx.rotationPreview : null
  if (rotatePreview?.kind === "single" && rotatePreview.id === element.id) {
    rotation = rotatePreview.rotation
  } else if (rotatePreview?.kind === "group") {
    // 整组旋转：成员中心绕组中心做圆周位移，自身角度累加同一增量（与提交逻辑完全一致）
    const entry = rotatePreview.entries.find((item) => item.id === element.id)
    if (entry) {
      const deltaRadians = (rotatePreview.delta * Math.PI) / 180
      const deltaCos = Math.cos(deltaRadians)
      const deltaSin = Math.sin(deltaRadians)
      const dx = entry.startCx - rotatePreview.centerX
      const dy = entry.startCy - rotatePreview.centerY
      cx = rotatePreview.centerX + dx * deltaCos - dy * deltaSin
      cy = rotatePreview.centerY + dx * deltaSin + dy * deltaCos
      rotation = wrapRotation(entry.rotation + rotatePreview.delta)
    }
  }
  const radians = (rotation * Math.PI) / 180
  const cos = Math.abs(Math.cos(radians))
  const sin = Math.abs(Math.sin(radians))
  // 拖动预览：手势进行中草稿还没更新，绘制时按临时位移偏移中心，保证画面紧跟鼠标
  const preview = ctx.interaction === "move" ? ctx.dragPreview : null
  const previewing = preview && preview.ids.includes(element.id) ? preview : null
  return {
    element,
    cx: cx + (previewing ? (ctx.canvasWidth * previewing.dxPercent) / 100 : 0),
    cy: cy + (previewing ? (ctx.canvasHeight * previewing.dyPercent) / 100 : 0),
    width,
    height,
    boxWidth: width * cos + height * sin,
    boxHeight: width * sin + height * cos,
    radians,
  }
}

/** 取得某元素所属的选择单元 id：组合时返回整组，普通元素只返回自身 */
export function unitIdsForElement(element: PdfWatermarkElement, elements: PdfWatermarkElement[]) {
  if (!element.groupId) return [element.id]
  return elements.filter((item) => item.groupId === element.groupId).map((item) => item.id)
}

/**
 * 计算一组元素的轴对齐外接框（排除平铺元素）。
 * 组合/多选的选中框、整组缩放与旋转都以它为基础。
 */
export function getGroupFrame(ids: string[], ctx: GeometryContext) {
  const selected = new Set(ids)
  const targets = ctx.elements.filter(element => selected.has(element.id) && !element.tile)
  if (targets.length === 0) return null
  let minX = Infinity
  let minY = Infinity
  let maxX = -Infinity
  let maxY = -Infinity
  for (const element of targets) {
    const geometry = getElementGeometry(element, ctx)
    // 用旋转后的外接矩形求并集，保证旋转元素也被完整包住
    minX = Math.min(minX, geometry.cx - geometry.boxWidth / 2)
    minY = Math.min(minY, geometry.cy - geometry.boxHeight / 2)
    maxX = Math.max(maxX, geometry.cx + geometry.boxWidth / 2)
    maxY = Math.max(maxY, geometry.cy + geometry.boxHeight / 2)
  }
  return {
    ids: targets.map((element) => element.id),
    cx: (minX + maxX) / 2,
    cy: (minY + maxY) / 2,
    width: Math.max(1, maxX - minX),
    height: Math.max(1, maxY - minY),
  }
}

/** 当前选择框：单个元素沿用原始旋转框，组合/多选使用轴对齐外接框 */
export function getSelectionFrame(selectedIds: string[], ctx: GeometryContext): SelectionFrame {
  if (selectedIds.length === 0) return null
  // 选中对象必须属于当前视图：页面元素视图只画页面元素，水印视图只画全局水印（用于拖动定位）
  // 同时要求元素在当前页可见，避免在看不见的页面上画选中框
  const visible = (element: PdfWatermarkElement) =>
    isPageElement(element) === (ctx.panelTab === "sticker") && elementVisibleOnPage(element, ctx.activePagePath)
  if (selectedIds.length === 1) {
    const element = ctx.elements.find(item => item.id === selectedIds[0])
    if (!element || element.tile || !visible(element)) return null
    return { kind: "single", ids: [element.id], geometry: getElementGeometry(element, ctx) }
  }
  const missing = new Set(selectedIds)
  for (const element of ctx.elements) {
    if (!missing.delete(element.id)) continue
    if (!visible(element)) return null
  }
  if (missing.size) return null
  const frame = getGroupFrame(selectedIds, ctx)
  return frame ? { kind: "group", ...frame } : null
}

/** 计算某个角手柄在世界坐标中的位置（考虑旋转） */
export function cornerWorldPosition(geometry: ElementGeometry, dx: -1 | 1, dy: -1 | 1) {
  const localX = (geometry.width / 2) * dx
  const localY = (geometry.height / 2) * dy
  const cos = Math.cos(geometry.radians)
  const sin = Math.sin(geometry.radians)
  return {
    x: geometry.cx + localX * cos - localY * sin,
    y: geometry.cy + localX * sin + localY * cos,
  }
}

/**
 * 角度气泡锚点：元素顶边外侧（跟随元素旋转）。
 * 顶部独立旋转手柄已移除，这里只用于旋转过程中的角度提示定位。
 */
export function rotationBadgeAnchor(geometry: ElementGeometry) {
  const offset = geometry.height / 2 + 12
  const cos = Math.cos(geometry.radians)
  const sin = Math.sin(geometry.radians)
  return {
    x: geometry.cx + offset * sin,
    y: geometry.cy - offset * cos,
  }
}

/** 把世界坐标转换成元素本地坐标（抵消元素自身旋转） */
export function toLocalPoint(geometry: ElementGeometry, x: number, y: number) {
  const dx = x - geometry.cx
  const dy = y - geometry.cy
  const cos = Math.cos(geometry.radians)
  const sin = Math.sin(geometry.radians)
  return { x: dx * cos + dy * sin, y: -dx * sin + dy * cos }
}

/** 命中检测：优先选择框手柄，其次从上层到下层检测元素本体；ids 为命中的整个单元（组合时为整组） */
export function hitTestElements(
  x: number,
  y: number,
  selectedIds: string[],
  ctx: GeometryContext,
  skipHandles = false,
): HitResult {
  const frame = getSelectionFrame(selectedIds, ctx)
  // 1. 先判断当前选择框的手柄（手柄最不容易抓，优先级最高）
  // 右键菜单只关心「指针下方的元素本体」，跳过手柄命中，避免菜单操作对象变成当前选中项
  if (!skipHandles) {
    if (frame?.kind === "single") {
      const geometry = frame.geometry
      // 指针在元素本地坐标中的位置：用于区分「框内」与「框外四角」
      const local = toLocalPoint(geometry, x, y)
      const outsideBody =
        Math.abs(local.x) > geometry.width / 2 + 2 || Math.abs(local.y) > geometry.height / 2 + 2
      for (const corner of CORNERS) {
        const point = cornerWorldPosition(geometry, corner.dx, corner.dy)
        const distance = Math.hypot(x - point.x, y - point.y)
        // 1.1 角点小方块：保持原有的缩放手势（内圈命中优先）
        if (distance <= HANDLE_HIT_RADIUS) {
          return {
            kind: "resize",
            ids: frame.ids,
            direction: corner.direction,
            cursor: corner.cursor,
            corner: corner.key,
            group: false,
          }
        }
        // 1.2 角点外圈 + 选择框外：剪映风格的旋转感应区
        if (outsideBody && distance <= ROTATION_SENSOR_CONFIG.outerRadius) {
          return {
            kind: "rotate",
            ids: frame.ids,
            cursor: corner.rotateCursor,
            corner: corner.key,
            group: false,
          }
        }
      }
    } else if (frame?.kind === "group") {
      // 组合/多选：轴对齐外接框的四个角，同样区分缩放手柄与外圈旋转感应区
      for (const corner of CORNERS) {
        const point = {
          x: frame.cx + (corner.dx * frame.width) / 2,
          y: frame.cy + (corner.dy * frame.height) / 2,
        }
        const distance = Math.hypot(x - point.x, y - point.y)
        const outsideBody =
          Math.abs(x - frame.cx) > frame.width / 2 + 2 || Math.abs(y - frame.cy) > frame.height / 2 + 2
        if (distance <= HANDLE_HIT_RADIUS) {
          return {
            kind: "resize",
            ids: frame.ids,
            direction: corner.direction,
            cursor: corner.cursor,
            corner: corner.key,
            group: true,
          }
        }
        if (outsideBody && distance <= ROTATION_SENSOR_CONFIG.outerRadius) {
          return {
            kind: "rotate",
            ids: frame.ids,
            cursor: corner.rotateCursor,
            corner: corner.key,
            group: true,
          }
        }
      }
    }
  }
  // 2. 从最后一个（最上层）元素往前找，命中旋转后的矩形区域即选中
  for (let index = ctx.elements.length - 1; index >= 0; index--) {
    const element = ctx.elements[index]
    // 只有当前页的页面元素可被点选：全局水印属于配置项，画布上不响应点选
    if (!isCanvasSelectable(element, ctx.panelTab, ctx.activePagePath)) continue
    // 锁定图层不可在画布上点选，避免误移动
    if (element.locked) continue
    // 平铺元素整页都是命中区，避免挡住其它元素时仍可点选
    if (element.tile) continue
    const geometry = getElementGeometry(element, ctx)
    const local = toLocalPoint(geometry, x, y)
    if (Math.abs(local.x) <= geometry.width / 2 && Math.abs(local.y) <= geometry.height / 2) {
      // 命中组合内任一元素时，整个组一起成为选中单元
      return { kind: "element", ids: unitIdsForElement(element, ctx.elements) }
    }
  }
  return null
}

/** 根据命中结果返回光标 */
export function cursorForHit(hit: HitResult) {
  if (!hit) return "default"
  if (hit.kind === "resize") return hit.cursor
  if (hit.kind === "rotate") return hit.cursor
  // 元素本体：可拖动移动
  return "grab"
}

/** 计算指针相对画布上某个逻辑坐标点的角度（正上方 0°，顺时针为正） */
export function angleFromCanvasPoint(
  canvas: HTMLCanvasElement,
  centerX: number,
  centerY: number,
  clientX: number,
  clientY: number,
  canvasWidth: number,
  canvasHeight: number,
) {
  const rect = canvas.getBoundingClientRect()
  // 把逻辑坐标换算成屏幕坐标，再求指针相对它的角度
  const screenX = rect.left + centerX * (rect.width / canvasWidth)
  const screenY = rect.top + centerY * (rect.height / canvasHeight)
  return (Math.atan2(clientY - screenY, clientX - screenX) * 180) / Math.PI + 90
}

/** 计算指针相对元素中心的角度（正上方 0°，顺时针为正） */
export function angleFromCenter(
  canvas: HTMLCanvasElement,
  element: PdfWatermarkElement,
  clientX: number,
  clientY: number,
  canvasWidth: number,
  canvasHeight: number,
) {
  return angleFromCanvasPoint(
    canvas,
    (canvasWidth * element.xPercent) / 100,
    (canvasHeight * element.yPercent) / 100,
    clientX,
    clientY,
    canvasWidth,
    canvasHeight,
  )
}

/** 框选命中的元素 id：与矩形相交即算命中，组合元素交给 normalizeSelection 整组展开 */
export function marqueeSelectionIds(
  rect: { left: number; right: number; top: number; bottom: number },
  ctx: GeometryContext,
) {
  const hits: string[] = []
  for (const element of ctx.elements) {
    // 只框选当前页的页面元素：全局水印与其他页的元素都不参与框选
    if (!isCanvasSelectable(element, ctx.panelTab, ctx.activePagePath)) continue
    // 锁定图层不参与框选
    if (element.locked) continue
    // 平铺元素铺满整页，不参与框选
    if (element.tile) continue
    const geometry = getElementGeometry(element, ctx)
    const left = geometry.cx - geometry.boxWidth / 2
    const right = geometry.cx + geometry.boxWidth / 2
    const top = geometry.cy - geometry.boxHeight / 2
    const bottom = geometry.cy + geometry.boxHeight / 2
    if (right >= rect.left && left <= rect.right && bottom >= rect.top && top <= rect.bottom) {
      hits.push(element.id)
    }
  }
  return hits
}

/**
 * 吸附计算（居中对齐参考线 + 滞回区）。
 */
export function computeMoveSnapping(
  xPercent: number,
  yPercent: number,
  canvasWidth: number,
  canvasHeight: number,
  currentSnap: { x: number | null; y: number | null },
) {
  // 候选只保留页面中线：横轴 50%、纵轴 50%（平铺元素整页重复，不参与吸附）
  const xCandidates: Array<{ value: number; guide: number }> = [{ value: 50, guide: canvasWidth / 2 }]
  const yCandidates: Array<{ value: number; guide: number }> = [{ value: 50, guide: canvasHeight / 2 }]

  // 单轴吸附求解：优先保持当前吸附目标（滞回），否则在进入阈值内取最近候选
  const resolveAxis = (
    value: number,
    candidates: Array<{ value: number; guide: number }>,
    size: number,
    active: number | null,
  ) => {
    // 已吸附：只要偏离仍小于脱离阈值，就继续贴齐，防止临界抖动
    if (active !== null) {
      const distance = (Math.abs(value - active) / 100) * size
      if (distance <= SNAP_RELEASE_THRESHOLD) {
        const hit = candidates.find((candidate) => Math.abs(candidate.value - active) < 1e-6)
        if (hit) return hit
      }
    }
    // 未吸附 / 已脱离：只接受进入阈值内的最近候选
    let nearest: { value: number; guide: number } | null = null
    let nearestDistance = Infinity
    for (const candidate of candidates) {
      const distance = (Math.abs(value - candidate.value) / 100) * size
      if (distance < nearestDistance) {
        nearestDistance = distance
        nearest = candidate
      }
    }
    return nearest && nearestDistance <= SNAP_THRESHOLD ? nearest : null
  }

  const snappedX = resolveAxis(xPercent, xCandidates, canvasWidth, currentSnap.x)
  const snappedY = resolveAxis(yPercent, yCandidates, canvasHeight, currentSnap.y)

  return {
    xPercent: snappedX ? snappedX.value : xPercent,
    yPercent: snappedY ? snappedY.value : yPercent,
    nextSnap: { x: snappedX ? snappedX.value : null, y: snappedY ? snappedY.value : null },
    // 每轴最多一条参考线，避免多条线同时挤在画布上
    guides: {
      v: snappedX ? [snappedX.guide] : [],
      h: snappedY ? [snappedY.guide] : [],
    },
  }
}

/** 校验水印草稿是否允许保存/导出，返回错误原因 */
export function validateWatermarkDraft(params: {
  draft: PdfWatermarkSettings
  imageStatus: Record<string, "loading" | "ok" | "error">
  geoCtx: GeometryContext
  canvasWidth: number
  canvasHeight: number
}): { canSave: boolean; saveBlockReason: string } {
  const { draft, imageStatus, geoCtx, canvasWidth, canvasHeight } = params
  if (!draft.enabled) return { canSave: true, saveBlockReason: "" }
  const emptyContentElement = draft.elements.find((element) => {
    if (element.type === "text") return element.text.trim().length === 0
    if (element.type === "image") return element.imagePath.length === 0
    return false
  })
  if (emptyContentElement) {
    return { canSave: false, saveBlockReason: "有元素内容为空：请填写文字或选择图片" }
  }
  const brokenImageElement = draft.elements.find(
    (element) => element.type === "image" && element.imagePath.length > 0 && imageStatus[element.imagePath] === "error",
  )
  if (brokenImageElement) {
    return { canSave: false, saveBlockReason: "有图片加载失败：请点击「更换」重新选择图片" }
  }
  const overflowElement = draft.elements.find((element) => {
    if (!element.tile) return false
    const grid = computeTileGrid(element, getElementGeometry(element, geoCtx), canvasWidth, canvasHeight)
    return grid.columns * grid.rows > MAX_TILES_PER_ELEMENT
  })
  if (overflowElement) {
    return {
      canSave: false,
      saveBlockReason: `平铺格数超过 ${MAX_TILES_PER_ELEMENT} 上限：请增大间距或减小尺寸`,
    }
  }
  return { canSave: true, saveBlockReason: "" }
}

/** 烘焙平铺元素中心坐标，生成用于保存导出的元素列表 */
export function buildSavedWatermarkElements(params: {
  elements: PdfWatermarkElement[]
  watermarkImages: Map<string, HTMLImageElement>
  geoCtx: GeometryContext
  canvasWidth: number
  canvasHeight: number
}): PdfWatermarkElement[] {
  const { elements, watermarkImages, geoCtx, canvasWidth, canvasHeight } = params
  return elements.map((element) => {
    if (!element.tile) return { ...element, tileOffsets: undefined }
    if (element.type === "image") {
      const image = watermarkImages.get(element.imagePath)
      if (!image || image.naturalWidth === 0) return element
    }
    const geometry = getElementGeometry(element, geoCtx)
    const { centers } = computeTileCenters(element, geometry, canvasWidth, canvasHeight)
    return {
      ...element,
      tileOffsets: centers.map((center) => ({
        xPercent: Math.round((center.x / canvasWidth) * 1000000) / 10000,
        yPercent: Math.round((center.y / canvasHeight) * 1000000) / 10000,
      })),
    }
  })
}
