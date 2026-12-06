import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
} from "react"
import { toast } from "sonner"

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { TooltipProvider } from "@/components/ui/tooltip"
import type { PdfWatermarkElement, PdfWatermarkSettings } from "@/types/desktop"
import { CanvasStage } from "./canvas-stage"
import {
  ACCEPTED_IMAGE_TYPES,
  DEFAULT_TOOL_COLOR,
  EDITOR_DIALOG_HEIGHT,
  STROKE_WIDTH_PERCENT,
} from "./constants"
import { buildSavedWatermarkElements, hitTestElements, validateWatermarkDraft } from "./geometry"
import { useCanvasPointer } from "./hooks/use-canvas-pointer"
import { useCanvasRenderer } from "./hooks/use-canvas-renderer"
import { useEditorClipboard } from "./hooks/use-editor-clipboard"
import { useEditorHistory } from "./hooks/use-editor-history"
import { useEditorImages } from "./hooks/use-editor-images"
import { useEditorMediaActions } from "./hooks/use-editor-media-actions"
import { useEditorShortcuts } from "./hooks/use-editor-shortcuts"
import { useEditorZoom } from "./hooks/use-editor-zoom"
import { useInlineTextEditor } from "./hooks/use-inline-text-editor"
import { usePageLayout } from "./hooks/use-page-layout"
import { useWatermarkElements } from "./hooks/use-watermark-elements"
import { normalizeSelection } from "./math"
import { RightRailPanel } from "./right-rail-panel"
import type {
  ContextMenuState,
  DragPreview,
  DragStartState,
  DrawingGesture,
  DrawingTool,
  EditorGuides,
  EditorTool,
  ImageDownloadFormat,
  Interaction,
  PanelTab,
  RailView,
  RotationPreview,
  SelectionFrame,
  WatermarkEditorDialogProps,
} from "./types"
import { useAssetLibrary } from "./use-asset-library"
import { estimateExportBytes } from "./utils"

/**
 * 导出编辑弹窗：
 * Canvas 2D 负责多页缩略图/主画布渲染、命中检测、拖拽缩放旋转与辅助线；
 * 右侧悬浮胶囊面板支持「图层 / 资产库 / 水印 / 页面与底图」四视图协同编辑。
 */
export function WatermarkEditorDialog({
  open,
  onOpenChange,
  settings,
  previewImagePaths,
  previewImageSizes,
  targetLabel,
  libraryRoot,
  onSave,
}: WatermarkEditorDialogProps) {
  const [draft, setDraft] = useState<PdfWatermarkSettings>(settings)
  const [selectedIds, setSelectedIds] = useState<string[]>([])
  const [activePageIndex, setActivePageIndex] = useState(0)
  const [panelTab, setPanelTab] = useState<PanelTab>("sticker")
  const [railView, setRailView] = useState<RailView>(null)
  const [detailRows, setDetailRows] = useState<Record<string, boolean>>({
    "text-fill": true,
    "shape-stroke": true,
  })

  // 绘制/工具栏状态
  const [activeTool, setActiveTool] = useState<EditorTool>("select")
  const [toolColor, setToolColor] = useState<string>(DEFAULT_TOOL_COLOR)
  const [toolWidth, setToolWidth] = useState<number>(STROKE_WIDTH_PERCENT)
  const [shapeMenuOpen, setShapeMenuOpen] = useState(false)
  const [draftDrawing, setDraftDrawing] = useState<{
    tool: DrawingTool
    points: Array<{ x: number; y: number }>
  } | null>(null)
  const drawingRef = useRef<DrawingGesture | null>(null)
  const activeToolRef = useRef<EditorTool>("select")
  activeToolRef.current = activeTool

  const editMode: "watermark" | "image" = panelTab === "page" ? "image" : "watermark"

  // 框选、下载浮层、光标、参考线与旋转 HUD
  const [marqueeRect, setMarqueeRect] = useState<{ x: number; y: number; width: number; height: number } | null>(null)
  const [hoverHandle, setHoverHandle] = useState<string | null>(null)
  const [imageDownloadMenuOpen, setImageDownloadMenuOpen] = useState(false)
  const [imageDownloadFormat, setImageDownloadFormat] = useState<ImageDownloadFormat>("png")
  const [imageDownloadScale, setImageDownloadScale] = useState(1)
  const [imageDownloadCompress, setImageDownloadCompress] = useState(false)
  const [multiAlignMenuOpen, setMultiAlignMenuOpen] = useState(false)
  const [cursor, setCursor] = useState("default")
  const [draggingElements, setDraggingElements] = useState(false)
  const [guides, setGuides] = useState<EditorGuides>({ v: [], h: [] })
  const guidesRef = useRef<EditorGuides>({ v: [], h: [] })
  const [hudAngle, setHudAngle] = useState<number | null>(null)
  const [canvasReady, setCanvasReady] = useState(false)
  const [showGrid, setShowGrid] = useState(true)
  const [discardConfirmOpen, setDiscardConfirmOpen] = useState(false)
  const initialSnapshotRef = useRef<string | null>(null)

  const updateGuides = useCallback((next: EditorGuides) => {
    const prev = guidesRef.current
    const same =
      prev.v.length === next.v.length &&
      prev.h.length === next.h.length &&
      prev.v.every((value, index) => value === next.v[index]) &&
      prev.h.every((value, index) => value === next.h[index])
    if (same) return
    guidesRef.current = next
    setGuides(next)
  }, [])

  // 右键菜单与 DOM / Canvas 交互 Refs
  const [contextMenu, setContextMenu] = useState<ContextMenuState>(null)
  const [openSubmenu, setOpenSubmenu] = useState<"layer" | "select" | "flip" | null>(null)
  const menuRef = useRef<HTMLDivElement | null>(null)
  const selectionToolbarRef = useRef<HTMLDivElement | null>(null)
  const contextMenuRef = useRef(contextMenu)
  contextMenuRef.current = contextMenu

  const elementClipboardRef = useRef<PdfWatermarkElement[]>([])
  const lastCanvasPointerRef = useRef<{ clientX: number; clientY: number } | null>(null)
  const copySelectionAsPngRef = useRef<((ids: string[]) => Promise<void>) | null>(null)
  const pasteCommandRef = useRef<(() => Promise<void>) | null>(null)
  const pasteFromClipboardDataRef = useRef<((data: DataTransfer) => void) | null>(null)
  const layerListScrollRef = useRef<HTMLDivElement | null>(null)

  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const stageRef = useRef<HTMLDivElement | null>(null)
  const thumbCanvasesRef = useRef<Map<number, HTMLCanvasElement>>(new Map())
  const interactionRef = useRef<Interaction | null>(null)
  const dragPreviewRef = useRef<DragPreview>(null)
  const rotationPreviewRef = useRef<RotationPreview>(null)
  const rotationHudRef = useRef<number | null>(null)
  const dragStartRef = useRef<DragStartState | null>(null)
  const marqueeRef = useRef<{
    startX: number
    startY: number
    pointerId: number
    additive: boolean
    baseIds: string[]
    moved: boolean
  } | null>(null)

  const rotationDisplayRef = useRef<number | null>(null)
  const rotationSnapRef = useRef<number | null>(null)
  const moveSnapRef = useRef<{ x: number | null; y: number | null }>({ x: null, y: null })
  const rotationLastPointerAngleRef = useRef<number | null>(null)
  const rotationAccumulatedRef = useRef<number | null>(null)

  const draftRef = useRef(draft)
  const selectedIdsRef = useRef<string[]>([])
  draftRef.current = draft
  selectedIdsRef.current = selectedIds

  const pagePaths = previewImagePaths && previewImagePaths.length > 0 ? previewImagePaths : [""]
  const activePagePath = pagePaths[activePageIndex] ?? ""
  const activePagePathRef = useRef(activePagePath)
  activePagePathRef.current = activePagePath
  const pagePathsKey = pagePaths.join("|")
  const panelScopeRef = useRef<"all" | "pages">(panelTab === "sticker" ? "pages" : "all")
  panelScopeRef.current = panelTab === "sticker" ? "pages" : "all"
  const panelTabRef = useRef<PanelTab>(panelTab)
  panelTabRef.current = panelTab

  // 跨 Hook 桥接 Refs，保证初始化顺序线性无环
  const getSelectionFrameRef = useRef<() => SelectionFrame>(() => null)
  const updateElementRef = useRef<(id: string, patch: Partial<PdfWatermarkElement>) => void>(() => undefined)
  const switchPanelTabRef = useRef<(next: PanelTab) => void>(() => undefined)

  // —— 子 Hooks 接入 ——
  const editorImages = useEditorImages({
    open,
    pagePaths,
    pagePathsKey,
    elements: draft.elements,
  })

  const pageLayout = usePageLayout({
    draft,
    setDraft,
    canvasRef,
    pageImagesRef: editorImages.pageImagesRef,
    pagePaths,
    activePageIndex,
    updateGuides,
  })
  const { canvasWidth, canvasHeight } = pageLayout

  const zoomState = useEditorZoom({
    open,
    canvasRef,
    stageRef,
    canvasWidth,
    canvasHeight,
    canvasSizeRef: pageLayout.canvasSizeRef,
    getSelectionFrame: () => getSelectionFrameRef.current(),
    setDraft,
    onStageBlankPointerDown: () => {
      if (selectedIdsRef.current.length > 0) setSelectedIds([])
      setHoverHandle(null)
    },
  })

  const textEditor = useInlineTextEditor({
    draft,
    setDraft,
    setSelectedIds,
    updateElement: (id, patch) => updateElementRef.current(id, patch),
    canvasRef,
    canvasWidth,
    canvasHeight,
    zoom: zoomState.zoom,
    activePagePath,
    activeToolRef,
    setActiveTool,
    setCursor,
  })

  const renderer = useCanvasRenderer({
    open,
    canvasReady,
    setCanvasReady,
    canvasRef,
    thumbCanvasesRef,
    draft,
    draftRef,
    canvasWidth,
    canvasHeight,
    zoom: zoomState.zoom,
    zoomRef: zoomState.zoomRef,
    editMode,
    panelTab,
    activePagePath,
    pagePaths,
    pagePathsKey,
    pageImagesRef: editorImages.pageImagesRef,
    watermarkImagesRef: editorImages.watermarkImagesRef,
    imageVersion: editorImages.imageVersion,
    imageStatus: editorImages.imageStatus,
    interactionRef,
    dragPreviewRef,
    rotationPreviewRef,
    rotationHudRef,
    selectedIds,
    selectedIdsRef,
    hudAngle,
    hoverHandle,
    marqueeRect,
    guides,
    guidesRef,
    draftDrawing,
    toolWidth,
    toolColor,
    textDraftElementId: textEditor.textDraft?.elementId,
  })
  getSelectionFrameRef.current = renderer.getSelectionFrame

  const elementsState = useWatermarkElements({
    draft,
    setDraft,
    draftRef,
    selectedIds,
    setSelectedIds,
    selectedIdsRef,
    panelTab,
    setPanelTab,
    panelScopeRef,
    activePagePath,
    canvasWidth,
    canvasHeight,
    editMode,
    hasTextDraft: textEditor.textDraft !== null,
    railView,
    setRailView,
    switchPanelTab: (next) => switchPanelTabRef.current(next),
    interactionRef,
    dragStartRef,
    marqueeRef,
    setMarqueeRect,
    setHoverHandle,
    updateGuides,
    setHudAngle,
    rotationPreviewRef,
    rotationHudRef,
    getGeometryContext: renderer.getGeometryContext,
    drawRef: renderer.drawRef,
  })
  updateElementRef.current = elementsState.updateElement

  const history = useEditorHistory({
    draftRef,
    interactionRef,
    dragStartRef,
    activePagePathRef,
    panelScopeRef,
    setDraft,
    setSelectedIds,
    onCancelAnimations: () => {
      elementsState.cancelRotationAnimation()
      elementsState.stopAngleStepLoop()
    },
    onResetGuidesAndHud: () => {
      setHoverHandle(null)
      updateGuides({ v: [], h: [] })
      setHudAngle(null)
      setContextMenu(null)
    },
  })

  function closeContextMenu() {
    setContextMenu(null)
    setOpenSubmenu(null)
  }

  function runContextMenuAction(action: () => void) {
    closeContextMenu()
    action()
  }

  function selectPage(index: number) {
    textEditor.cancelTextDraft()
    setActivePageIndex(index)
    setSelectedIds([])
    interactionRef.current = null
    dragStartRef.current = null
    setHoverHandle(null)
    updateGuides({ v: [], h: [] })
    setHudAngle(null)
    setContextMenu(null)
  }

  function switchPanelTab(next: PanelTab) {
    if (next === panelTabRef.current) return
    elementsState.cancelRotationAnimation()
    elementsState.stopAngleStepLoop()
    interactionRef.current = null
    dragStartRef.current = null
    marqueeRef.current = null
    setMarqueeRect(null)
    setHoverHandle(null)
    updateGuides({ v: [], h: [] })
    setHudAngle(null)
    setSelectedIds([])
    setContextMenu(null)
    elementsState.resetRowDrag()
    setActiveTool("select")
    setShapeMenuOpen(false)
    setDraftDrawing(null)
    drawingRef.current = null
    textEditor.commitTextDraft()
    textEditor.setTextAlignMenuOpen(false)
    setCursor("default")
    setPanelTab(next)
  }
  switchPanelTabRef.current = switchPanelTab

  function clientToCanvasPoint(clientX: number, clientY: number) {
    const rect = canvasRef.current?.getBoundingClientRect()
    if (!rect || rect.width <= 0 || rect.height <= 0) {
      return { x: canvasWidth / 2, y: canvasHeight / 2 }
    }
    return {
      x: ((clientX - rect.left) / rect.width) * canvasWidth,
      y: ((clientY - rect.top) / rect.height) * canvasHeight,
    }
  }

  const clipboard = useEditorClipboard({
    draftRef,
    activePagePathRef,
    panelScopeRef,
    canvasRef,
    layerListScrollRef,
    interactionRef,
    dragStartRef,
    lastCanvasPointerRef,
    elementClipboardRef,
    watermarkImagesRef: editorImages.watermarkImagesRef,
    imageStatus: editorImages.imageStatus,
    localPreviews: editorImages.localPreviews,
    canvasWidth,
    canvasHeight,
    imageDownloadFormat,
    imageDownloadScale,
    imageDownloadCompress,
    setImageDownloadMenuOpen,
    setDraft,
    setSelectedIds,
    switchPanelTab,
    removeElements: elementsState.removeElements,
    getGeometryContext: renderer.getGeometryContext,
    clientToCanvasPoint,
  })
  pasteCommandRef.current = clipboard.pasteCommand
  pasteFromClipboardDataRef.current = clipboard.pasteFromClipboardData
  copySelectionAsPngRef.current = clipboard.copySelectionAsPng

  const mediaActions = useEditorMediaActions({
    activePagePath,
    activePagePathRef,
    panelTab,
    panelTabRef,
    setPanelTab,
    canvasWidth,
    canvasHeight,
    selectedElement: elementsState.selectedElement,
    watermarkImagesRef: editorImages.watermarkImagesRef,
    setImageStatus: editorImages.setImageStatus,
    registerLocalPreviews: editorImages.registerLocalPreviews,
    setDraft,
    setSelectedIds,
    updateElement: elementsState.updateElement,
    switchPanelTab,
    getGeometryContext: renderer.getGeometryContext,
    insertPastedElements: clipboard.insertPastedElements,
  })

  const assetLib = useAssetLibrary({
    open,
    railView,
    libraryRoot,
    elements: draft.elements,
    selectedIds,
    canvasWidth,
    canvasHeight,
    clientToCanvasPoint,
    onInsertAsset: mediaActions.insertAssetToCanvas,
  })

  const pointer = useCanvasPointer({
    open,
    canvasRef,
    draft,
    setDraft,
    draftRef,
    selectedIds,
    setSelectedIds,
    selectedIdsRef,
    canvasWidth,
    canvasHeight,
    editMode,
    panelTab,
    activePagePath,
    activeTool,
    setActiveTool,
    activeToolRef,
    toolColor,
    toolWidth,
    setShapeMenuOpen,
    draftDrawing,
    setDraftDrawing,
    drawingRef,
    setCursor,
    draggingElements,
    setDraggingElements,
    setHoverHandle,
    setHudAngle,
    setMarqueeRect,
    marqueeRef,
    interactionRef,
    dragStartRef,
    dragPreviewRef,
    rotationPreviewRef,
    rotationHudRef,
    rotationDisplayRef,
    rotationSnapRef,
    moveSnapRef,
    rotationLastPointerAngleRef,
    rotationAccumulatedRef,
    lastCanvasPointerRef,
    spaceHeldRef: zoomState.spaceHeldRef,
    panRef: zoomState.panRef,
    textDraftRef: textEditor.textDraftRef,
    setTextDraft: textEditor.setTextDraft,
    setTextAlignMenuOpen: textEditor.setTextAlignMenuOpen,
    setTextFontMenuOpen: textEditor.setTextFontMenuOpen,
    suppressTextClickRef: textEditor.suppressTextClickRef,
    getGeometryContext: renderer.getGeometryContext,
    getBackgroundDisplaySize: pageLayout.getBackgroundDisplaySize,
    scheduleFrame: renderer.scheduleFrame,
    draw: renderer.draw,
    updateGuides,
    updateElement: elementsState.updateElement,
    toggleUnitSelection: elementsState.toggleUnitSelection,
    commitTextDraft: textEditor.commitTextDraft,
    cancelRotationAnimation: elementsState.cancelRotationAnimation,
    commitHistoryIfChanged: history.commitHistoryIfChanged,
    switchPanelTab,
  })

  const shortcuts = useEditorShortcuts({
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
    zoom: zoomState.zoom,
    draggingCanvas: draggingElements,
    activePageIndex,
    setActivePageIndex,
    pagePathsLength: pagePaths.length,
    activePagePathRef,
    panelScopeRef,
    activeToolRef,
    setActiveTool,
    setShapeMenuOpen,
    shapeMenuOpen,
    setDraftDrawing,
    drawingRef,
    zoomMenuOpen: zoomState.zoomMenuOpen,
    setZoomMenuOpen: zoomState.setZoomMenuOpen,
    setZoomInput: zoomState.setZoomInput,
    textDraftRef: textEditor.textDraftRef,
    setTextDraft: textEditor.setTextDraft,
    setTextAlignMenuOpen: textEditor.setTextAlignMenuOpen,
    setTextFontMenuOpen: textEditor.setTextFontMenuOpen,
    setPanelTab,
    setRailView,
    layerDetailId: elementsState.layerDetailId,
    setLayerDetailId: elementsState.setLayerDetailId,
    layerDetailGroupId: elementsState.layerDetailGroupId,
    setLayerDetailGroupId: elementsState.setLayerDetailGroupId,
    setRenamingElementId: elementsState.setRenamingElementId,
    renameCancelRef: elementsState.renameCancelRef,
    setPageInput: pageLayout.setPageInput,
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
    spaceHeldRef: zoomState.spaceHeldRef,
    setSpaceHeld: zoomState.setSpaceHeld,
    panRef: zoomState.panRef,
    setIsPanning: zoomState.setIsPanning,
    contextMenu,
    contextMenuRef,
    closeContextMenu,
    menuRef,
    selectionToolbarRef,
    selectionToolbarTarget: elementsState.selectionToolbarTarget,
    setImageDownloadMenuOpen,
    setMultiAlignMenuOpen,
    assetUploadOpen: assetLib.assetUploadOpen,
    getGeometryContextRef: renderer.getGeometryContextRef,
    fitToStage: zoomState.fitToStage,
    undo: history.undo,
    redo: history.redo,
    resetHistory: history.resetHistory,
    clearHistoryTimer: history.clearHistoryTimer,
    scheduleHistoryCommit: history.scheduleHistoryCommit,
    cancelRotationAnimation: elementsState.cancelRotationAnimation,
    stopAngleStepLoop: elementsState.stopAngleStepLoop,
    clearSelection: elementsState.clearSelection,
    copyElementsToClipboard: clipboard.copyElementsToClipboard,
    cutElements: clipboard.cutElements,
    duplicateElements: elementsState.duplicateElements,
    nudgeSelection: elementsState.nudgeSelection,
    removeElements: elementsState.removeElements,
    moveSelection: elementsState.moveSelection,
    groupSelection: elementsState.groupSelection,
    ungroupSelection: elementsState.ungroupSelection,
    copySelectionAsPngRef,
    pasteFromClipboardDataRef,
  })

  void textEditor.saveTextDraft

  function handleCanvasContextMenu(event: ReactMouseEvent<HTMLCanvasElement>) {
    lastCanvasPointerRef.current = { clientX: event.clientX, clientY: event.clientY }
    if (activeTool !== "select") {
      event.preventDefault()
      return
    }
    if (editMode === "image" || !draft.enabled) return
    event.preventDefault()
    const rect = event.currentTarget.getBoundingClientRect()
    const hit = hitTestElements(
      ((event.clientX - rect.left) * canvasWidth) / rect.width,
      ((event.clientY - rect.top) * canvasHeight) / rect.height,
      selectedIdsRef.current,
      renderer.getGeometryContext(),
      true,
    )
    const ids = hit ? hit.ids : selectedIdsRef.current
    if (ids.length === 0) {
      closeContextMenu()
      return
    }
    if (hit) setSelectedIds(normalizeSelection(ids, draftRef.current.elements))
    const dialog = event.currentTarget.closest('[data-slot="dialog-content"]') as HTMLElement | null
    const dialogRect = dialog?.getBoundingClientRect()
    setOpenSubmenu(null)
    setContextMenu({
      x: event.clientX - (dialogRect?.left ?? rect.left),
      y: event.clientY - (dialogRect?.top ?? rect.top),
      ids,
    })
  }

  function handleLayerRowContextMenu(event: ReactMouseEvent<HTMLElement>, ids: string[]) {
    if (ids.length === 0) return
    event.preventDefault()
    event.stopPropagation()
    switchPanelTab("sticker")
    setSelectedIds(normalizeSelection(ids, draftRef.current.elements))
    const dialog = event.currentTarget.closest('[data-slot="dialog-content"]') as HTMLElement | null
    const dialogRect = dialog?.getBoundingClientRect()
    setOpenSubmenu(null)
    setContextMenu({
      x: event.clientX - (dialogRect?.left ?? 0),
      y: event.clientY - (dialogRect?.top ?? 0),
      ids,
    })
  }

  // —— 保存前校验与导出 ——
  const { canSave, saveBlockReason } = validateWatermarkDraft({
    draft,
    imageStatus: editorImages.imageStatus,
    geoCtx: renderer.getGeometryContext(),
    canvasWidth,
    canvasHeight,
  })

  function handleSave() {
    if (!canSave) {
      if (saveBlockReason) toast.error(saveBlockReason)
      return
    }
    const elements = buildSavedWatermarkElements({
      elements: draft.elements,
      watermarkImages: editorImages.watermarkImagesRef.current,
      geoCtx: renderer.getGeometryContext(),
      canvasWidth,
      canvasHeight,
    })
    onSave({ ...draft, elements })
    onOpenChange(false)
  }

  const currentQuality = Math.min(100, Math.max(1, Math.round(Number(draft.exportQuality) || 100)))
  const estimatedBytes = estimateExportBytes({
    quality: currentQuality,
    pagePaths,
    previewImageSizes,
    draft,
    assets: assetLib.assets,
    pageImages: editorImages.pageImagesRef.current,
    watermarkImages: editorImages.watermarkImagesRef.current,
  })

  useEffect(() => {
    setDiscardConfirmOpen(false)
    if (!open) {
      initialSnapshotRef.current = null
      return
    }
    // 等待内部状态与 settings 同步稳定后再记录初始快照，避免刚打开未操作时误判为有改动
    const timer = window.setTimeout(() => {
      initialSnapshotRef.current = JSON.stringify(draftRef.current)
    }, 0)
    return () => window.clearTimeout(timer)
  }, [open])

  function handleDialogOpenChange(nextOpen: boolean) {
    if (nextOpen) {
      onOpenChange(true)
      return
    }
    const hasUnsaved =
      initialSnapshotRef.current !== null && JSON.stringify(draftRef.current) !== initialSnapshotRef.current
    if (hasUnsaved) {
      setDiscardConfirmOpen(true)
      return
    }
    onOpenChange(false)
  }

  return (
    <Dialog open={open} onOpenChange={handleDialogOpenChange}>
      <DialogContent
        className="flex max-h-[calc(100vh-2rem)] flex-col gap-4 sm:max-w-[1200px]"
        style={{ height: EDITOR_DIALOG_HEIGHT }}
      >
        <TooltipProvider delay={300}>
          <DialogHeader>
            <DialogTitle>导出编辑</DialogTitle>
            <DialogDescription>
              {targetLabel ? `${targetLabel} · ` : ""}每张图片一页 · 页面 {pageLayout.pageWidthInch}×{pageLayout.pageHeightInch} 英寸。右侧胶囊工具栏可展开「水印 / 资产 / 图层 / 页面」面板，下方为画布编辑区。
            </DialogDescription>
          </DialogHeader>

          <div className="relative min-h-0 flex-1 overflow-hidden">
            <CanvasStage
              pagePaths={pagePaths}
              activePageIndex={activePageIndex}
              selectPage={selectPage}
              showGrid={showGrid}
              setShowGrid={setShowGrid}
              stageRef={stageRef}
              railView={railView}
              panelTab={panelTab}
              enabled={draft.enabled}
              activeTool={activeTool}
              toolColor={toolColor}
              setToolColor={setToolColor}
              toolWidth={toolWidth}
              setToolWidth={setToolWidth}
              shapeMenuOpen={shapeMenuOpen}
              setShapeMenuOpen={setShapeMenuOpen}
              cursor={cursor}
              draggingCanvas={draggingElements}
              selectedIds={selectedIds}
              setSelectedIds={setSelectedIds}
              watermarkImages={editorImages.watermarkImagesRef.current}
              multiAlignMenuOpen={multiAlignMenuOpen}
              setMultiAlignMenuOpen={setMultiAlignMenuOpen}
              imageDownloadMenuOpen={imageDownloadMenuOpen}
              setImageDownloadMenuOpen={setImageDownloadMenuOpen}
              imageDownloadFormat={imageDownloadFormat}
              setImageDownloadFormat={setImageDownloadFormat}
              imageDownloadScale={imageDownloadScale}
              setImageDownloadScale={setImageDownloadScale}
              imageDownloadCompress={imageDownloadCompress}
              setImageDownloadCompress={setImageDownloadCompress}
              contextMenu={contextMenu}
              menuRef={menuRef}
              openSubmenu={openSubmenu}
              setOpenSubmenu={setOpenSubmenu}
              runContextMenuAction={runContextMenuAction}
              handleCanvasContextMenu={handleCanvasContextMenu}
              pasteCommandRef={pasteCommandRef}
              selectionToolbarRef={selectionToolbarRef}
              addImageFromToolbar={mediaActions.addImageFromToolbar}
              replaceSelectedImage={mediaActions.replaceSelectedImage}
              pageLayout={pageLayout}
              zoomState={zoomState}
              renderer={renderer}
              textEditor={textEditor}
              elementsState={elementsState}
              history={history}
              clipboard={clipboard}
              pointer={pointer}
              shortcuts={shortcuts}
              assetLib={assetLib}
            />

            <RightRailPanel
              railView={railView}
              panelTab={panelTab}
              draft={draft}
              setDraft={setDraft}
              selectedIds={selectedIds}
              selectedIdsRef={selectedIdsRef}
              activePageIndex={activePageIndex}
              pagePaths={pagePaths}
              detailRows={detailRows}
              setDetailRows={setDetailRows}
              layerListScrollRef={layerListScrollRef}
              currentQuality={currentQuality}
              estimatedBytes={estimatedBytes}
              editorImages={editorImages}
              pageLayout={pageLayout}
              renderer={renderer}
              elementsState={elementsState}
              assetLib={assetLib}
              switchPanelTab={switchPanelTab}
              onLayerRowContextMenu={handleLayerRowContextMenu}
              onAddImageElement={mediaActions.addImageElement}
              onAddImageSticker={mediaActions.addImageSticker}
              onReplaceSelectedImage={mediaActions.replaceSelectedImage}
            />
          </div>

          <input
            ref={mediaActions.fileInputRef}
            type="file"
            accept={ACCEPTED_IMAGE_TYPES}
            className="hidden"
            onChange={mediaActions.handleFileChange}
          />

          <DialogFooter>
            {!canSave && saveBlockReason ? (
              <p className="mr-auto text-xs text-destructive">{saveBlockReason}</p>
            ) : null}
            <Button type="button" variant="outline" onClick={() => handleDialogOpenChange(false)}>
              取消
            </Button>
            <Button type="button" disabled={!canSave} onClick={handleSave}>
              开始导出
            </Button>
          </DialogFooter>

          <AlertDialog open={discardConfirmOpen} onOpenChange={setDiscardConfirmOpen}>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>放弃未保存的修改？</AlertDialogTitle>
                <AlertDialogDescription>
                  当前水印配置和画布调整尚未导出，关闭后本次修改将丢失。
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>继续编辑</AlertDialogCancel>
                <AlertDialogAction
                  variant="destructive"
                  onClick={() => {
                    setDiscardConfirmOpen(false)
                    onOpenChange(false)
                  }}
                >
                  放弃并关闭
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </TooltipProvider>
      </DialogContent>
    </Dialog>
  )
}
