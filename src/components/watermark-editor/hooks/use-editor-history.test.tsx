import { act, renderHook } from "@testing-library/react"
import { useRef, useState } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { HISTORY_COMMIT_DELAY, HISTORY_LIMIT } from "@/components/watermark-editor/constants"
import { useEditorHistory } from "@/components/watermark-editor/hooks/use-editor-history"
import type { DragStartState, Interaction } from "@/components/watermark-editor/types"
import type { PdfWatermarkElement, PdfWatermarkSettings } from "@/types/desktop"

function makeTextElement(id: string, text: string, pagePath?: string): PdfWatermarkElement {
  return {
    id,
    scope: pagePath ? "pages" : "all",
    pagePaths: pagePath ? [pagePath] : [],
    type: "text",
    text,
    fontFamily: "sans-serif",
    fontWeight: 600,
    italic: false,
    underline: false,
    strike: false,
    color: "#111111",
    imagePath: "",
    opacity: 100,
    sizePercent: 14,
    scaleX: 1,
    scaleY: 1,
    xPercent: 50,
    yPercent: 50,
    rotation: 0,
    tile: false,
    tileGap: 5,
    lockAspect: true,
  }
}

function makeSettings(elements: PdfWatermarkElement[]): PdfWatermarkSettings {
  return {
    enabled: true,
    elements,
    pageWidthInch: 6,
    pageHeightInch: 8,
    imageScale: 1,
    imageOffsetXPercent: 0,
    imageOffsetYPercent: 0,
    exportQuality: 90,
  }
}

describe("useEditorHistory", () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  function setupHistoryHook(initial: PdfWatermarkSettings, initialPage = "/p1.png") {
    const onCancelAnimations = vi.fn()
    const onResetGuidesAndHud = vi.fn()

    const hook = renderHook(() => {
      const [draft, setDraft] = useState(initial)
      const [selectedIds, setSelectedIds] = useState<string[]>([initial.elements[0]?.id ?? ""].filter(Boolean))
      const draftRef = useRef(draft)
      draftRef.current = draft
      const interactionRef = useRef<Interaction | null>(null)
      const dragStartRef = useRef<DragStartState | null>(null)
      const activePagePathRef = useRef(initialPage)
      const panelScopeRef = useRef<"all" | "pages">("all")

      const history = useEditorHistory({
        draftRef,
        interactionRef,
        dragStartRef,
        activePagePathRef,
        panelScopeRef,
        setDraft,
        setSelectedIds,
        onCancelAnimations,
        onResetGuidesAndHud,
      })

      return {
        draft,
        setDraft,
        selectedIds,
        setSelectedIds,
        interactionRef,
        activePagePathRef,
        panelScopeRef,
        ...history,
      }
    })

    act(() => {
      hook.result.current.resetHistory(initial)
    })

    return { hook, onCancelAnimations, onResetGuidesAndHud }
  }

  it("支持立即提交、防抖提交、拖拽中延后提交以及撤销/重做选区过滤", () => {
    const initial = makeSettings([makeTextElement("wm-1", "初始水印")])
    const { hook, onCancelAnimations, onResetGuidesAndHud } = setupHistoryHook(initial)

    // 无改动不入栈
    act(() => {
      hook.result.current.commitHistoryIfChanged()
    })
    expect(hook.result.current.historyState).toEqual({ canUndo: false, canRedo: false })

    // 仅 tileOffsets 变化会被 freezeSettings 忽略
    act(() => {
      const next = makeSettings([{ ...initial.elements[0], tileOffsets: [{ xPercent: 5, yPercent: 5 }] }])
      hook.result.current.setDraft(next)
    })
    act(() => {
      hook.result.current.commitHistoryIfChanged()
    })
    expect(hook.result.current.historyState.canUndo).toBe(false)

    // 真实改动通过 scheduleHistoryCommit 防抖入栈；若正处于交互态应顺延
    act(() => {
      hook.result.current.interactionRef.current = "move"
      hook.result.current.setDraft(makeSettings([makeTextElement("wm-1", "第二次改动")]))
      hook.result.current.scheduleHistoryCommit()
      vi.advanceTimersByTime(HISTORY_COMMIT_DELAY)
    })
    expect(hook.result.current.historyState.canUndo).toBe(false)

    act(() => {
      hook.result.current.interactionRef.current = null
      vi.advanceTimersByTime(HISTORY_COMMIT_DELAY)
    })
    expect(hook.result.current.historyState).toEqual({ canUndo: true, canRedo: false })

    // 撤销与重做应还原草稿并触发清理回调
    act(() => {
      hook.result.current.undo()
    })
    expect(hook.result.current.draft.elements[0]?.text).toBe("初始水印")
    expect(hook.result.current.historyState).toEqual({ canUndo: false, canRedo: true })
    expect(onCancelAnimations).toHaveBeenCalled()
    expect(onResetGuidesAndHud).toHaveBeenCalled()

    act(() => {
      hook.result.current.redo()
    })
    expect(hook.result.current.draft.elements[0]?.text).toBe("第二次改动")
    expect(hook.result.current.historyState).toEqual({ canUndo: true, canRedo: false })
  })

  it("撤销恢复跨页组合时，所有选中项均属于当前作用域与页面", () => {
    for (const scope of ["pages", "all"] as const) {
      for (const initialIds of [[], ["missing"], ["on"], ["off", "on"]]) {
        const initial = makeSettings([
          { ...makeTextElement("off", "其他页", "/other.png"), groupId: "mixed" },
          { ...makeTextElement("on", "本页", "/p1.png"), groupId: "mixed" },
          { ...makeTextElement("global", "水印"), groupId: "mixed" },
        ])
        const { hook } = setupHistoryHook(initial)
        act(() => {
          hook.result.current.panelScopeRef.current = scope
          hook.result.current.setDraft(makeSettings([]))
          hook.result.current.setSelectedIds(initialIds)
        })
        act(() => hook.result.current.commitHistoryIfChanged())
        act(() => hook.result.current.undo())
        expect(hook.result.current.selectedIds).toEqual([scope === "pages" ? "on" : "global"])
        hook.unmount()
      }
    }
  })

  it("历史栈超出 HISTORY_LIMIT 时裁剪最旧快照", () => {
    const initial = makeSettings([makeTextElement("wm-1", "v0")])
    const { hook } = setupHistoryHook(initial)

    for (let index = 1; index <= HISTORY_LIMIT + 5; index += 1) {
      act(() => {
        hook.result.current.setDraft(makeSettings([makeTextElement("wm-1", `v${index}`)]))
      })
      act(() => {
        hook.result.current.commitHistoryIfChanged()
      })
    }

    expect(hook.result.current.historyRef.current.undo.length).toBe(HISTORY_LIMIT)
  })
})
