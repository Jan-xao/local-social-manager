import { useCallback, useRef, useState, type Dispatch, type RefObject, type SetStateAction } from "react"

import type { PdfWatermarkSettings } from "@/types/desktop"
import { HISTORY_COMMIT_DELAY, HISTORY_LIMIT } from "../constants"
import { elementVisibleOnPage, normalizeSelection } from "../math"
import type { DragStartState, Interaction } from "../types"
import { freezeSettings } from "../utils"

interface UseEditorHistoryOptions {
  draftRef: RefObject<PdfWatermarkSettings>
  interactionRef: RefObject<Interaction | null>
  dragStartRef: RefObject<DragStartState | null>
  activePagePathRef: RefObject<string>
  panelScopeRef: RefObject<"all" | "pages">
  setDraft: Dispatch<SetStateAction<PdfWatermarkSettings>>
  setSelectedIds: Dispatch<SetStateAction<string[]>>
  onCancelAnimations: () => void
  onResetGuidesAndHud: () => void
}

/**
 * 编辑器撤销/重做历史栈 Hook：
 * - undo/redo 存 JSON 快照（剔除 tileOffsets），防抖合并连续拖动；
 * - 恢复后过滤掉当前视图/当前页不可见的选中 id。
 */
export function useEditorHistory({
  draftRef,
  interactionRef,
  dragStartRef,
  activePagePathRef,
  panelScopeRef,
  setDraft,
  setSelectedIds,
  onCancelAnimations,
  onResetGuidesAndHud,
}: UseEditorHistoryOptions) {
  const historyRef = useRef<{ undo: string[]; redo: string[]; last: string; timer: number | null }>({
    undo: [],
    redo: [],
    last: "",
    timer: null,
  })
  const [historyState, setHistoryState] = useState({ canUndo: false, canRedo: false })
  const onCancelAnimationsRef = useRef(onCancelAnimations)
  onCancelAnimationsRef.current = onCancelAnimations
  const onResetGuidesAndHudRef = useRef(onResetGuidesAndHud)
  onResetGuidesAndHudRef.current = onResetGuidesAndHud

  const snapshotDraft = useCallback(() => {
    return freezeSettings(draftRef.current)
  }, [draftRef])

  const applyHistorySnapshot = useCallback((serialized: string) => {
    const snapshot = JSON.parse(serialized) as PdfWatermarkSettings
    onCancelAnimationsRef.current()
    interactionRef.current = null
    dragStartRef.current = null
    onResetGuidesAndHudRef.current()
    setDraft(snapshot)
    const activePagePath = activePagePathRef.current
    const panelScope = panelScopeRef.current
    const visible = snapshot.elements.filter(element =>
      (element.scope === "pages" ? "pages" : "all") === panelScope && elementVisibleOnPage(element, activePagePath),
    )
    setSelectedIds((current) => {
      const visibleIds = new Set(visible.map(element => element.id))
      const next = normalizeSelection(current, snapshot.elements).filter(id => visibleIds.has(id))
      if (next.length || !visible.length) return next
      return normalizeSelection([visible[0].id], visible)
    })
  }, [activePagePathRef, dragStartRef, interactionRef, panelScopeRef, setDraft, setSelectedIds])

  const commitHistoryIfChanged = useCallback(() => {
    const history = historyRef.current
    if (history.timer !== null) {
      window.clearTimeout(history.timer)
      history.timer = null
    }
    const current = snapshotDraft()
    if (!history.last || current === history.last) return
    history.undo.push(history.last)
    while (history.undo.length > HISTORY_LIMIT) history.undo.shift()
    history.redo.length = 0
    history.last = current
    setHistoryState({ canUndo: true, canRedo: false })
  }, [snapshotDraft])

  const scheduleHistoryCommit = useCallback(() => {
    const history = historyRef.current
    if (history.timer !== null) window.clearTimeout(history.timer)
    history.timer = window.setTimeout(() => {
      history.timer = null
      if (interactionRef.current) {
        scheduleHistoryCommit()
        return
      }
      commitHistoryIfChanged()
    }, HISTORY_COMMIT_DELAY)
  }, [commitHistoryIfChanged, interactionRef])

  const undo = useCallback(() => {
    commitHistoryIfChanged()
    const history = historyRef.current
    const previous = history.undo.pop()
    if (!previous) return
    history.redo.push(snapshotDraft())
    history.last = previous
    applyHistorySnapshot(previous)
    setHistoryState({ canUndo: history.undo.length > 0, canRedo: true })
  }, [applyHistorySnapshot, commitHistoryIfChanged, snapshotDraft])

  const redo = useCallback(() => {
    commitHistoryIfChanged()
    const history = historyRef.current
    const next = history.redo.pop()
    if (!next) return
    history.undo.push(snapshotDraft())
    history.last = next
    applyHistorySnapshot(next)
    setHistoryState({ canUndo: true, canRedo: history.redo.length > 0 })
  }, [applyHistorySnapshot, commitHistoryIfChanged, snapshotDraft])

  const resetHistory = useCallback((initialSettings: PdfWatermarkSettings) => {
    if (historyRef.current.timer !== null) {
      window.clearTimeout(historyRef.current.timer)
    }
    historyRef.current = {
      undo: [],
      redo: [],
      last: freezeSettings(initialSettings),
      timer: null,
    }
    setHistoryState({ canUndo: false, canRedo: false })
  }, [])

  const clearHistoryTimer = useCallback(() => {
    if (historyRef.current.timer !== null) {
      window.clearTimeout(historyRef.current.timer)
      historyRef.current.timer = null
    }
  }, [])

  return {
    historyRef,
    historyState,
    commitHistoryIfChanged,
    scheduleHistoryCommit,
    undo,
    redo,
    resetHistory,
    clearHistoryTimer,
  }
}
