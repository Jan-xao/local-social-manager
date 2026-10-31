import { useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react"
import { TooltipProvider } from "@/components/ui/tooltip"
import { WorkCard } from "@/components/work-card"
import { scrollToWorkAtRatio, type ViewAnchor } from "@/lib/view-focus"
import {
  computeGridColumns,
  computeTargetScrollTopForIndex,
  computeVirtualGridSlice,
  estimateCardHeight,
} from "@/lib/virtual-grid"
import type { WorkItem } from "@/types/media"

interface WorkGridProps {
  works: WorkItem[]
  onOpen: (work: WorkItem) => void
  /** 在系统访达中打开作品所在文件夹（与列表视图菜单一致） */
  onOpenFolder: (work: WorkItem) => void
  /** 导出作品为 PDF（与列表视图菜单一致） */
  onExportPdf: (work: WorkItem) => void
  onDelete: (work: WorkItem) => void
  /** 多选模式开关：启用后点击卡片变为勾选/取消勾选 */
  selectMode?: boolean
  /** 已勾选的作品 id 集合 */
  selectedIds?: Set<string>
  /** 点击卡片切换勾选的回调 */
  onToggleSelect?: (work: WorkItem) => void
  /** 视图内容区的滚动容器（用于跨视图定位及虚拟滚动监听） */
  scrollContainerRef?: RefObject<HTMLElement | null>
  /** 待执行的定位锚点（作品 id + 视口相对位置）；定位完成后回调 onFocusHandled */
  pendingFocus?: ViewAnchor | null
  /** 定位完成回调（用于父组件清除 pendingFocus） */
  onFocusHandled?: () => void
}

const GRID_MIN_COLUMN_WIDTH = 230
const GRID_GAP_PX = 14
const INITIAL_FALLBACK_ITEMS = 24

export function WorkGrid({
  works,
  onOpen,
  onOpenFolder,
  onExportPdf,
  onDelete,
  selectMode = false,
  selectedIds,
  onToggleSelect,
  scrollContainerRef,
  pendingFocus,
  onFocusHandled,
}: WorkGridProps) {
  const gridRef = useRef<HTMLDivElement | null>(null)
  const [containerWidth, setContainerWidth] = useState(0)
  const [viewportHeight, setViewportHeight] = useState(720)
  const [scrollTop, setScrollTop] = useState(0)
  const [measuredRowHeight, setMeasuredRowHeight] = useState<number | null>(null)

  const columns = useMemo(
    () => computeGridColumns(containerWidth, GRID_MIN_COLUMN_WIDTH, GRID_GAP_PX),
    [containerWidth],
  )
  const columnWidth = containerWidth > 0
    ? (containerWidth - (columns - 1) * GRID_GAP_PX) / columns
    : GRID_MIN_COLUMN_WIDTH
  const estimatedRowHeight = useMemo(() => estimateCardHeight(columnWidth), [columnWidth])
  const rowHeight = measuredRowHeight ?? estimatedRowHeight

  // 监听网格宽度与滚动容器可视高度变化，驱动列数与虚拟切片重算
  useLayoutEffect(() => {
    const gridNode = gridRef.current
    const scrollNode = scrollContainerRef?.current
    if (!gridNode) return

    const syncDimensions = () => {
      setContainerWidth(gridNode.clientWidth)
      if (scrollNode) {
        setViewportHeight(scrollNode.clientHeight || 720)
        setScrollTop(scrollNode.scrollTop)
      }
    }
    syncDimensions()

    if (typeof ResizeObserver === "undefined") return
    const observer = new ResizeObserver(() => syncDimensions())
    observer.observe(gridNode)
    if (scrollNode) observer.observe(scrollNode)
    return () => observer.disconnect()
  }, [scrollContainerRef])

  // 当列宽变化时重置实测行高，让布局效应按新列宽重测首个卡片高度
  useEffect(() => {
    setMeasuredRowHeight(null)
  }, [containerWidth, columns])

  // 测量首个渲染卡片的真实高度，保证长列表总高度与滚动条比例完全精确
  useLayoutEffect(() => {
    const gridNode = gridRef.current
    if (!gridNode || works.length === 0 || containerWidth <= 0) return
    const firstCard = gridNode.querySelector<HTMLElement>("[data-work-id]")
    if (!firstCard) return
    const nextHeight = firstCard.offsetHeight
    if (nextHeight > 40 && nextHeight !== measuredRowHeight) {
      setMeasuredRowHeight(nextHeight)
    }
  }, [works.length, containerWidth, columns, measuredRowHeight])

  const slice = useMemo(() => {
    if (containerWidth <= 0) {
      return {
        totalRows: 1,
        totalHeight: 0,
        startRow: 0,
        endRow: 0,
        startIndex: 0,
        endIndex: Math.min(works.length, INITIAL_FALLBACK_ITEMS),
        offsetY: 0,
      }
    }
    return computeVirtualGridSlice({
      itemCount: works.length,
      columns,
      rowHeight,
      gap: GRID_GAP_PX,
      scrollTop,
      viewportHeight,
      overscanRows: 2,
    })
  }, [containerWidth, works.length, columns, rowHeight, scrollTop, viewportHeight])

  // 记录最新几何参数与已渲染行范围，供滚动事件判断是否真的跨越了虚拟切片边界
  const scrollSliceRef = useRef({
    containerWidth: 0,
    itemCount: 0,
    columns: 1,
    rowHeight: 300,
    viewportHeight: 720,
    startRow: 0,
    endRow: 0,
  })
  scrollSliceRef.current = {
    containerWidth,
    itemCount: works.length,
    columns,
    rowHeight,
    viewportHeight,
    startRow: slice.startRow,
    endRow: slice.endRow,
  }

  // 以 rAF 节流监听滚动容器位移，仅当可见行区间发生变化时才更新 React 状态，行内滚动零重渲染
  useEffect(() => {
    const scrollNode = scrollContainerRef?.current
    if (!scrollNode) return
    let rafId: number | null = null
    const handleScroll = () => {
      if (rafId !== null) return
      rafId = window.requestAnimationFrame(() => {
        rafId = null
        const nextScrollTop = scrollNode.scrollTop
        const current = scrollSliceRef.current
        if (current.containerWidth <= 0) {
          setScrollTop(nextScrollTop)
          return
        }
        const nextSlice = computeVirtualGridSlice({
          itemCount: current.itemCount,
          columns: current.columns,
          rowHeight: current.rowHeight,
          gap: GRID_GAP_PX,
          scrollTop: nextScrollTop,
          viewportHeight: current.viewportHeight,
          overscanRows: 2,
        })
        if (nextSlice.startRow !== current.startRow || nextSlice.endRow !== current.endRow) {
          setScrollTop(nextScrollTop)
        }
      })
    }
    scrollNode.addEventListener("scroll", handleScroll, { passive: true })
    return () => {
      scrollNode.removeEventListener("scroll", handleScroll)
      if (rafId !== null) window.cancelAnimationFrame(rafId)
    }
  }, [scrollContainerRef])

  const visibleWorks = useMemo(
    () => works.slice(slice.startIndex, slice.endIndex),
    [works, slice.startIndex, slice.endIndex],
  )

  // 视图切换定位：先将虚拟网格粗定位到目标作品所在行以挂载 DOM，再双 rAF 精确定位到 ratio 位置
  useEffect(() => {
    if (!pendingFocus) return
    const container = scrollContainerRef?.current
    const index = works.findIndex((work) => work.id === pendingFocus.workId)
    if (index < 0 || !container) {
      onFocusHandled?.()
      return
    }

    const liveWidth = gridRef.current?.clientWidth || containerWidth || 960
    const liveColumns = computeGridColumns(liveWidth, GRID_MIN_COLUMN_WIDTH, GRID_GAP_PX)
    const liveColWidth = (liveWidth - (liveColumns - 1) * GRID_GAP_PX) / liveColumns
    const liveRowHeight = measuredRowHeight ?? estimateCardHeight(liveColWidth)
    const liveViewportHeight = container.clientHeight || viewportHeight
    const jumpTop = computeTargetScrollTopForIndex({
      itemCount: works.length,
      index,
      columns: liveColumns,
      rowHeight: liveRowHeight,
      gap: GRID_GAP_PX,
      viewportHeight: liveViewportHeight,
      ratio: pendingFocus.ratio,
    })
    container.scrollTop = jumpTop
    setScrollTop(jumpTop)

    const handles: number[] = []
    handles.push(window.requestAnimationFrame(() => {
      handles.push(window.requestAnimationFrame(() => {
        const node = document.querySelector(`[data-work-id="${CSS.escape(pendingFocus.workId)}"]`)
        if (node instanceof HTMLElement) {
          scrollToWorkAtRatio(node, container, pendingFocus.ratio)
          setScrollTop(container.scrollTop)
        }
        onFocusHandled?.()
      }))
    }))
    return () => handles.forEach(window.cancelAnimationFrame)
  }, [pendingFocus, works, containerWidth, measuredRowHeight, viewportHeight, onFocusHandled, scrollContainerRef])

  return (
    <TooltipProvider delay={300}>
      <div
        ref={gridRef}
        className="relative w-full"
        style={{ height: containerWidth > 0 && works.length > 0 ? slice.totalHeight : undefined }}
      >
        <div
          className="grid grid-cols-[repeat(auto-fill,minmax(230px,1fr))] gap-3.5"
          style={slice.offsetY > 0 ? { transform: `translateY(${slice.offsetY}px)` } : undefined}
        >
          {visibleWorks.map((work) => (
            <WorkCard
              key={work.id}
              work={work}
              onOpen={onOpen}
              onOpenFolder={onOpenFolder}
              onExportPdf={onExportPdf}
              onDelete={onDelete}
              selectMode={selectMode}
              selected={selectedIds?.has(work.id) ?? false}
              onToggleSelect={onToggleSelect}
            />
          ))}
        </div>
      </div>
    </TooltipProvider>
  )
}
