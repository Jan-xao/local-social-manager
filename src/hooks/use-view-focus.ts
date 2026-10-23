import { useCallback, useMemo, useRef, useState } from "react"

import { captureViewAnchor, type ViewAnchor } from "@/lib/view-focus"
import type { ViewMode } from "@/types/media"

interface UseViewFocusOptions {
  viewMode: ViewMode
  setViewMode: (mode: ViewMode) => void
  setSelectedDateKeys: (dateKeys: string[]) => void
}

/**
 * 管理网格/列表视图切换时的视口锚点记忆定位，以及热力图选日后平滑滚回顶部。
 */
export function useViewFocus({ viewMode, setViewMode, setSelectedDateKeys }: UseViewFocusOptions) {
  const contentRef = useRef<HTMLElement | null>(null)
  // 每个视图离开时记录的锚点（切回时恢复原位，避免来回切换漂移）；useRef 避免记录动作触发无谓重渲染
  const viewAnchorsRef = useRef<Record<ViewMode, ViewAnchor | null>>({ grid: null, list: null })
  // 待执行的跨视图定位（锚点作品 + 视口相对位置）；新视图渲染后定位，完成回调清除
  const [pendingFocus, setPendingFocus] = useState<ViewAnchor | null>(null)
  // 定位完成回调：引用保持稳定，避免子视图定位 effect 因回调变化而重复执行
  const clearPendingFocus = useCallback(() => setPendingFocus(null), [])

  /** 切换视图：多选模式与已勾选集合都是 App 级状态，网格/列表之间切换时完整保留；
   *  同时把新视图定位到与旧视图相同的空间位置（优先恢复目标视图自己的记忆锚点） */
  const changeViewMode = useCallback((mode: ViewMode) => {
    if (mode === viewMode) return
    const from = viewMode
    // 切走前记录当前视图的锚点（视口顶部第一条可见作品 + 相对位置），下次切回它时恢复
    const captured = captureViewAnchor(contentRef.current)
    if (captured) viewAnchorsRef.current[from] = captured
    // 优先用目标视图自己上次的锚点（记忆式回位）；目标视图从未来过则沿用当前锚点（相对位置连续）
    const anchor = viewAnchorsRef.current[mode] ?? viewAnchorsRef.current[from]
    setViewMode(mode)
    setPendingFocus(anchor)
  }, [setViewMode, viewMode])

  const selectDates = useCallback((dateKeys: string[]) => {
    setSelectedDateKeys(dateKeys)
    window.requestAnimationFrame(() => contentRef.current?.scrollTo({ top: 0, behavior: "smooth" }))
  }, [setSelectedDateKeys])

  return useMemo(() => ({
    contentRef,
    pendingFocus,
    clearPendingFocus,
    changeViewMode,
    selectDates,
  }), [changeViewMode, clearPendingFocus, pendingFocus, selectDates])
}
