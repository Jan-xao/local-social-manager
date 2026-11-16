import type { Dispatch, MutableRefObject, SetStateAction } from "react"
import {
  ArrowUpRight,
  Check,
  ChevronUp,
  Circle,
  Copy,
  ImagePlus,
  Layers,
  Minus,
  MousePointer2,
  Pencil,
  Plus,
  Redo2,
  Scan,
  Square,
  Trash2,
  Type,
  Undo2,
  Ungroup,
} from "lucide-react"

import { cn } from "@/lib/utils"
import {
  CAPSULE_SPACING_CLASS,
  CUSTOM_COLOR_RING,
  PREVIEW_INSET_LEFT,
  PREVIEW_INSET_RIGHT_COLLAPSED,
  PREVIEW_INSET_RIGHT_EXPANDED,
  SHAPE_TOOL_OPTIONS,
  TOOL_COLOR_PRESETS,
  TOOL_WIDTH_PX_PER_PERCENT,
  ZOOM_MAX,
  ZOOM_MIN,
  ZOOM_STEP,
} from "./constants"
import { IconTipButton, StrokeWidthControl } from "./controls"
import type { EditorTool, PanelTab, RailView, SelectionFrame } from "./types"

/** 左侧悬浮多页缩略图目录 */
export function PageThumbnailRail({
  pagePaths,
  activePageIndex,
  canvasWidth,
  canvasHeight,
  onSelectPage,
  setThumbCanvas,
}: {
  pagePaths: string[]
  activePageIndex: number
  canvasWidth: number
  canvasHeight: number
  onSelectPage: (index: number) => void
  setThumbCanvas: (index: number, node: HTMLCanvasElement | null) => void
}) {
  return (
    <div className="scrollbar-none absolute left-3 top-3 bottom-3 z-10 flex w-[104px] flex-col gap-2 overflow-y-auto px-1.5 py-1.5">
      {pagePaths.map((_path, index) => (
        <button
          key={`thumb-${index}`}
          type="button"
          onClick={() => onSelectPage(index)}
          title={`跳转到第 ${index + 1} 页`}
          aria-label={`跳转到第 ${index + 1} 页`}
          className={cn(
            "group relative shrink-0 rounded-lg bg-white p-1.5 text-left shadow-sm ring-1 transition-all",
            index === activePageIndex ? "ring-2 ring-primary" : "ring-black/5 hover:shadow hover:ring-primary/40",
          )}
        >
          <div className="relative overflow-hidden rounded-md" style={{ aspectRatio: `${canvasWidth} / ${canvasHeight}` }}>
            <canvas ref={(node) => setThumbCanvas(index, node)} className="block size-full" />
            <span
              className={cn(
                "pointer-events-none absolute left-1 top-1 rounded px-1 text-[10px] leading-4 tabular-nums",
                index === activePageIndex ? "bg-primary text-primary-foreground" : "bg-neutral-900/55 text-white",
              )}
            >
              {index + 1}
            </span>
          </div>
        </button>
      ))}
    </div>
  )
}

/** 右上角撤销/重做条 */
export function HistoryOverlayBar({
  railView,
  canUndo,
  canRedo,
  onUndo,
  onRedo,
}: {
  railView: RailView
  canUndo: boolean
  canRedo: boolean
  onUndo: () => void
  onRedo: () => void
}) {
  return (
    <div
      className={cn(
        "pointer-events-none absolute top-3 z-30 flex justify-end transition-[right] duration-[250ms] ease-[cubic-bezier(0.22,1,0.36,1)]",
        railView === null ? "right-3" : "",
      )}
      style={railView === null ? undefined : { right: PREVIEW_INSET_RIGHT_EXPANDED }}
    >
      <div className="pointer-events-auto flex items-center gap-1">
        <IconTipButton
          label="撤销（⌘Z）"
          onClick={onUndo}
          disabled={!canUndo}
          className="flex size-8 items-center justify-center rounded-md border border-black/10 bg-white/90 text-foreground backdrop-blur transition-colors hover:bg-muted disabled:cursor-not-allowed disabled:opacity-40"
        >
          <Undo2 className="size-3.5" />
        </IconTipButton>
        <IconTipButton
          label="重做（⌘⇧Z）"
          onClick={onRedo}
          disabled={!canRedo}
          className="flex size-8 items-center justify-center rounded-md border border-black/10 bg-white/90 text-foreground backdrop-blur transition-colors hover:bg-muted disabled:cursor-not-allowed disabled:opacity-40"
        >
          <Redo2 className="size-3.5" />
        </IconTipButton>
      </div>
    </div>
  )
}

/** 绘制调色条（铅笔与形状共用） */
export function DrawingPaletteBar({
  activeTool,
  panelTab,
  enabled,
  toolColor,
  setToolColor,
  toolWidth,
  setToolWidth,
}: {
  activeTool: EditorTool
  panelTab: PanelTab
  enabled: boolean
  toolColor: string
  setToolColor: (color: string) => void
  toolWidth: number
  setToolWidth: (width: number) => void
}) {
  if (activeTool === "select" || activeTool === "text" || panelTab === "page" || !enabled) return null

  return (
    <div
      className={cn(
        "absolute bottom-16 left-1/2 z-20 flex -translate-x-1/2 items-center rounded-full border border-black/10 bg-white/95 backdrop-blur",
        CAPSULE_SPACING_CLASS,
      )}
    >
      {TOOL_COLOR_PRESETS.map((color) => {
        const selected = toolColor.toLowerCase() === color
        return (
          <button
            key={color}
            type="button"
            aria-label={`描边颜色 ${color}`}
            aria-pressed={selected}
            title={color}
            onClick={() => setToolColor(color)}
            className="flex size-8 items-center justify-center rounded-full transition-colors hover:bg-neutral-100"
          >
            <span
              className={cn("size-5 rounded-full border border-black/5", selected && "ring-2 ring-offset-2")}
              style={{ backgroundColor: color, color }}
            />
          </button>
        )
      })}
      <label
        className="relative flex size-8 cursor-pointer items-center justify-center rounded-full transition-colors hover:bg-neutral-100"
        title="自定义颜色"
      >
        <span
          className={cn(
            "size-5 rounded-full border border-black/5",
            !TOOL_COLOR_PRESETS.some((preset) => preset === toolColor.toLowerCase()) &&
              "ring-2 ring-neutral-400 ring-offset-2",
          )}
          style={{ background: CUSTOM_COLOR_RING }}
        />
        <input
          type="color"
          value={toolColor}
          aria-label="自定义描边颜色"
          onChange={(event) => setToolColor(event.target.value)}
          className="absolute inset-0 size-full cursor-pointer rounded-full opacity-0"
        />
      </label>
      <span aria-hidden="true" className="h-5 w-px bg-border" />
      <StrokeWidthControl
        value={Math.round(toolWidth * TOOL_WIDTH_PX_PER_PERCENT)}
        onChange={(px) => setToolWidth(px / TOOL_WIDTH_PX_PER_PERCENT)}
      />
    </div>
  )
}

/** 底部居中快捷工具栏 */
export function BottomQuickToolbar({
  railView,
  activeTool,
  panelTab,
  enabled,
  isShapeToolActive,
  shapeMenuOpen,
  setShapeMenuOpen,
  selectionIsPageElements,
  canGroup,
  canUngroup,
  selectedIds,
  onActivateTool,
  onClearSelection,
  onAddImageFromToolbar,
  onDuplicateSelected,
  onGroupSelection,
  onUngroupSelection,
  onRemoveElements,
}: {
  railView: RailView
  activeTool: EditorTool
  panelTab: PanelTab
  enabled: boolean
  isShapeToolActive: boolean
  shapeMenuOpen: boolean
  setShapeMenuOpen: Dispatch<SetStateAction<boolean>>
  selectionIsPageElements: boolean
  canGroup: boolean
  canUngroup: boolean
  selectedIds: string[]
  onActivateTool: (tool: EditorTool) => void
  onClearSelection: () => void
  onAddImageFromToolbar: () => void
  onDuplicateSelected: () => void
  onGroupSelection: () => void
  onUngroupSelection: () => void
  onRemoveElements: (ids: string[]) => void
}) {
  return (
    <div
      className="pointer-events-none absolute bottom-3 z-20 flex justify-center transition-[right] duration-[250ms] ease-[cubic-bezier(0.22,1,0.36,1)]"
      style={{
        left: PREVIEW_INSET_LEFT,
        right: railView === null ? PREVIEW_INSET_RIGHT_COLLAPSED : PREVIEW_INSET_RIGHT_EXPANDED,
      }}
    >
      <div
        className={cn(
          "pointer-events-auto flex items-center rounded-full border border-black/10 bg-white/95 backdrop-blur",
          CAPSULE_SPACING_CLASS,
        )}
      >
        <IconTipButton
          label="选择/移动（点击取消选中）"
          ariaPressed={activeTool === "select"}
          onClick={() => {
            onActivateTool("select")
            onClearSelection()
          }}
          className={cn(
            "flex size-6 items-center justify-center rounded-full transition-colors",
            activeTool === "select"
              ? "bg-neutral-900 text-white hover:bg-neutral-800"
              : "text-muted-foreground hover:bg-muted hover:text-foreground",
          )}
        >
          <MousePointer2 className="size-3.5" />
        </IconTipButton>
        <span aria-hidden="true" className="h-4 w-px bg-border" />
        <IconTipButton
          label="文字（点击页面任意位置输入，Esc 退出）"
          disabled={panelTab === "page" || !enabled}
          ariaPressed={activeTool === "text"}
          onClick={() => onActivateTool(activeTool === "text" ? "select" : "text")}
          className={cn(
            "flex size-7 items-center justify-center rounded-full transition-colors disabled:cursor-not-allowed disabled:text-muted-foreground/40 disabled:hover:bg-transparent",
            activeTool === "text"
              ? "bg-neutral-900 text-white hover:bg-neutral-800"
              : "text-muted-foreground hover:bg-muted hover:text-foreground",
          )}
        >
          <Type className="size-3.5" />
        </IconTipButton>
        <IconTipButton
          label="添加图片（可多选，单次最多 20 张）"
          disabled={panelTab === "page" || !enabled}
          onClick={onAddImageFromToolbar}
          className="flex size-7 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:cursor-not-allowed disabled:text-muted-foreground/40 disabled:hover:bg-transparent"
        >
          <ImagePlus className="size-3.5" />
        </IconTipButton>
        <IconTipButton
          label="画笔（当前页手绘，Esc 退出）"
          disabled={panelTab === "page" || !enabled}
          ariaPressed={activeTool === "pencil"}
          onClick={() => onActivateTool(activeTool === "pencil" ? "select" : "pencil")}
          className={cn(
            "flex size-7 items-center justify-center rounded-full transition-colors disabled:cursor-not-allowed disabled:text-muted-foreground/40 disabled:hover:bg-transparent",
            activeTool === "pencil"
              ? "bg-neutral-900 text-white hover:bg-neutral-800"
              : "text-muted-foreground hover:bg-muted hover:text-foreground",
          )}
        >
          <Pencil className="size-3.5" />
        </IconTipButton>
        <span className="relative" data-shape-trigger>
          <IconTipButton
            label="形状（矩形 / 直线 / 箭头 / 椭圆）"
            disabled={panelTab === "page" || !enabled}
            ariaPressed={isShapeToolActive}
            onClick={() => setShapeMenuOpen((value) => !value)}
            className={cn(
              "flex size-7 items-center justify-center rounded-full transition-colors disabled:cursor-not-allowed disabled:text-muted-foreground/40 disabled:hover:bg-transparent",
              isShapeToolActive
                ? "bg-neutral-900 text-white hover:bg-neutral-800"
                : "text-muted-foreground hover:bg-muted hover:text-foreground",
            )}
          >
            <Square className="size-3.5" />
          </IconTipButton>
          {shapeMenuOpen ? (
            <div
              data-shape-menu
              role="menu"
              aria-label="形状工具"
              className="absolute bottom-full left-1/2 z-30 mb-1.5 w-36 -translate-x-1/2 overflow-hidden rounded-lg border border-black/10 bg-white p-0.5 text-[11px] shadow-xl"
              onPointerDown={(event) => event.stopPropagation()}
            >
              {SHAPE_TOOL_OPTIONS.map((option) => {
                const Icon =
                  option.tool === "rect"
                    ? Square
                    : option.tool === "line"
                      ? Minus
                      : option.tool === "arrow"
                        ? ArrowUpRight
                        : Circle
                const active = activeTool === option.tool
                return (
                  <button
                    key={option.tool}
                    type="button"
                    role="menuitemradio"
                    aria-checked={active}
                    onClick={() => onActivateTool(option.tool)}
                    className="flex w-full items-center gap-1.5 rounded-md px-1.5 py-1 text-left transition-colors hover:bg-muted"
                  >
                    <Check className={cn("size-3 shrink-0 text-primary", active ? "opacity-100" : "opacity-0")} />
                    <Icon className="size-3 shrink-0 text-muted-foreground" />
                    <span className="flex-1">{option.label}</span>
                  </button>
                )
              })}
            </div>
          ) : null}
        </span>
        <span aria-hidden="true" className="h-4 w-px bg-border" />
        <IconTipButton
          label="复制选中（⌘D）"
          disabled={!selectionIsPageElements}
          onClick={onDuplicateSelected}
          className="flex size-7 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:cursor-not-allowed disabled:text-muted-foreground/40 disabled:hover:bg-transparent"
        >
          <Copy className="size-3.5" />
        </IconTipButton>
        <IconTipButton
          label="组合选中元素"
          disabled={!canGroup}
          onClick={onGroupSelection}
          className="flex size-7 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:cursor-not-allowed disabled:text-muted-foreground/40 disabled:hover:bg-transparent"
        >
          <Layers className="size-3.5" />
        </IconTipButton>
        <IconTipButton
          label="取消当前组合"
          disabled={!canUngroup}
          onClick={onUngroupSelection}
          className="flex size-7 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:cursor-not-allowed disabled:text-muted-foreground/40 disabled:hover:bg-transparent"
        >
          <Ungroup className="size-3.5" />
        </IconTipButton>
        <button
          type="button"
          aria-label="删除选中"
          disabled={!selectionIsPageElements}
          onClick={() => onRemoveElements(selectedIds)}
          className="flex size-7 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-destructive/10 hover:text-destructive disabled:cursor-not-allowed disabled:text-muted-foreground/40 disabled:hover:bg-transparent"
        >
          <Trash2 className="size-3.5" />
        </button>
      </div>
    </div>
  )
}

/** 右下角缩放与点阵网格控制条 */
export function ZoomControlsOverlay({
  railView,
  zoom,
  zoomRef,
  zoomMenuOpen,
  setZoomMenuOpen,
  zoomInput,
  setZoomInput,
  showGrid,
  setShowGrid,
  getSelectionFrame,
  onFitToStage,
  onZoomToSelection,
  onZoomTo,
  onResetZoom,
  onCommitZoomInput,
  onStepZoomInput,
}: {
  railView: RailView
  zoom: number
  zoomRef: MutableRefObject<number>
  zoomMenuOpen: boolean
  setZoomMenuOpen: Dispatch<SetStateAction<boolean>>
  zoomInput: string | null
  setZoomInput: Dispatch<SetStateAction<string | null>>
  showGrid: boolean
  setShowGrid: Dispatch<SetStateAction<boolean>>
  getSelectionFrame: () => SelectionFrame
  onFitToStage: () => void
  onZoomToSelection: () => void
  onZoomTo: (nextZoom: number, animate?: boolean) => void
  onResetZoom: () => void
  onCommitZoomInput: () => void
  onStepZoomInput: (deltaPercent: number) => void
}) {
  return (
    <div
      className={cn(
        "pointer-events-none absolute bottom-3 z-30 flex justify-end transition-[right] duration-[250ms] ease-[cubic-bezier(0.22,1,0.36,1)]",
        railView === null ? "right-3" : "",
      )}
      style={railView === null ? undefined : { right: PREVIEW_INSET_RIGHT_EXPANDED }}
    >
      <div className="pointer-events-auto flex items-center gap-1">
        <IconTipButton
          label="适应画布（完整显示页面）"
          onClick={onFitToStage}
          className="flex size-8 items-center justify-center rounded-full border border-black/10 bg-white/95 text-muted-foreground backdrop-blur transition-colors hover:bg-white hover:text-foreground"
        >
          <Scan className="size-3.5" />
        </IconTipButton>
        <div className="relative">
          {zoomMenuOpen ? (
            <div
              data-zoom-menu
              role="menu"
              aria-label="缩放"
              className="absolute bottom-full right-0 mb-2 w-56 overflow-hidden rounded-xl border border-black/10 bg-white p-1 text-xs shadow-xl"
            >
              <button
                type="button"
                aria-pressed={showGrid}
                onClick={() => setShowGrid((value) => !value)}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-muted"
              >
                <Check className={cn("size-3.5 text-primary", showGrid ? "opacity-100" : "opacity-0")} />
                点阵网格
              </button>
              <div className="my-1 h-px bg-border" />
              <button
                type="button"
                disabled={!getSelectionFrame()}
                onClick={() => {
                  onZoomToSelection()
                  setZoomMenuOpen(false)
                }}
                className="flex w-full items-center rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-muted disabled:cursor-not-allowed disabled:opacity-40"
              >
                缩放至选中区域
              </button>
              <button
                type="button"
                onClick={() => {
                  onZoomTo(0.5, true)
                  setZoomMenuOpen(false)
                }}
                className="flex w-full items-center rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-muted"
              >
                缩放至 50%
              </button>
              <button
                type="button"
                onClick={() => {
                  onResetZoom()
                  setZoomMenuOpen(false)
                }}
                className="flex w-full items-center rounded-lg px-2.5 py-2 text-left transition-colors hover:bg-muted"
              >
                缩放至 100%
              </button>
              <div className="my-1 h-px bg-border" />
              <div className="flex items-center gap-1 px-1 pb-0.5 pt-1">
                <IconTipButton
                  label="缩小"
                  disabled={zoom <= ZOOM_MIN + 0.001}
                  onClick={() => onZoomTo(zoom - ZOOM_STEP, true)}
                  className="flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-40"
                >
                  <Minus className="size-3.5" />
                </IconTipButton>
                <span className="relative min-w-0 flex-1">
                  <input
                    type="text"
                    inputMode="numeric"
                    aria-label="缩放比例（40–200）"
                    title="点击输入整数百分比（40–200），支持上下方向键调整"
                    value={zoomInput ?? String(Math.round(zoom * 100))}
                    onFocus={(event) => {
                      setZoomInput(String(Math.round(zoomRef.current * 100)))
                      event.currentTarget.select()
                    }}
                    onChange={(event) => {
                      const digits = event.target.value.replace(/\D/g, "").slice(0, 3)
                      setZoomInput(digits)
                    }}
                    onBlur={onCommitZoomInput}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") {
                        event.preventDefault()
                        event.currentTarget.blur()
                      } else if (event.key === "Escape") {
                        setZoomInput(null)
                        event.currentTarget.blur()
                      } else if (event.key === "ArrowUp") {
                        event.preventDefault()
                        onStepZoomInput(ZOOM_STEP * 100)
                      } else if (event.key === "ArrowDown") {
                        event.preventDefault()
                        onStepZoomInput(-ZOOM_STEP * 100)
                      }
                    }}
                    className="h-7 w-full rounded-md border border-input bg-transparent text-center text-xs tabular-nums outline-none transition-colors focus:border-primary"
                  />
                  {zoomInput === null ? (
                    <span className="pointer-events-none absolute right-1.5 top-1/2 -translate-y-1/2 text-[10px] text-muted-foreground">
                      %
                    </span>
                  ) : null}
                </span>
                <IconTipButton
                  label="放大"
                  disabled={zoom >= ZOOM_MAX - 0.001}
                  onClick={() => onZoomTo(zoom + ZOOM_STEP, true)}
                  className="flex size-7 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-40"
                >
                  <Plus className="size-3.5" />
                </IconTipButton>
              </div>
            </div>
          ) : null}
          <button
            data-zoom-trigger
            type="button"
            aria-haspopup="menu"
            aria-expanded={zoomMenuOpen}
            title="缩放"
            onClick={() => setZoomMenuOpen((value) => !value)}
            className="flex h-8 items-center gap-1 rounded-full border border-black/10 bg-white/95 px-3 text-xs font-medium backdrop-blur transition-colors hover:bg-white"
          >
            {Math.round(zoom * 100)}%
            <ChevronUp className={cn("size-3.5 text-muted-foreground transition-transform", zoomMenuOpen ? "rotate-180" : "")} />
          </button>
        </div>
      </div>
    </div>
  )
}
