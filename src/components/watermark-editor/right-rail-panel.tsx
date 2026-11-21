import type { Dispatch, MouseEvent as ReactMouseEvent, RefObject, SetStateAction } from "react"
import { FolderOpen, Layers, LayoutTemplate, PanelRightClose, Sparkles } from "lucide-react"

import { cn } from "@/lib/utils"
import type { PdfWatermarkSettings } from "@/types/desktop"
import { AssetLibraryPanel } from "./asset-library-panel"
import { IconTipButton } from "./controls"
import { getElementGeometry } from "./geometry"
import type { useCanvasRenderer } from "./hooks/use-canvas-renderer"
import type { useEditorImages } from "./hooks/use-editor-images"
import type { usePageLayout } from "./hooks/use-page-layout"
import type { useWatermarkElements } from "./hooks/use-watermark-elements"
import { GroupDetailPanel, LayerDetailPanel } from "./layer-detail-panel"
import { LayerPanel } from "./layer-panel"
import { PageSettingsPanel } from "./page-settings-panel"
import type { PanelTab, RailView } from "./types"
import type { useAssetLibrary } from "./use-asset-library"
import { WatermarkPanel } from "./watermark-panel"

interface RightRailPanelProps {
  railView: RailView
  panelTab: PanelTab
  draft: PdfWatermarkSettings
  setDraft: Dispatch<SetStateAction<PdfWatermarkSettings>>
  selectedIds: string[]
  selectedIdsRef: RefObject<string[]>
  activePageIndex: number
  pagePaths: string[]
  detailRows: Record<string, boolean>
  setDetailRows: Dispatch<SetStateAction<Record<string, boolean>>>
  layerListScrollRef: RefObject<HTMLDivElement | null>
  currentQuality: number
  estimatedBytes: number | null
  editorImages: ReturnType<typeof useEditorImages>
  pageLayout: ReturnType<typeof usePageLayout>
  renderer: ReturnType<typeof useCanvasRenderer>
  elementsState: ReturnType<typeof useWatermarkElements>
  assetLib: ReturnType<typeof useAssetLibrary>
  switchPanelTab: (next: PanelTab) => void
  onLayerRowContextMenu: (event: ReactMouseEvent<HTMLElement>, ids: string[]) => void
  onAddImageElement: () => void
  onAddImageSticker: () => void
  onReplaceSelectedImage: () => void
}

/**
 * 右侧悬浮胶囊面板：
 * 收纳「图层 / 资产库 / 水印 / 页面与底图」四个可折叠视图及图层、编组详情页。
 */
export function RightRailPanel({
  railView,
  panelTab,
  draft,
  setDraft,
  selectedIds,
  selectedIdsRef,
  activePageIndex,
  pagePaths,
  detailRows,
  setDetailRows,
  layerListScrollRef,
  currentQuality,
  estimatedBytes,
  editorImages,
  pageLayout,
  renderer,
  elementsState,
  assetLib,
  switchPanelTab,
  onLayerRowContextMenu,
  onAddImageElement,
  onAddImageSticker,
  onReplaceSelectedImage,
}: RightRailPanelProps) {
  function renderRailButton(key: Exclude<RailView, null>, label: string, Icon: typeof Sparkles) {
    const active = railView === key
    return (
      <IconTipButton
        side="left"
        label={label}
        ariaPressed={active}
        onClick={() => elementsState.switchRailView(key)}
        className={cn(
          "flex size-9 shrink-0 items-center justify-center rounded-full transition-colors duration-200",
          active
            ? "bg-primary/10 text-primary"
            : "text-neutral-800 hover:bg-neutral-100 dark:text-neutral-200 dark:hover:bg-neutral-800",
        )}
      >
        <Icon className="size-[18px]" />
      </IconTipButton>
    )
  }

  return (
    <div
      className={cn(
        "absolute right-3 top-1/2 z-30 flex -translate-y-1/2 flex-row-reverse overflow-hidden rounded-[26px] bg-white ring-1 ring-black/5 dark:bg-neutral-900 dark:ring-white/10",
        "transition-[width,height] duration-[250ms] ease-[cubic-bezier(0.22,1,0.36,1)]",
        railView === null ? "h-[190px] w-[46px]" : "h-[calc(100%-1.5rem)] w-[360px]",
      )}
    >
      <div
        className={cn(
          "flex w-[46px] shrink-0 flex-col items-center justify-center py-[5px]",
          railView ? "border-l border-neutral-100 dark:border-neutral-800" : "",
        )}
      >
        <div className="relative flex flex-col items-center gap-3">
          {renderRailButton("layers", "图层", Layers)}
          {renderRailButton("assets", "资产库", FolderOpen)}
          {renderRailButton("watermark", "水印", Sparkles)}
          {renderRailButton("page", "页面", LayoutTemplate)}
          <span
            aria-hidden="true"
            className="pointer-events-none absolute left-1/2 top-[90px] h-px w-4 -translate-x-1/2 bg-neutral-200 dark:bg-neutral-700"
          />
        </div>
      </div>

      {railView ? (
        <div
          key={`${railView}:${elementsState.layerDetailId ?? ""}:${elementsState.layerDetailGroupId ?? ""}`}
          className="flex min-w-0 flex-1 animate-in flex-col overflow-hidden duration-200 fade-in-0"
        >
          {elementsState.layerDetailElement ? (
            <LayerDetailPanel
              element={elementsState.layerDetailElement}
              geometry={getElementGeometry(elementsState.layerDetailElement, renderer.getGeometryContext())}
              panelElements={elementsState.panelElements}
              canvasWidth={pageLayout.canvasWidth}
              canvasHeight={pageLayout.canvasHeight}
              localPreviews={editorImages.localPreviews}
              detailRows={detailRows}
              setDetailRows={setDetailRows}
              textStylePresets={elementsState.textStylePresets}
              onBack={() => elementsState.setLayerDetailId(null)}
              onCloseRail={elementsState.closeRailPanel}
              onUpdateElement={elementsState.updateElement}
              onMoveSelection={elementsState.moveSelection}
              onAlignLayerElement={elementsState.alignLayerElement}
              onResizeLayerElement={elementsState.resizeLayerElement}
              onApplyTextPreset={elementsState.applyTextPreset}
              onCancelRotationAnimation={elementsState.cancelRotationAnimation}
              onApplyAngleStep={elementsState.applyAngleStep}
              onStartAngleStepLoop={elementsState.startAngleStepLoop}
              onSettleRotation={elementsState.settleRotation}
            />
          ) : elementsState.layerDetailGroup ? (
            <GroupDetailPanel
              group={elementsState.layerDetailGroup}
              groupScaleValue={elementsState.groupScaleValue}
              onBack={() => elementsState.setLayerDetailGroupId(null)}
              onCloseRail={elementsState.closeRailPanel}
              onApplyGroupScale={elementsState.applyGroupScale}
              onApplyGroupOpacity={elementsState.applyGroupOpacity}
              onToggleGroupLock={elementsState.toggleGroupLock}
              onUngroupSelection={elementsState.ungroupSelection}
            />
          ) : (
            <>
              <div className="flex h-11 shrink-0 items-center gap-1.5 border-b border-neutral-100 pl-6 pr-4 dark:border-neutral-800">
                <span className="truncate text-sm font-semibold text-neutral-900 dark:text-neutral-100">
                  {railView === "watermark"
                    ? "水印"
                    : railView === "assets"
                      ? "资产库"
                      : railView === "layers"
                        ? "图层"
                        : "页面与底图"}
                </span>
                <IconTipButton
                  label="收起面板"
                  onClick={elementsState.closeRailPanel}
                  className="ml-auto flex size-8 shrink-0 items-center justify-center rounded-lg text-neutral-500 transition-colors hover:bg-neutral-100 hover:text-neutral-900 dark:text-neutral-400 dark:hover:bg-neutral-800 dark:hover:text-neutral-100"
                >
                  <PanelRightClose className="size-4" />
                </IconTipButton>
              </div>

              <div
                ref={railView === "layers" ? layerListScrollRef : undefined}
                className={cn(
                  "scrollbar-none min-h-0 flex-1 px-4 py-3",
                  railView === "assets" ? "overflow-hidden" : "overflow-y-auto",
                )}
              >
                {railView === "layers" ? (
                  <LayerPanel
                    elementsState={elementsState}
                    localPreviews={editorImages.localPreviews}
                    onSwitchPanelTab={switchPanelTab}
                    onRowContextMenu={onLayerRowContextMenu}
                  />
                ) : railView === "assets" ? (
                  <AssetLibraryPanel assetLib={assetLib} elements={draft.elements} />
                ) : railView === "page" ? (
                  <PageSettingsPanel
                    pageLayout={pageLayout}
                    draft={draft}
                    setDraft={setDraft}
                    currentQuality={currentQuality}
                    estimatedBytes={estimatedBytes}
                  />
                ) : (
                  <WatermarkPanel
                    elementsState={elementsState}
                    draft={draft}
                    setDraft={setDraft}
                    panelTab={panelTab}
                    activePageIndex={activePageIndex}
                    pagePaths={pagePaths}
                    selectedIds={selectedIds}
                    selectedIdsRef={selectedIdsRef}
                    imageStatus={editorImages.imageStatus}
                    onAddImageElement={onAddImageElement}
                    onAddImageSticker={onAddImageSticker}
                    onReplaceSelectedImage={onReplaceSelectedImage}
                  />
                )}
              </div>
            </>
          )}
        </div>
      ) : null}
    </div>
  )
}
