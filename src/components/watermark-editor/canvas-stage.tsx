import type {
  Dispatch,
  MouseEvent as ReactMouseEvent,
  RefObject,
  SetStateAction,
} from "react"

import { CanvasContextMenu } from "./canvas-context-menu"
import {
  PREVIEW_INSET_LEFT,
  PREVIEW_INSET_RIGHT_COLLAPSED,
  PREVIEW_INSET_RIGHT_EXPANDED,
  SHAPE_TOOL_OPTIONS,
  ZOOM_TRANSITION_MS,
} from "./constants"
import {
  BottomQuickToolbar,
  DrawingPaletteBar,
  HistoryOverlayBar,
  PageThumbnailRail,
  ZoomControlsOverlay,
} from "./editor-chrome"
import { getGroupFrame } from "./geometry"
import type { useCanvasPointer } from "./hooks/use-canvas-pointer"
import type { useCanvasRenderer } from "./hooks/use-canvas-renderer"
import type { useEditorClipboard } from "./hooks/use-editor-clipboard"
import type { useEditorHistory } from "./hooks/use-editor-history"
import type { useEditorShortcuts } from "./hooks/use-editor-shortcuts"
import type { useEditorZoom } from "./hooks/use-editor-zoom"
import type { useInlineTextEditor } from "./hooks/use-inline-text-editor"
import type { usePageLayout } from "./hooks/use-page-layout"
import type { useWatermarkElements } from "./hooks/use-watermark-elements"
import { InlineTextEditor } from "./inline-text-editor"
import { SelectionFloatingToolbar } from "./selection-floating-toolbar"
import type {
  ContextMenuState,
  EditorTool,
  ImageDownloadFormat,
  PanelTab,
  RailView,
} from "./types"
import type { useAssetLibrary } from "./use-asset-library"

interface CanvasStageProps {
  pagePaths: string[]
  activePageIndex: number
  selectPage: (index: number) => void
  showGrid: boolean
  setShowGrid: Dispatch<SetStateAction<boolean>>
  stageRef: RefObject<HTMLDivElement | null>
  railView: RailView
  panelTab: PanelTab
  enabled: boolean
  activeTool: EditorTool
  toolColor: string
  setToolColor: (color: string) => void
  toolWidth: number
  setToolWidth: (width: number) => void
  shapeMenuOpen: boolean
  setShapeMenuOpen: Dispatch<SetStateAction<boolean>>
  cursor: string
  draggingCanvas: boolean
  selectedIds: string[]
  setSelectedIds: Dispatch<SetStateAction<string[]>>
  watermarkImages: Map<string, HTMLImageElement>
  multiAlignMenuOpen: boolean
  setMultiAlignMenuOpen: Dispatch<SetStateAction<boolean>>
  imageDownloadMenuOpen: boolean
  setImageDownloadMenuOpen: Dispatch<SetStateAction<boolean>>
  imageDownloadFormat: ImageDownloadFormat
  setImageDownloadFormat: Dispatch<SetStateAction<ImageDownloadFormat>>
  imageDownloadScale: number
  setImageDownloadScale: Dispatch<SetStateAction<number>>
  imageDownloadCompress: boolean
  setImageDownloadCompress: Dispatch<SetStateAction<boolean>>
  contextMenu: ContextMenuState
  menuRef: RefObject<HTMLDivElement | null>
  openSubmenu: "layer" | "select" | "flip" | null
  setOpenSubmenu: (submenu: "layer" | "select" | "flip" | null) => void
  runContextMenuAction: (action: () => void) => void
  handleCanvasContextMenu: (event: ReactMouseEvent<HTMLCanvasElement>) => void
  pasteCommandRef: RefObject<(() => Promise<void>) | null>
  selectionToolbarRef: RefObject<HTMLDivElement | null>
  addImageFromToolbar: () => void
  replaceSelectedImage: () => void
  pageLayout: ReturnType<typeof usePageLayout>
  zoomState: ReturnType<typeof useEditorZoom>
  renderer: ReturnType<typeof useCanvasRenderer>
  textEditor: ReturnType<typeof useInlineTextEditor>
  elementsState: ReturnType<typeof useWatermarkElements>
  history: ReturnType<typeof useEditorHistory>
  clipboard: ReturnType<typeof useEditorClipboard>
  pointer: ReturnType<typeof useCanvasPointer>
  shortcuts: ReturnType<typeof useEditorShortcuts>
  assetLib: ReturnType<typeof useAssetLibrary>
}

/**
 * 水印编辑器主画布舞台区：
 * 组合多页缩略图轨道、画布滚动视口、Canvas 节点、行内文本编辑浮层、选中工具条、右键菜单、
 * 页面尺寸拖拽手柄及底部/角落悬浮控制条。
 */
export function CanvasStage({
  pagePaths,
  activePageIndex,
  selectPage,
  showGrid,
  setShowGrid,
  stageRef,
  railView,
  panelTab,
  enabled,
  activeTool,
  toolColor,
  setToolColor,
  toolWidth,
  setToolWidth,
  shapeMenuOpen,
  setShapeMenuOpen,
  cursor,
  draggingCanvas,
  selectedIds,
  setSelectedIds,
  watermarkImages,
  multiAlignMenuOpen,
  setMultiAlignMenuOpen,
  imageDownloadMenuOpen,
  setImageDownloadMenuOpen,
  imageDownloadFormat,
  setImageDownloadFormat,
  imageDownloadScale,
  setImageDownloadScale,
  imageDownloadCompress,
  setImageDownloadCompress,
  contextMenu,
  menuRef,
  openSubmenu,
  setOpenSubmenu,
  runContextMenuAction,
  handleCanvasContextMenu,
  pasteCommandRef,
  selectionToolbarRef,
  addImageFromToolbar,
  replaceSelectedImage,
  pageLayout,
  zoomState,
  renderer,
  textEditor,
  elementsState,
  history,
  clipboard,
  pointer,
  shortcuts,
  assetLib,
}: CanvasStageProps) {
  const { canvasWidth, canvasHeight } = pageLayout
  const isShapeToolActive = SHAPE_TOOL_OPTIONS.some((option) => option.tool === activeTool)

  return (
    <div className="flex h-full min-h-0 flex-col gap-3">
      <div className="relative min-h-0 flex-1 overflow-hidden rounded-lg bg-[#eef1f5] ring-1 ring-black/5 dark:bg-neutral-900 dark:ring-white/10">
        <PageThumbnailRail
          pagePaths={pagePaths}
          activePageIndex={activePageIndex}
          canvasWidth={canvasWidth}
          canvasHeight={canvasHeight}
          onSelectPage={selectPage}
          setThumbCanvas={renderer.setThumbCanvas}
        />

        {showGrid ? (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0"
            style={{
              backgroundImage: "radial-gradient(circle, rgba(148, 163, 184, 0.55) 1px, transparent 1px)",
              backgroundSize: "24px 24px",
              backgroundPosition: "-1px -1px",
            }}
          />
        ) : null}

        <div
          ref={stageRef}
          className="scrollbar-none relative flex h-full overflow-auto pt-4 pb-12 transition-[padding-right] duration-[250ms] ease-[cubic-bezier(0.22,1,0.36,1)]"
          style={{
            cursor: zoomState.spaceHeld ? (zoomState.isPanning ? "grabbing" : "grab") : undefined,
            paddingLeft: PREVIEW_INSET_LEFT,
            paddingRight: railView === null ? PREVIEW_INSET_RIGHT_COLLAPSED : PREVIEW_INSET_RIGHT_EXPANDED,
          }}
          onPointerDown={zoomState.handleStagePointerDown}
          onPointerMove={zoomState.handleStagePointerMove}
          onPointerUp={zoomState.handleStagePointerUp}
          onPointerCancel={zoomState.handleStagePointerUp}
        >
          <div
            className="relative m-auto shrink-0"
            style={{
              width: canvasWidth * zoomState.zoom,
              height: canvasHeight * zoomState.zoom,
              transition: zoomState.zoomAnimating
                ? `width ${ZOOM_TRANSITION_MS}ms cubic-bezier(0.22,1,0.36,1), height ${ZOOM_TRANSITION_MS}ms cubic-bezier(0.22,1,0.36,1)`
                : undefined,
            }}
          >
            <canvas
              ref={renderer.setMainCanvas}
              style={{
                width: "100%",
                height: "100%",
                cursor: zoomState.spaceHeld ? (zoomState.isPanning ? "grabbing" : "grab") : cursor,
              }}
              className="block touch-none bg-white shadow-[0_10px_30px_-8px_rgba(15,23,42,0.35),0_2px_6px_rgba(15,23,42,0.12)]"
              onPointerDown={pointer.handlePointerDown}
              onPointerMove={pointer.handlePointerMove}
              onPointerUp={pointer.handlePointerUp}
              onPointerCancel={pointer.handlePointerUp}
              onDoubleClick={pointer.handleCanvasDoubleClick}
              onContextMenu={handleCanvasContextMenu}
              onDragOver={assetLib.handleCanvasAssetDragOver}
              onDrop={assetLib.handleCanvasAssetDrop}
              onPointerLeave={pointer.handlePointerLeave}
            />

            {textEditor.textDraft ? (
              <InlineTextEditor
                textDraft={textEditor.textDraft}
                textDraftElement={textEditor.textDraftElement}
                textEditorLeft={textEditor.textEditorLeft}
                textEditorTop={textEditor.textEditorTop}
                textEditorBoxWidth={textEditor.textEditorBoxWidth}
                textEditorBoxHeight={textEditor.textEditorBoxHeight}
                textEditorTransform={textEditor.textEditorTransform}
                textDraftSizePx={textEditor.textDraftSizePx}
                textDraftSizePxRounded={textEditor.textDraftSizePxRounded}
                textDraftLineHeight={textEditor.textDraftLineHeight}
                textDraftTextShadow={textEditor.textDraftTextShadow}
                textDraftOpacity={textEditor.textDraftOpacity}
                zoom={zoomState.zoom}
                canvasWidth={canvasWidth}
                editorBarAnchor={textEditor.editorBarAnchor}
                textInputRef={textEditor.textInputRef}
                editorToolbarRef={textEditor.editorToolbarRef}
                editorPointerDownRef={textEditor.editorPointerDownRef}
                textFontMenuOpen={textEditor.textFontMenuOpen}
                setTextFontMenuOpen={textEditor.setTextFontMenuOpen}
                textAlignMenuOpen={textEditor.textAlignMenuOpen}
                setTextAlignMenuOpen={textEditor.setTextAlignMenuOpen}
                setTextDraft={textEditor.setTextDraft}
                onBlur={textEditor.handleTextDraftBlur}
                onOpenMoreStyles={() => {
                  const target = textEditor.commitTextDraft()
                  if (target) elementsState.openLayerDetail(target)
                }}
              />
            ) : null}

            <SelectionFloatingToolbar
              menuHost={shortcuts.menuHost}
              draggingCanvas={draggingCanvas}
              selectedTextElement={elementsState.selectedTextElement}
              selectedStyleElement={elementsState.selectedStyleElement}
              selectedGroupElements={elementsState.selectedGroupElements}
              selectedMultiElements={elementsState.selectedMultiElements}
              selectionInSingleGroup={elementsState.selectionInSingleGroup}
              selectionToolbarRef={selectionToolbarRef}
              selectionToolbarPos={shortcuts.selectionToolbarPos}
              canvasWidth={canvasWidth}
              textFontMenuOpen={textEditor.textFontMenuOpen}
              setTextFontMenuOpen={textEditor.setTextFontMenuOpen}
              textAlignMenuOpen={textEditor.textAlignMenuOpen}
              setTextAlignMenuOpen={textEditor.setTextAlignMenuOpen}
              multiAlignMenuOpen={multiAlignMenuOpen}
              setMultiAlignMenuOpen={setMultiAlignMenuOpen}
              railView={railView}
              layerDetailId={elementsState.layerDetailId}
              watermarkImages={watermarkImages}
              getGroupFrame={(ids) => getGroupFrame(ids, renderer.getGeometryContext())}
              updateElement={elementsState.updateElement}
              onCloseRailPanel={elementsState.closeRailPanel}
              onSelectIds={setSelectedIds}
              onOpenLayerDetail={elementsState.openLayerDetail}
              onReplaceSelectedImage={replaceSelectedImage}
              onGroupSelection={elementsState.groupSelection}
              onUngroupSelection={elementsState.ungroupSelection}
              onAlignSelection={elementsState.alignSelection}
              onDownloadSelectionAsPng={(ids) => void clipboard.downloadSelectionAsPng(ids)}
              onDownloadSelectedImage={(element) => void clipboard.downloadSelectedImage(element)}
              imageDownloadMenuOpen={imageDownloadMenuOpen}
              setImageDownloadMenuOpen={setImageDownloadMenuOpen}
              imageDownloadFormat={imageDownloadFormat}
              setImageDownloadFormat={setImageDownloadFormat}
              imageDownloadScale={imageDownloadScale}
              setImageDownloadScale={setImageDownloadScale}
              imageDownloadCompress={imageDownloadCompress}
              setImageDownloadCompress={setImageDownloadCompress}
            />

            {contextMenu ? (
              <CanvasContextMenu
                contextMenu={contextMenu}
                menuHost={shortcuts.menuHost}
                menuRef={menuRef}
                menuPosition={shortcuts.menuPosition}
                openSubmenu={openSubmenu}
                setOpenSubmenu={setOpenSubmenu}
                submenuSide={shortcuts.submenuSide}
                menuCanGroup={shortcuts.menuCanGroup}
                menuCanUngroup={shortcuts.menuCanUngroup}
                menuHasGroup={shortcuts.menuHasGroup}
                menuLowestIndex={shortcuts.menuLowestIndex}
                menuHighestIndex={shortcuts.menuHighestIndex}
                panelElementsLength={elementsState.panelElements.length}
                runAction={runContextMenuAction}
                onCopyAsPng={(ids) => void clipboard.copySelectionAsPng(ids)}
                onCopy={clipboard.copyElementsToClipboard}
                onCut={clipboard.cutElements}
                onDuplicate={elementsState.duplicateElements}
                onPaste={() => void pasteCommandRef.current?.()}
                onRemove={elementsState.removeElements}
                onGroup={elementsState.groupSelection}
                onUngroup={elementsState.ungroupSelection}
                onMoveLayer={(mode, ids) => elementsState.moveSelection(mode, ids)}
                onSelectLayers={elementsState.selectLayersCommand}
                onFlip={elementsState.flipElements}
              />
            ) : null}

            {panelTab === "page" ? (
              <>
                <div
                  role="separator"
                  aria-label="拖动调整页面宽度"
                  title="拖动调整页面宽度"
                  onPointerDown={(event) => pageLayout.startPageResize(event, "width")}
                  onPointerMove={pageLayout.handlePageResizeMove}
                  onPointerUp={pageLayout.handlePageResizeEnd}
                  onPointerCancel={pageLayout.handlePageResizeEnd}
                  className="absolute -right-1.5 top-1/2 z-20 h-10 w-1.5 -translate-y-1/2 cursor-ew-resize rounded-full bg-primary/60 transition-colors hover:bg-primary"
                />
                <div
                  role="separator"
                  aria-label="拖动调整页面高度"
                  title="拖动调整页面高度"
                  onPointerDown={(event) => pageLayout.startPageResize(event, "height")}
                  onPointerMove={pageLayout.handlePageResizeMove}
                  onPointerUp={pageLayout.handlePageResizeEnd}
                  onPointerCancel={pageLayout.handlePageResizeEnd}
                  className="absolute -bottom-1.5 left-1/2 z-20 h-1.5 w-10 -translate-x-1/2 cursor-ns-resize rounded-full bg-primary/60 transition-colors hover:bg-primary"
                />
              </>
            ) : null}

            {pageLayout.pageResizeHint ? (
              <div className="pointer-events-none absolute -top-7 left-1/2 z-20 -translate-x-1/2 whitespace-nowrap rounded bg-neutral-900/90 px-2 py-1 text-[10px] tabular-nums text-white">
                {pageLayout.pageResizeHint}
              </div>
            ) : null}
          </div>
        </div>

        <HistoryOverlayBar
          railView={railView}
          canUndo={history.historyState.canUndo}
          canRedo={history.historyState.canRedo}
          onUndo={history.undo}
          onRedo={history.redo}
        />

        <DrawingPaletteBar
          activeTool={activeTool}
          panelTab={panelTab}
          enabled={enabled}
          toolColor={toolColor}
          setToolColor={setToolColor}
          toolWidth={toolWidth}
          setToolWidth={setToolWidth}
        />

        <BottomQuickToolbar
          railView={railView}
          activeTool={activeTool}
          panelTab={panelTab}
          enabled={enabled}
          isShapeToolActive={isShapeToolActive}
          shapeMenuOpen={shapeMenuOpen}
          setShapeMenuOpen={setShapeMenuOpen}
          selectionIsPageElements={elementsState.selectionIsPageElements}
          canGroup={elementsState.canGroup}
          canUngroup={elementsState.canUngroup}
          selectedIds={selectedIds}
          onActivateTool={pointer.activateTool}
          onClearSelection={elementsState.clearSelection}
          onAddImageFromToolbar={addImageFromToolbar}
          onDuplicateSelected={elementsState.duplicateSelected}
          onGroupSelection={() => elementsState.groupSelection()}
          onUngroupSelection={() => elementsState.ungroupSelection()}
          onRemoveElements={elementsState.removeElements}
        />

        <ZoomControlsOverlay
          railView={railView}
          zoom={zoomState.zoom}
          zoomRef={zoomState.zoomRef}
          zoomMenuOpen={zoomState.zoomMenuOpen}
          setZoomMenuOpen={zoomState.setZoomMenuOpen}
          zoomInput={zoomState.zoomInput}
          setZoomInput={zoomState.setZoomInput}
          showGrid={showGrid}
          setShowGrid={setShowGrid}
          getSelectionFrame={renderer.getSelectionFrame}
          onFitToStage={zoomState.fitToStage}
          onZoomToSelection={zoomState.zoomToSelection}
          onZoomTo={zoomState.zoomTo}
          onResetZoom={zoomState.resetZoom}
          onCommitZoomInput={zoomState.commitZoomInput}
          onStepZoomInput={zoomState.stepZoomInput}
        />
      </div>
    </div>
  )
}
