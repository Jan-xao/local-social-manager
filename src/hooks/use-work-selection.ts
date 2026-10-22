import { useCallback, useEffect, useMemo, useState } from "react"

import type { WorkItem } from "@/types/media"

/**
 * 管理作品多选模式与勾选集合，并在筛选结果变化时自动清理不可见勾选项。
 */
export function useWorkSelection(filteredWorks: WorkItem[]) {
  // 网格/列表共用的多选模式：进入后点击卡片勾选，底部出现悬浮操作条
  const [selectMode, setSelectMode] = useState(false)
  // 已勾选的作品 id 集合
  const [selectedWorkIds, setSelectedWorkIds] = useState<Set<string>>(new Set())

  // 当前筛选结果里已勾选的作品（保持筛选顺序，打包与全选都基于它）
  const selectedWorks = useMemo(
    () => filteredWorks.filter((work) => selectedWorkIds.has(work.id)),
    [filteredWorks, selectedWorkIds],
  )
  const allSelected = filteredWorks.length > 0 && filteredWorks.every((work) => selectedWorkIds.has(work.id))

  /** 勾选项随筛选结果变化自动清理，保证“已选 N 个”始终指向当前可见的作品 */
  useEffect(() => {
    setSelectedWorkIds((current) => {
      if (current.size === 0) return current
      const available = new Set(filteredWorks.map((work) => work.id))
      const next = new Set([...current].filter((id) => available.has(id)))
      return next.size === current.size ? current : next
    })
  }, [filteredWorks])

  /** 进入/退出多选模式；退出时清空勾选，避免残留状态影响下一次 */
  const toggleSelectMode = useCallback(() => {
    setSelectMode((current) => {
      if (current) setSelectedWorkIds(new Set())
      return !current
    })
  }, [])

  /** 退出多选（悬浮条 × 按钮） */
  const exitSelectMode = useCallback(() => {
    setSelectMode(false)
    setSelectedWorkIds(new Set())
  }, [])

  /** 点击卡片切换勾选 */
  const toggleWorkSelected = useCallback((work: WorkItem) => {
    setSelectedWorkIds((current) => {
      const next = new Set(current)
      if (next.has(work.id)) next.delete(work.id)
      else next.add(work.id)
      return next
    })
  }, [])

  /** 全选当前筛选结果 / 取消全选 */
  const toggleAllSelected = useCallback(() => {
    setSelectedWorkIds(allSelected ? new Set() : new Set(filteredWorks.map((work) => work.id)))
  }, [allSelected, filteredWorks])

  return useMemo(() => ({
    selectMode,
    selectedWorkIds,
    selectedWorks,
    allSelected,
    toggleSelectMode,
    exitSelectMode,
    toggleWorkSelected,
    toggleAllSelected,
  }), [
    allSelected,
    exitSelectMode,
    selectMode,
    selectedWorkIds,
    selectedWorks,
    toggleAllSelected,
    toggleSelectMode,
    toggleWorkSelected,
  ])
}
