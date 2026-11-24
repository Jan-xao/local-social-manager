import { act, renderHook } from "@testing-library/react"
import { describe, expect, it } from "vitest"

import { useWorkSelection } from "@/hooks/use-work-selection"
import type { WorkItem } from "@/types/media"

function makeWork(id: string): WorkItem {
  return {
    id,
    title: id,
    path: id,
    absolutePath: `/tmp/${id}`,
    dateLabel: "2026-09-09",
    dateKey: "2026-09-09",
    directoryName: id,
    files: [],
    imageFiles: [],
    videoFiles: [],
    textFiles: [],
    primaryText: "",
    size: 0,
    modified: 0,
  }
}

describe("useWorkSelection", () => {
  it("支持多选开关、单项勾选、全选/反选以及筛选缩减时自动清理不可见项", () => {
    const w1 = makeWork("w1")
    const w2 = makeWork("w2")
    const w3 = makeWork("w3")

    const { result, rerender } = renderHook(
      ({ items }: { items: WorkItem[] }) => useWorkSelection(items),
      { initialProps: { items: [w1, w2, w3] } },
    )

    expect(result.current.selectMode).toBe(false)
    expect(result.current.allSelected).toBe(false)

    act(() => {
      result.current.toggleSelectMode()
      result.current.toggleWorkSelected(w1)
      result.current.toggleWorkSelected(w2)
    })
    expect(result.current.selectMode).toBe(true)
    expect(result.current.selectedWorks.map((w) => w.id)).toEqual(["w1", "w2"])

    // 再点一次 w2 取消勾选
    act(() => {
      result.current.toggleWorkSelected(w2)
    })
    expect(result.current.selectedWorks.map((w) => w.id)).toEqual(["w1"])

    // 全选后再全不选
    act(() => {
      result.current.toggleAllSelected()
    })
    expect(result.current.allSelected).toBe(true)
    expect(result.current.selectedWorks).toHaveLength(3)

    // 筛选后只剩 [w1, w3]，已不在可见列表中的 w2 应自动清理
    rerender({ items: [w1, w3] })
    expect(result.current.selectedWorks.map((w) => w.id)).toEqual(["w1", "w3"])
    expect(result.current.allSelected).toBe(true)

    act(() => {
      result.current.toggleAllSelected()
    })
    expect(result.current.selectedWorks).toHaveLength(0)

    // 退出多选应清空已选集合
    act(() => {
      result.current.toggleWorkSelected(w1)
      result.current.exitSelectMode()
    })
    expect(result.current.selectMode).toBe(false)
    expect(result.current.selectedWorkIds.size).toBe(0)
  })
})
