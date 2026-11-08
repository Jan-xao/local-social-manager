import type { PdfWatermarkElement } from "@/types/desktop"
import type { DrawingTool, ElementGeometry } from "./types"

/** 底图位置范围上限（页面百分比），防止拖到完全看不见 */
export const IMAGE_OFFSET_LIMIT = 100
/** 底图拖动吸附阈值（画布逻辑像素）：进入阈值即吸附到标准位置 */
export const IMAGE_SNAP_THRESHOLD_PX = 8

/**
 * 旋转吸附参考角度。
 * 不包含 ±180°：边界处需要保持连续环绕，吸附会造成「短暂吸住再脱开」的卡顿感。
 */
export const ROTATION_SNAPS = [-90, -45, 0, 45, 90]
/** 旋转吸附阈值（度）：接近参考角度时自动对齐 */
export const ROTATION_SNAP_DEGREES = 3.5
/** 已吸附后脱离所需的偏离角度（滞回区，避免在临界点反复吸附/脱离） */
export const ROTATION_RELEASE_DEGREES = 8
/**
 * 旋转边界临界值：角度超过 ±180° 时不拦截、不阻尼，
 * 而是从另一侧边界继续累加（181° → -179°），朝向完全等价，画面无跳变。
 */
export const ROTATION_BOUNDARY = 180

/** 单个元素的平铺格子上限：防止极端参数生成海量格子导致卡顿与配置膨胀 */
export const MAX_TILES_PER_ELEMENT = 2000

/**
 * 粘贴图片的默认安全区比例（参照剪映网页版「适应画布」）：
 * 图片按原始宽高比等比缩放，宽高都不超过画布的 80%，避免一粘贴就超出画布。
 */
export const PASTE_IMAGE_FIT_RATIO = 0.8

/**
 * 绘制最小尺寸（画布逻辑像素）。
 * 实时预览与落笔生成元素共用这两个阈值：低于阈值时既不预览也不生成，
 * 避免「拖拽时看到图形、松手后消失」的不一致。
 */
export const MIN_SHAPE_SIDE_PX = 6
export const MIN_LINE_LENGTH_PX = 8

/**
 * 铅笔「空点击」判定距离（画布逻辑像素）：
 * 松手时所有笔迹点与起点的距离都小于该值，说明只是点了一下、并没有书写，
 * 此时不生成元素，并自动退出铅笔状态。
 */
export const DRAW_CLICK_SLOP_PX = 3

/** 数值夹取（防止输入越界或读到脏数据） */
export function clampNumber(value: unknown, min: number, max: number, fallback: number) {
  const parsed = typeof value === "number" ? value : Number(value)
  if (!Number.isFinite(parsed)) return fallback
  return Math.min(max, Math.max(min, parsed))
}

/**
 * 角度环绕（连续旋转）：
 * 超出 ±180° 边界时不禁止、不拦截、不阻尼，而是把正负方向标识重置为初始状态，
 * 累计角度重置到另一侧边界后继续累加（181° → -179°）。
 * 因为 +180° 与 -180° 是同一朝向，画面视觉上没有跳变。
 */
export function wrapRotation(angle: number) {
  if (!Number.isFinite(angle)) return 0
  const remainder = angle % 360
  if (remainder > ROTATION_BOUNDARY) return remainder - 360
  if (remainder < -ROTATION_BOUNDARY) return remainder + 360
  return remainder === 0 && angle !== 0 ? 0 : remainder
}

/**
 * 角度吸附（带滞回）：
 * - 进入 ROTATION_SNAP_DEGREES 内立即贴齐参考角；
 * - 已吸附时必须偏离超过 ROTATION_RELEASE_DEGREES 才解除，避免临界点抖动。
 */
export function snapRotation(angle: number, activeSnap: number | null) {
  // 已吸附：在滞回范围内继续保持贴齐
  if (activeSnap !== null && Math.abs(angle - activeSnap) <= ROTATION_RELEASE_DEGREES) {
    return { angle: activeSnap, snap: activeSnap }
  }
  // 新进入吸附范围
  for (const snap of ROTATION_SNAPS) {
    if (Math.abs(angle - snap) <= ROTATION_SNAP_DEGREES) {
      return { angle: snap, snap }
    }
  }
  return { angle, snap: null }
}

/** 松手后的最终角度：环绕到 ±180° 内并取整（不做边界拦截） */
export function finalizeRotation(angle: number) {
  return Math.round(wrapRotation(angle))
}

/**
 * 规范选中集合：剔除已不存在的 id，并把组合元素整组展开。
 * 这样所有选择操作都只需传入「点中的那个元素」，同组其余成员会自动一起选中。
 */
export function normalizeSelection(ids: string[], elements: PdfWatermarkElement[]) {
  if (!ids.length) return []
  const byId = new Map<string, PdfWatermarkElement>()
  const groups = new Map<string, string[]>()
  for (const element of elements) {
    // 与旧草稿的首个同名元素保持一致。
    if (!byId.has(element.id)) byId.set(element.id, element)
    if (!element.groupId) continue
    const members = groups.get(element.groupId)
    if (members) members.push(element.id)
    else groups.set(element.groupId, [element.id])
  }
  const expanded = new Set<string>()
  for (const id of ids) {
    const element = byId.get(id)
    if (!element) continue
    expanded.add(id)
    if (!element.groupId) continue
    const members = groups.get(element.groupId)
    if (!members) continue
    for (const member of members) expanded.add(member)
    groups.delete(element.groupId)
  }
  return [...expanded]
}

/**
 * 判断元素是否应显示在指定页：
 * - 全局水印（scope 缺省或 "all"）作用于所有页面；
 * - 页面元素（scope="pages"）只作用于 pagePaths 里的目标图片页。
 */
export function elementVisibleOnPage(element: PdfWatermarkElement, imagePath: string) {
  if (element.scope !== "pages") return true
  return (element.pagePaths ?? []).includes(imagePath)
}

/**
 * 元素归类（编辑器核心规则）：
 * - 页面元素：scope === "pages"，绑定到某一页，只在该页渲染与编辑；
 *   底部工具栏添加的文字/图片、以及「页面元素」视图里的元素都属于这一类。
 * - 全局水印：scope !== "pages"，作用于全部页面的全局配置，不属于页面元素，
 *   不参与画布点选、框选、全选与批量操作，只能在「水印」面板内编辑参数。
 */
export function isPageElement(element: PdfWatermarkElement) {
  return element.scope === "pages"
}

/** 元素的显示文本：支持「全部大写」开关，测量与绘制保持同一份内容 */
export function elementTextContent(element: PdfWatermarkElement) {
  return element.textCase === "upper" ? element.text.toUpperCase() : element.text
}

/** 平铺网格参数：行列数与可用区域（单独抽出，供保存校验在不生成坐标的情况下判断是否超限） */
export function computeTileGrid(
  element: Pick<PdfWatermarkElement, "tileGap">,
  geometry: Pick<ElementGeometry, "boxWidth" | "boxHeight">,
  canvasWidth: number,
  canvasHeight: number,
) {
  // 间距按页面宽度的百分比换算（与导出端一致），四周各留一个间距
  const gap = (canvasWidth * clampNumber(element.tileGap, 0, 30, 5)) / 100
  const usableWidth = Math.max(1, canvasWidth - gap * 2)
  const usableHeight = Math.max(1, canvasHeight - gap * 2)
  // 用旋转后的外接尺寸排版，避免相邻格子互相重叠
  const columns = Math.max(1, Math.floor(usableWidth / (geometry.boxWidth + gap)))
  const rows = Math.max(1, Math.floor(usableHeight / (geometry.boxHeight + gap)))
  return { gap, usableWidth, usableHeight, columns, rows }
}

/**
 * 平铺排版唯一算法：返回每个格子中心在画布逻辑坐标中的位置。
 * 预览绘制与保存时的布局固化共用该函数，确保行列数、留白与间距完全一致。
 */
export function computeTileCenters(
  element: Pick<PdfWatermarkElement, "tileGap">,
  geometry: Pick<ElementGeometry, "boxWidth" | "boxHeight">,
  canvasWidth: number,
  canvasHeight: number,
) {
  const { gap, usableWidth, usableHeight, columns, rows } = computeTileGrid(element, geometry, canvasWidth, canvasHeight)
  // 理论格数超过上限时标记溢出：用于提示用户与保存前拦截
  const overflow = columns * rows > MAX_TILES_PER_ELEMENT
  const centers: Array<{ x: number; y: number }> = []
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      // 达到上限后停止补格：预览与导出使用同一上限，避免排版结果不一致
      if (centers.length >= MAX_TILES_PER_ELEMENT) return { centers, overflow }
      centers.push({
        x: gap + (column + 0.5) * (usableWidth / columns),
        y: gap + (row + 0.5) * (usableHeight / rows),
      })
    }
  }
  return { centers, overflow }
}

/**
 * 判断本次绘制手势是否只是「点了一下」而没有真正书写 / 拖拽：
 * - 铅笔：所有笔迹点都离起点很近（小于 DRAW_CLICK_SLOP_PX）；
 * - 形状：拖拽范围达不到生成阈值（与 commitDrawing 使用同一套阈值）。
 */
export function isBlankDrawingGesture(drawing: { tool: DrawingTool; points: Array<{ x: number; y: number }> }) {
  const { tool, points } = drawing
  const start = points[0]
  if (!start) return true
  if (tool === "pencil") {
    return points.every((point) => Math.hypot(point.x - start.x, point.y - start.y) < DRAW_CLICK_SLOP_PX)
  }
  const end = points[points.length - 1] ?? start
  const dx = end.x - start.x
  const dy = end.y - start.y
  // 矩形 / 椭圆：任一边不足阈值就不会生成元素
  if (tool === "rect" || tool === "ellipse") {
    return Math.abs(dx) < MIN_SHAPE_SIDE_PX || Math.abs(dy) < MIN_SHAPE_SIDE_PX
  }
  // 直线 / 箭头：长度不足阈值就不会生成元素
  return Math.hypot(dx, dy) < MIN_LINE_LENGTH_PX
}

/** 体积格式化：统一 MB / GB，保留两位小数 */
export function formatEstimate(bytes: number) {
  const mb = bytes / 1024 / 1024
  return mb >= 1024 ? `${(mb / 1024).toFixed(2)} GB` : `${mb.toFixed(2)} MB`
}

/** 数值展示：保留三位小数，去掉多余的 0 */
export function formatDetailNumber(value: number) {
  return Math.round(value * 1000) / 1000
}

/** MIME → 文件扩展名：与主进程保存接口保持一致 */
export function extensionFromMime(mime: string) {
  return (mime.split("/")[1] || "png").replace("jpeg", "jpg")
}

/**
 * 按图片原始宽高计算初始尺寸（占页面宽度的百分比）：
 * - 保持原始宽高比，不做拉伸；
 * - 宽高都限制在画布的 80% 安全区内；
 * - 小图不强制放大，避免像素被拉伸导致模糊。
 * 粘贴图片与资产库插入共用这一份规则，保证两处行为一致。
 */
export function computeImageSizePercent(
  naturalWidth: number,
  naturalHeight: number,
  canvasWidth: number,
  canvasHeight: number,
) {
  const safeWidth = Math.max(1, naturalWidth || 1)
  const safeHeight = Math.max(1, naturalHeight || 1)
  // 安全区像素：宽高各留 20% 余量
  const maxWidth = canvasWidth * PASTE_IMAGE_FIT_RATIO
  const maxHeight = canvasHeight * PASTE_IMAGE_FIT_RATIO
  // 等比缩放系数：同时不超过 1，保证小图按原始尺寸展示
  const scale = Math.min(1, maxWidth / safeWidth, maxHeight / safeHeight)
  const widthPx = Math.max(1, safeWidth * scale)
  // 元素宽度以页面宽度为基准换算成百分比，并保留一位小数
  const sizePercent = (widthPx / canvasWidth) * 100
  return Math.round(clampNumber(sizePercent, 1, 100, 100) * 10) / 10
}

/**
 * 底图拖动的吸附与边界约束（仅作用于底图位置，不影响其它交互）：
 * - 唯一吸附位：页面水平/垂直居中，对应画布上的两条中心参考线（不再吸附页边）；
 * - 进入 IMAGE_SNAP_THRESHOLD_PX 阈值即吸附，同时返回对应中心参考线；
 * - 偏移上限额外受「底图仍与页面相交」约束，避免整张图被拖离可视区。
 */
export function snapImageOffsets(
  xPercent: number,
  yPercent: number,
  canvasWidth: number,
  canvasHeight: number,
  displaySize: { width: number; height: number } | null,
) {
  // 吸附阈值（页面百分比）：按画布实际像素换算到横、纵两个方向
  const thresholdX = (IMAGE_SNAP_THRESHOLD_PX / canvasWidth) * 100
  const thresholdY = (IMAGE_SNAP_THRESHOLD_PX / canvasHeight) * 100

  // 单轴吸附：偏移量 0 即页面居中，进入阈值内就贴齐到 0
  const snapAxis = (value: number, threshold: number) => {
    const hit = Math.abs(value) <= threshold
    return { value: hit ? 0 : value, hit }
  }

  const nextX = snapAxis(xPercent, thresholdX)
  const nextY = snapAxis(yPercent, thresholdY)

  // 参考线：只有在居中吸附时才画页面中线，横纵各最多一条
  const guideX = nextX.hit ? canvasWidth / 2 : null
  const guideY = nextY.hit ? canvasHeight / 2 : null

  // 边界：底图与页面至少保持相交，同时不超过通用偏移上限
  const limitX = displaySize
    ? Math.min(IMAGE_OFFSET_LIMIT, ((canvasWidth + displaySize.width) / 2 / canvasWidth) * 100)
    : IMAGE_OFFSET_LIMIT
  const limitY = displaySize
    ? Math.min(IMAGE_OFFSET_LIMIT, ((canvasHeight + displaySize.height) / 2 / canvasHeight) * 100)
    : IMAGE_OFFSET_LIMIT

  return {
    x: Math.min(limitX, Math.max(-limitX, nextX.value)),
    y: Math.min(limitY, Math.max(-limitY, nextY.value)),
    guides: {
      v: guideX === null ? [] : [guideX],
      h: guideY === null ? [] : [guideY],
    },
  }
}
