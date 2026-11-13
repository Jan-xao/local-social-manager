import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type Dispatch,
  type RefObject,
  type SetStateAction,
} from "react"

import type { PdfWatermarkElement, PdfWatermarkSettings } from "@/types/desktop"
import { TEXT_TOOLBAR_GAP } from "../constants"
import { getElementGeometry, getGroupFrame, type GeometryContext } from "../geometry"
import { selectionBounds } from "../layer-order"
import { isPageElement, normalizeSelection } from "../math"
import type {
  ContextMenuState,
  DragStartState,
  DrawingGesture,
  DrawingTool,
  EditorGuides,
  EditorTool,
  Interaction,
  PanelTab,
  RailView,
  TextDraft,
} from "../types"

interface UseEditorShortcutsOptions {
  open: boolean
  settings: PdfWatermarkSettings
  draft: PdfWatermarkSettings
  setDraft: Dispatch<SetStateAction<PdfWatermarkSettings>>
  draftRef: RefObject<PdfWatermarkSettings>
  setSelectedIds: Dispatch<SetStateAction<string[]>>
  selectedIdsRef: RefObject<string[]>
  canvasRef: RefObject<HTMLCanvasElement | null>
  canvasWidth: number
  canvasHeight: number
  zoom: number
  draggingCanvas: boolean
  activePageIndex: number
  setActivePageIndex: (index: number) => void
  pagePathsLength: number
  activePagePathRef: RefObject<string>
  panelScopeRef: RefObject<"all" | "pages">
  activeToolRef: RefObject<EditorTool>
  setActiveTool: (tool: EditorTool) => void
  setShapeMenuOpen: (open: boolean) => void
  shapeMenuOpen: boolean
  setDraftDrawing: (drawing: { tool: DrawingTool; points: Array<{ x: number; y: number }> } | null) => void
  drawingRef: RefObject<DrawingGesture | null>
  zoomMenuOpen: boolean
  setZoomMenuOpen: (open: boolean) => void
  setZoomInput: (value: string | null) => void
  textDraftRef: RefObject<TextDraft | null>
  setTextDraft: (draft: TextDraft | null) => void
  setTextAlignMenuOpen: (open: boolean) => void
  setTextFontMenuOpen: (open: boolean) => void
  setPanelTab: (tab: PanelTab) => void
  setRailView: (view: RailView) => void
  layerDetailId: string | null
  setLayerDetailId: (id: string | null) => void
  layerDetailGroupId: string | null
  setLayerDetailGroupId: (id: string | null) => void
  setRenamingElementId: (id: string | null) => void
  renameCancelRef: RefObject<boolean>
  setPageInput: (input: { width: string; height: string }) => void
  setMarqueeRect: (rect: { x: number; y: number; width: number; height: number } | null) => void
  marqueeRef: RefObject<{
    startX: number
    startY: number
    pointerId: number
    additive: boolean
    baseIds: string[]
    moved: boolean
  } | null>
  setHoverHandle: (handle: string | null) => void
  updateGuides: (next: EditorGuides) => void
  setHudAngle: (angle: number | null) => void
  setCursor: (cursor: string) => void
  interactionRef: RefObject<Interaction | null>
  dragStartRef: RefObject<DragStartState | null>
  rotationDisplayRef: RefObject<number | null>
  rotationSnapRef: RefObject<number | null>
  rotationLastPointerAngleRef: RefObject<number | null>
  rotationAccumulatedRef: RefObject<number | null>
  spaceHeldRef: RefObject<boolean>
  setSpaceHeld: (held: boolean) => void
  panRef: RefObject<{ startX: number; startY: number; scrollLeft: number; scrollTop: number } | null>
  setIsPanning: (panning: boolean) => void
  contextMenu: ContextMenuState
  contextMenuRef: RefObject<ContextMenuState>
  closeContextMenu: () => void
  menuRef: RefObject<HTMLDivElement | null>
  selectionToolbarRef: RefObject<HTMLDivElement | null>
  selectionToolbarTarget: {
    key: string
    element?: PdfWatermarkElement
    groupIds?: string[]
  } | null
  setImageDownloadMenuOpen: (open: boolean) => void
  setMultiAlignMenuOpen: (open: boolean) => void
  assetUploadOpen: boolean
  getGeometryContextRef: RefObject<(targetDraft?: PdfWatermarkSettings) => GeometryContext>
  fitToStage: () => void
  undo: () => void
  redo: () => void
  resetHistory: (settings: PdfWatermarkSettings) => void
  clearHistoryTimer: () => void
  scheduleHistoryCommit: () => void
  cancelRotationAnimation: () => void
  stopAngleStepLoop: () => void
  clearSelection: () => void
  copyElementsToClipboard: (ids: string[]) => void
  cutElements: (ids: string[]) => void
  duplicateElements: (ids: string[]) => void
  nudgeSelection: (key: string, shiftKey: boolean) => void
  removeElements: (ids: string[]) => void
  moveSelection: (mode: "up" | "down" | "top" | "bottom", ids?: string[]) => void
  groupSelection: (ids?: string[]) => void
  ungroupSelection: (ids?: string[]) => void
  copySelectionAsPngRef: RefObject<((ids: string[]) => Promise<void>) | null>
  pasteFromClipboardDataRef: RefObject<((data: DataTransfer) => void) | null>
}

/**
 * 编辑器全局快捷键、生命周期同步与浮动菜单定位 Hook：
 * 管理键盘快捷键、全局粘贴、弹窗开关重置、各类弹出菜单失焦关闭，以及选中工具栏浮层位置计算。
 */
export function useEditorShortcuts({
  open,
  settings,
  draft,
  setDraft,
  draftRef,
  setSelectedIds,
  selectedIdsRef,
  canvasRef,
  canvasWidth,
  canvasHeight,
  zoom,
  draggingCanvas,
  activePageIndex,
  setActivePageIndex,
  pagePathsLength,
  activePagePathRef,
  panelScopeRef,
  activeToolRef,
  setActiveTool,
  setShapeMenuOpen,
  shapeMenuOpen,
  setDraftDrawing,
  drawingRef,
  zoomMenuOpen,
  setZoomMenuOpen,
  setZoomInput,
  textDraftRef,
  setTextDraft,
  setTextAlignMenuOpen,
  setTextFontMenuOpen,
  setPanelTab,
  setRailView,
  layerDetailId,
  setLayerDetailId,
  layerDetailGroupId,
  setLayerDetailGroupId,
  setRenamingElementId,
  renameCancelRef,
  setPageInput,
  setMarqueeRect,
  marqueeRef,
  setHoverHandle,
  updateGuides,
  setHudAngle,
  setCursor,
  interactionRef,
  dragStartRef,
  rotationDisplayRef,
  rotationSnapRef,
  rotationLastPointerAngleRef,
  rotationAccumulatedRef,
  spaceHeldRef,
  setSpaceHeld,
  panRef,
  setIsPanning,
  contextMenu,
  contextMenuRef,
  closeContextMenu,
  menuRef,
  selectionToolbarRef,
  selectionToolbarTarget,
  setImageDownloadMenuOpen,
  setMultiAlignMenuOpen,
  assetUploadOpen,
  getGeometryContextRef,
  fitToStage,
  undo,
  redo,
  resetHistory,
  clearHistoryTimer,
  scheduleHistoryCommit,
  cancelRotationAnimation,
  stopAngleStepLoop,
  clearSelection,
  copyElementsToClipboard,
  cutElements,
  duplicateElements,
  nudgeSelection,
  removeElements,
  moveSelection,
  groupSelection,
  ungroupSelection,
  copySelectionAsPngRef,
  pasteFromClipboardDataRef,
}: UseEditorShortcutsOptions) {
  const [menuPosition, setMenuPosition] = useState<{ left: number; top: number } | null>(null)
  const [selectionToolbarPos, setSelectionToolbarPos] = useState<{ left: number; top: number } | null>(null)

  const menuIds = new Set(contextMenu?.ids)
  const menuElements = contextMenu ? draft.elements.filter(element => menuIds.has(element.id)) : []
  const menuIsPageElements = menuElements.length > 0 && menuElements.every(isPageElement)
  const menuScope = menuElements[0]?.scope === "pages" ? "pages" : "all"
  const menuScopeElements = contextMenu
    ? draft.elements.filter(element => isPageElement(element) === (menuScope === "pages"))
    : []
  const { lowest: menuLowestIndex, highest: menuHighestIndex } = selectionBounds(menuScopeElements, contextMenu?.ids ?? [])
  const menuCanGroup =
    menuIsPageElements &&
    menuElements.filter((element) => !element.tile).length >= 2 &&
    !(
      menuElements.length >= 2 &&
      menuElements.every((element) => element.groupId && element.groupId === menuElements[0]?.groupId)
    )
  const menuCanUngroup = menuIsPageElements && menuElements.some((element) => Boolean(element.groupId))
  const menuHasGroup = menuElements.some((element) => Boolean(element.groupId))
  const menuContainerWidth = menuRef.current?.parentElement?.clientWidth ?? 0
  const submenuSide: "left" | "right" =
    menuContainerWidth > 0 &&
    (menuPosition?.left ?? contextMenu?.x ?? 0) + 216 + 160 + 12 > menuContainerWidth
      ? "left"
      : "right"
  const menuHost = canvasRef.current?.closest('[data-slot="dialog-content"]') as HTMLElement | null

  const fitToStageRef = useRef(fitToStage)
  fitToStageRef.current = fitToStage
  const closeContextMenuRef = useRef(closeContextMenu)
  closeContextMenuRef.current = closeContextMenu

  const shortcutActionsRef = useRef({
    clearSelection,
    copyElementsToClipboard,
    cutElements,
    duplicateElements,
    nudgeSelection,
    removeElements,
    moveSelection,
    groupSelection,
    ungroupSelection,
    closeContextMenu,
  })
  shortcutActionsRef.current = {
    clearSelection,
    copyElementsToClipboard,
    cutElements,
    duplicateElements,
    nudgeSelection,
    removeElements,
    moveSelection,
    groupSelection,
    ungroupSelection,
    closeContextMenu,
  }

  const selectionToolbarTargetRef = useRef(selectionToolbarTarget)
  selectionToolbarTargetRef.current = selectionToolbarTarget
  const selectionToolbarKey = selectionToolbarTarget?.key ?? null

  const resetCallbacksRef = useRef({
    setDraft,
    setActiveTool,
    setShapeMenuOpen,
    setDraftDrawing,
    setTextDraft,
    setTextAlignMenuOpen,
    setTextFontMenuOpen,
    setPanelTab,
    setRailView,
    setLayerDetailId,
    setLayerDetailGroupId,
    setRenamingElementId,
    setPageInput,
    setSelectedIds,
    setMarqueeRect,
    setHoverHandle,
    updateGuides,
    setHudAngle,
    setCursor,
  })
  resetCallbacksRef.current = {
    setDraft,
    setActiveTool,
    setShapeMenuOpen,
    setDraftDrawing,
    setTextDraft,
    setTextAlignMenuOpen,
    setTextFontMenuOpen,
    setPanelTab,
    setRailView,
    setLayerDetailId,
    setLayerDetailGroupId,
    setRenamingElementId,
    setPageInput,
    setSelectedIds,
    setMarqueeRect,
    setHoverHandle,
    updateGuides,
    setHudAngle,
    setCursor,
  }

  useEffect(() => {
    const callbacks = resetCallbacksRef.current
    cancelRotationAnimation()
    stopAngleStepLoop()
    textDraftRef.current = null
    callbacks.setTextDraft(null)
    clearHistoryTimer()
    if (!open) {
      resetHistory(settings)
      return
    }
    resetHistory(settings)
    callbacks.setDraft(settings)
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => fitToStageRef.current())
    })
    setZoomMenuOpen(false)
    callbacks.setActiveTool("select")
    callbacks.setShapeMenuOpen(false)
    callbacks.setDraftDrawing(null)
    drawingRef.current = null
    callbacks.setTextAlignMenuOpen(false)
    callbacks.setTextFontMenuOpen(false)
    callbacks.setPanelTab("sticker")
    callbacks.setRailView(null)
    callbacks.setLayerDetailId(null)
    callbacks.setLayerDetailGroupId(null)
    callbacks.setRenamingElementId(null)
    renameCancelRef.current = false
    callbacks.setPageInput({
      width: String(settings.pageWidthInch ?? 7.5),
      height: String(settings.pageHeightInch ?? 10),
    })
    callbacks.setSelectedIds([])
    callbacks.setMarqueeRect(null)
    marqueeRef.current = null
    callbacks.setHoverHandle(null)
    callbacks.updateGuides({ v: [], h: [] })
    callbacks.setHudAngle(null)
    callbacks.setCursor("default")
    interactionRef.current = null
    dragStartRef.current = null
    rotationDisplayRef.current = null
    rotationSnapRef.current = null
    rotationLastPointerAngleRef.current = null
    rotationAccumulatedRef.current = null
    cancelRotationAnimation()
  }, [
    open,
    settings,
    stopAngleStepLoop,
    cancelRotationAnimation,
    clearHistoryTimer,
    resetHistory,
    setZoomMenuOpen,
    textDraftRef,
    drawingRef,
    renameCancelRef,
    marqueeRef,
    interactionRef,
    dragStartRef,
    rotationDisplayRef,
    rotationSnapRef,
    rotationLastPointerAngleRef,
    rotationAccumulatedRef,
  ])

  useEffect(() => {
    if (!open) return
    scheduleHistoryCommit()
    return () => clearHistoryTimer()
  }, [draft, open, clearHistoryTimer, scheduleHistoryCommit])

  useEffect(() => {
    if (!open) return

    const isEditingText = (target: EventTarget | null) => {
      const element = target as HTMLElement | null
      if (!element) return false
      if (element.closest('[role="slider"]')) return true
      const tag = element.tagName.toLowerCase()
      return tag === "input" || tag === "textarea" || tag === "select" || element.isContentEditable
    }

    const handleKeyDown = (event: KeyboardEvent) => {
      if (isEditingText(event.target)) return
      const command = event.metaKey || event.ctrlKey
      const key = event.key
      const pageSelectionIds = () =>
        selectedIdsRef.current.filter((id) => {
          const element = draftRef.current.elements.find((item) => item.id === id)
          return element ? element.scope === "pages" : false
        })

      if (key === " " && !command) {
        event.preventDefault()
        if (!spaceHeldRef.current) {
          spaceHeldRef.current = true
          setSpaceHeld(true)
        }
        return
      }
      if (command && key.toLowerCase() === "z") {
        event.preventDefault()
        event.stopPropagation()
        if (event.shiftKey) redo()
        else undo()
        return
      }
      if (command && key.toLowerCase() === "y") {
        event.preventDefault()
        event.stopPropagation()
        redo()
        return
      }
      if (command && event.shiftKey && key.toLowerCase() === "c") {
        const ids = pageSelectionIds()
        if (ids.length === 0) return
        event.preventDefault()
        event.stopPropagation()
        void copySelectionAsPngRef.current?.(ids)
        return
      }
      if (command && !event.shiftKey && key.toLowerCase() === "c") {
        const ids = pageSelectionIds()
        if (ids.length === 0) return
        event.preventDefault()
        event.stopPropagation()
        shortcutActionsRef.current.copyElementsToClipboard(ids)
        return
      }
      if (command && key.toLowerCase() === "x") {
        const ids = pageSelectionIds()
        if (ids.length === 0) return
        event.preventDefault()
        event.stopPropagation()
        shortcutActionsRef.current.cutElements(ids)
        return
      }
      if (command && key.toLowerCase() === "d") {
        const ids = pageSelectionIds()
        if (ids.length === 0) return
        event.preventDefault()
        event.stopPropagation()
        shortcutActionsRef.current.duplicateElements(ids)
        return
      }
      if (command && key.toLowerCase() === "g") {
        const ids = pageSelectionIds()
        if (ids.length === 0) return
        event.preventDefault()
        event.stopPropagation()
        if (event.shiftKey) shortcutActionsRef.current.ungroupSelection(ids)
        else shortcutActionsRef.current.groupSelection(ids)
        return
      }
      if (command && key.toLowerCase() === "a") {
        if (activeToolRef.current !== "select") return
        if (panelScopeRef.current !== "pages") return
        const elements = draftRef.current.elements.filter(
          (element) => element.scope === "pages" && (element.pagePaths ?? []).includes(activePagePathRef.current),
        )
        if (elements.length === 0) return
        event.preventDefault()
        event.stopPropagation()
        resetCallbacksRef.current.setSelectedIds(
          normalizeSelection(elements.map((element) => element.id), draftRef.current.elements),
        )
        interactionRef.current = null
        dragStartRef.current = null
        resetCallbacksRef.current.setHoverHandle(null)
        return
      }
      if (key === "Delete" || key === "Backspace") {
        // 同时支持删除页面元素（scope="pages"）与全局水印（scope="all"）
        const ids = selectedIdsRef.current.filter((id) =>
          draftRef.current.elements.some((item) => item.id === id),
        )
        if (ids.length === 0) return
        event.preventDefault()
        event.stopPropagation()
        shortcutActionsRef.current.removeElements(ids)
        return
      }
      if (key === "Escape") {
        if (contextMenuRef.current) {
          event.preventDefault()
          event.stopPropagation()
          shortcutActionsRef.current.closeContextMenu()
          return
        }
        if (activeToolRef.current !== "select") {
          event.preventDefault()
          event.stopPropagation()
          activeToolRef.current = "select"
          resetCallbacksRef.current.setActiveTool("select")
          resetCallbacksRef.current.setShapeMenuOpen(false)
          drawingRef.current = null
          resetCallbacksRef.current.setDraftDrawing(null)
          resetCallbacksRef.current.setCursor("default")
          return
        }
        if (selectedIdsRef.current.length === 0) return
        event.preventDefault()
        event.stopPropagation()
        shortcutActionsRef.current.clearSelection()
        return
      }
      if (command && (event.code === "BracketRight" || event.code === "BracketLeft")) {
        const ids = pageSelectionIds()
        if (ids.length === 0) return
        event.preventDefault()
        event.stopPropagation()
        const forward = event.code === "BracketRight"
        if (event.shiftKey) shortcutActionsRef.current.moveSelection(forward ? "top" : "bottom", ids)
        else shortcutActionsRef.current.moveSelection(forward ? "up" : "down", ids)
        return
      }
      if (key === "ArrowLeft" || key === "ArrowRight" || key === "ArrowUp" || key === "ArrowDown") {
        if (pageSelectionIds().length === 0) return
        event.preventDefault()
        event.stopPropagation()
        shortcutActionsRef.current.nudgeSelection(key, event.shiftKey)
      }
    }

    const endSpacePan = () => {
      spaceHeldRef.current = false
      panRef.current = null
      setSpaceHeld(false)
      setIsPanning(false)
    }
    const handleKeyUp = (event: KeyboardEvent) => {
      if (event.key !== " ") return
      endSpacePan()
    }

    window.addEventListener("keydown", handleKeyDown, true)
    window.addEventListener("keyup", handleKeyUp, true)
    window.addEventListener("blur", endSpacePan)
    return () => {
      window.removeEventListener("keydown", handleKeyDown, true)
      window.removeEventListener("keyup", handleKeyUp, true)
      window.removeEventListener("blur", endSpacePan)
      endSpacePan()
    }
  }, [
    open,
    panRef,
    redo,
    setIsPanning,
    setSpaceHeld,
    spaceHeldRef,
    undo,
    selectedIdsRef,
    draftRef,
    copySelectionAsPngRef,
    activeToolRef,
    panelScopeRef,
    activePagePathRef,
    interactionRef,
    dragStartRef,
    contextMenuRef,
    drawingRef,
  ])

  useEffect(() => {
    if (!contextMenu) return
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as HTMLElement | null
      if (target?.closest("[data-layer-menu]")) return
      closeContextMenuRef.current()
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return
      event.preventDefault()
      event.stopPropagation()
      closeContextMenuRef.current()
    }
    const handleViewportChange = (event: Event) => {
      const target = event.target as HTMLElement | null
      if (target && typeof target.closest === "function" && target.closest("[data-layer-menu]")) return
      closeContextMenuRef.current()
    }
    window.addEventListener("pointerdown", handlePointerDown, true)
    window.addEventListener("keydown", handleKeyDown, true)
    window.addEventListener("resize", handleViewportChange)
    window.addEventListener("scroll", handleViewportChange, true)
    return () => {
      window.removeEventListener("pointerdown", handlePointerDown, true)
      window.removeEventListener("keydown", handleKeyDown, true)
      window.removeEventListener("resize", handleViewportChange)
      window.removeEventListener("scroll", handleViewportChange, true)
    }
  }, [contextMenu])

  useLayoutEffect(() => {
    if (!contextMenu || !menuRef.current) {
      setMenuPosition(null)
      return
    }
    const menu = menuRef.current
    const container = menu.parentElement
    const availableWidth = container?.clientWidth ?? window.innerWidth
    const availableHeight = container?.clientHeight ?? window.innerHeight
    setMenuPosition({
      left: Math.max(8, Math.min(contextMenu.x, availableWidth - menu.offsetWidth - 8)),
      top: Math.max(8, Math.min(contextMenu.y, availableHeight - menu.offsetHeight - 8)),
    })
  }, [contextMenu, menuRef])

  useEffect(() => {
    if (!zoomMenuOpen) return
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as HTMLElement | null
      if (target?.closest("[data-zoom-menu]") || target?.closest("[data-zoom-trigger]")) return
      setZoomMenuOpen(false)
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setZoomMenuOpen(false)
    }
    window.addEventListener("pointerdown", handlePointerDown, true)
    window.addEventListener("keydown", handleKeyDown, true)
    return () => {
      window.removeEventListener("pointerdown", handlePointerDown, true)
      window.removeEventListener("keydown", handleKeyDown, true)
    }
  }, [zoomMenuOpen, setZoomMenuOpen])

  useEffect(() => {
    if (!zoomMenuOpen) setZoomInput(null)
  }, [zoomMenuOpen, setZoomInput])

  useEffect(() => {
    if (!shapeMenuOpen) return
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as HTMLElement | null
      if (target?.closest("[data-shape-menu]") || target?.closest("[data-shape-trigger]")) return
      setShapeMenuOpen(false)
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setShapeMenuOpen(false)
    }
    window.addEventListener("pointerdown", handlePointerDown, true)
    window.addEventListener("keydown", handleKeyDown, true)
    return () => {
      window.removeEventListener("pointerdown", handlePointerDown, true)
      window.removeEventListener("keydown", handleKeyDown, true)
    }
  }, [shapeMenuOpen, setShapeMenuOpen])

  useEffect(() => {
    if (!open) return

    const isEditingText = (target: EventTarget | null) => {
      const element = target as HTMLElement | null
      if (!element) return false
      const tag = element.tagName.toLowerCase()
      return tag === "input" || tag === "textarea" || tag === "select" || element.isContentEditable
    }

    function handlePaste(event: ClipboardEvent) {
      if (assetUploadOpen) return
      if (isEditingText(event.target)) return
      const data = event.clipboardData
      if (!data) return
      event.preventDefault()
      pasteFromClipboardDataRef.current?.(data)
    }

    window.addEventListener("paste", handlePaste)
    return () => window.removeEventListener("paste", handlePaste)
  }, [open, assetUploadOpen, pasteFromClipboardDataRef])

  useEffect(() => {
    if (activePageIndex >= pagePathsLength) {
      setActivePageIndex(Math.max(0, pagePathsLength - 1))
    }
  }, [pagePathsLength, activePageIndex, setActivePageIndex])

  useEffect(() => {
    setImageDownloadMenuOpen(false)
    setMultiAlignMenuOpen(false)
  }, [selectionToolbarTarget?.key, setImageDownloadMenuOpen, setMultiAlignMenuOpen])

  useEffect(() => {
    if (!selectionToolbarKey || draggingCanvas) {
      setTextFontMenuOpen(false)
      setTextAlignMenuOpen(false)
    }
  }, [selectionToolbarKey, draggingCanvas, setTextFontMenuOpen, setTextAlignMenuOpen])

  useEffect(() => {
    if (layerDetailId && !draft.elements.some((element) => element.id === layerDetailId)) {
      setLayerDetailId(null)
    }
    if (layerDetailGroupId && !draft.elements.some((element) => element.groupId === layerDetailGroupId)) {
      setLayerDetailGroupId(null)
    }
  }, [draft.elements, layerDetailId, layerDetailGroupId, setLayerDetailId, setLayerDetailGroupId])

  useLayoutEffect(() => {
    const target = selectionToolbarTargetRef.current
    const toolbar = selectionToolbarRef.current
    if (!selectionToolbarKey || !target || !toolbar || draggingCanvas) {
      setSelectionToolbarPos(null)
      return
    }
    const canvas = canvasRef.current
    const dialog = canvas?.closest('[data-slot="dialog-content"]') as HTMLElement | null
    if (!canvas || !dialog) return

    const updatePosition = () => {
      const canvasRect = canvas.getBoundingClientRect()
      const dialogRect = dialog.getBoundingClientRect()
      const geoCtx = getGeometryContextRef.current()
      const geometry = target.element ? getElementGeometry(target.element, geoCtx) : null
      const groupFrame = target.groupIds ? getGroupFrame(target.groupIds, geoCtx) : null
      const centerX = geometry?.cx ?? groupFrame?.cx
      const centerY = geometry?.cy ?? groupFrame?.cy
      const boxHeight = geometry?.boxHeight ?? groupFrame?.height
      if (centerX === undefined || centerY === undefined || boxHeight === undefined) return
      const scale = canvasRect.width / canvasWidth
      const screenCenterX = canvasRect.left + centerX * scale
      const boxTop = canvasRect.top + (centerY - boxHeight / 2) * scale
      const boxBottom = canvasRect.top + (centerY + boxHeight / 2) * scale
      const width = toolbar.offsetWidth
      const height = toolbar.offsetHeight
      const gap = TEXT_TOOLBAR_GAP
      const minLeft = dialogRect.left + 8
      const maxLeft = Math.max(minLeft, dialogRect.right - 8 - width)
      const minTop = dialogRect.top + 8
      const maxTop = Math.max(minTop, dialogRect.bottom - 8 - height)
      const left = Math.max(minLeft, Math.min(screenCenterX - width / 2, maxLeft))
      const above = boxTop - gap - height
      const top = above >= minTop ? above : Math.min(Math.max(boxBottom + gap, minTop), maxTop)
      const next = { left: left - dialogRect.left, top: top - dialogRect.top }
      setSelectionToolbarPos((prev) =>
        prev && Math.abs(prev.left - next.left) < 0.5 && Math.abs(prev.top - next.top) < 0.5 ? prev : next,
      )
    }

    updatePosition()
    window.addEventListener("scroll", updatePosition, true)
    window.addEventListener("resize", updatePosition)
    return () => {
      window.removeEventListener("scroll", updatePosition, true)
      window.removeEventListener("resize", updatePosition)
    }
  }, [
    selectionToolbarKey,
    draft,
    zoom,
    canvasWidth,
    canvasHeight,
    draggingCanvas,
    canvasRef,
    selectionToolbarRef,
    getGeometryContextRef,
  ])

  return {
    menuHost,
    menuPosition,
    submenuSide,
    selectionToolbarPos,
    menuElements,
    menuCanGroup,
    menuCanUngroup,
    menuHasGroup,
    menuLowestIndex,
    menuHighestIndex,
  }
}
