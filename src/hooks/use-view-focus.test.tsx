import { act, renderHook } from "@testing-library/react"
import { useState } from "react"
import { afterEach, describe, expect, it, vi } from "vitest"

import { useViewFocus } from "@/hooks/use-view-focus"
import type { ViewMode } from "@/types/media"

describe("useViewFocus", () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it("在网格与列表之间切换时记忆并继承视口锚点，选日后滚回顶部", () => {
    vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => {
      cb(0)
      return 1
    })

    const container = document.createElement("section")
    const scrollToMock = vi.fn()
    container.scrollTo = scrollToMock
    vi.spyOn(container, "getBoundingClientRect").mockReturnValue({
      top: 0,
      bottom: 500,
      height: 500,
      left: 0,
      right: 800,
      width: 800,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    })

    const gridCard = document.createElement("div")
    gridCard.setAttribute("data-work-id", "work-grid")
    vi.spyOn(gridCard, "getBoundingClientRect").mockReturnValue({
      top: 100,
      bottom: 260,
      height: 160,
      left: 0,
      right: 200,
      width: 200,
      x: 0,
      y: 100,
      toJSON: () => ({}),
    })
    container.appendChild(gridCard)

    const { result } = renderHook(() => {
      const [viewMode, setViewMode] = useState<ViewMode>("grid")
      const [dates, setDates] = useState<string[]>([])
      const focus = useViewFocus({
        viewMode,
        setViewMode,
        setSelectedDateKeys: setDates,
      })
      return { viewMode, dates, ...focus }
    })

    result.current.contentRef.current = container

    // 首次从 grid -> list：list 没有历史锚点，应沿用 grid 的锚点
    act(() => {
      result.current.changeViewMode("list")
    })
    expect(result.current.viewMode).toBe("list")
    expect(result.current.pendingFocus).toEqual({ workId: "work-grid", ratio: 0.2 })

    // 清除定位锚点
    act(() => {
      result.current.clearPendingFocus()
    })
    expect(result.current.pendingFocus).toBeNull()

    // 模拟在 list 视图滚动到另一条卡片后切回 grid：应优先恢复 grid 自己记忆的锚点
    vi.spyOn(gridCard, "getBoundingClientRect").mockReturnValue({
      top: 250,
      bottom: 350,
      height: 100,
      left: 0,
      right: 200,
      width: 200,
      x: 0,
      y: 250,
      toJSON: () => ({}),
    })
    gridCard.setAttribute("data-work-id", "work-list")
    act(() => {
      result.current.changeViewMode("grid")
    })
    expect(result.current.viewMode).toBe("grid")
    expect(result.current.pendingFocus).toEqual({ workId: "work-grid", ratio: 0.2 })

    // 点击当前已选视图不触发变更
    act(() => {
      result.current.changeViewMode("grid")
    })
    expect(result.current.viewMode).toBe("grid")

    // 热力图选择日期应更新日期并平滑滚回顶部
    act(() => {
      result.current.selectDates(["2026-09-09"])
    })
    expect(result.current.dates).toEqual(["2026-09-09"])
    expect(scrollToMock).toHaveBeenCalledWith({ top: 0, behavior: "smooth" })
  })
})
