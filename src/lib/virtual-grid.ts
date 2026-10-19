/**
 * 作品网格虚拟化纯几何计算工具（零 DOM / 运行时框架依赖，便于在 Node 单元测试直接验证）。
 */

export interface VirtualGridSliceParams {
  itemCount: number
  columns: number
  rowHeight: number
  gap: number
  scrollTop: number
  viewportHeight: number
  overscanRows?: number
}

export interface VirtualGridSlice {
  totalRows: number
  totalHeight: number
  startRow: number
  endRow: number
  startIndex: number
  endIndex: number
  offsetY: number
}

/** 计算响应式等宽网格在给定容器宽度下的列数（对应 CSS `repeat(auto-fill, minmax(230px, 1fr))` + `gap-3.5`） */
export function computeGridColumns(containerWidth: number, minColumnWidth = 230, gap = 14): number {
  if (!Number.isFinite(containerWidth) || containerWidth <= 0) return 1
  return Math.max(1, Math.floor((containerWidth + gap) / (minColumnWidth + gap)))
}

/** 根据列宽估算卡片总高度：3:4 封面 + 固定底部文案/信息区 */
export function estimateCardHeight(columnWidth: number, footerHeight = 112): number {
  const safeWidth = Math.max(120, columnWidth)
  return Math.round((safeWidth * 4) / 3 + footerHeight)
}

/** 计算当前视口需要挂载的卡片索引区间及容器总高、纵向平移偏移量 */
export function computeVirtualGridSlice({
  itemCount,
  columns,
  rowHeight,
  gap,
  scrollTop,
  viewportHeight,
  overscanRows = 2,
}: VirtualGridSliceParams): VirtualGridSlice {
  if (itemCount <= 0) {
    return { totalRows: 0, totalHeight: 0, startRow: 0, endRow: -1, startIndex: 0, endIndex: 0, offsetY: 0 }
  }
  const safeColumns = Math.max(1, Math.floor(columns))
  const safeRowHeight = Math.max(40, rowHeight)
  const stride = safeRowHeight + Math.max(0, gap)
  const totalRows = Math.ceil(itemCount / safeColumns)
  const totalHeight = totalRows * safeRowHeight + Math.max(0, totalRows - 1) * Math.max(0, gap)
  const safeViewportHeight = Math.max(1, viewportHeight)
  const maxScrollTop = Math.max(0, totalHeight - safeViewportHeight)
  const safeScrollTop = Math.min(maxScrollTop, Math.max(0, scrollTop))

  const visibleStartRow = Math.floor(safeScrollTop / stride)
  const visibleEndRow = Math.min(totalRows - 1, Math.floor((safeScrollTop + safeViewportHeight) / stride))

  const startRow = Math.max(0, visibleStartRow - Math.max(0, overscanRows))
  const endRow = Math.min(totalRows - 1, visibleEndRow + Math.max(0, overscanRows))

  return {
    totalRows,
    totalHeight,
    startRow,
    endRow,
    startIndex: startRow * safeColumns,
    endIndex: Math.min(itemCount, (endRow + 1) * safeColumns),
    offsetY: startRow * stride,
  }
}

/** 计算将第 `index` 个作品滚到视口内相对位置 `ratio` 的目标 scrollTop */
export function computeTargetScrollTopForIndex(params: {
  itemCount: number
  index: number
  columns: number
  rowHeight: number
  gap: number
  viewportHeight: number
  ratio: number
}): number {
  const { itemCount, index, columns, rowHeight, gap, viewportHeight, ratio } = params
  if (itemCount <= 0 || index < 0) return 0
  const safeColumns = Math.max(1, Math.floor(columns))
  const safeRowHeight = Math.max(40, rowHeight)
  const safeGap = Math.max(0, gap)
  const stride = safeRowHeight + safeGap
  const totalRows = Math.ceil(itemCount / safeColumns)
  const totalHeight = totalRows * safeRowHeight + Math.max(0, totalRows - 1) * safeGap
  const row = Math.floor(index / safeColumns)
  const rowTop = row * stride
  const clampedRatio = Math.min(1, Math.max(0, ratio))
  const maxScroll = Math.max(0, totalHeight - Math.max(0, viewportHeight))
  return Math.min(maxScroll, Math.max(0, rowTop - clampedRatio * viewportHeight))
}
