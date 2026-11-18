import { LayerNameInput } from "./layer-name-input"
import type { useWatermarkElements } from "./hooks/use-watermark-elements"
import type {
  Dispatch,
  MutableRefObject,
  SetStateAction,
} from "react"
import {
  AlignCenterHorizontal,
  AlignCenterVertical,
  ArrowDown,
  ArrowUp,
  BringToFront,
  ChevronDown,
  ChevronRight,
  Copy,
  FileImage,
  GripVertical,
  ImagePlus,
  Italic,
  Layers,
  Lock,
  Pencil,
  Plus,
  RotateCcw,
  SendToBack,
  Square,
  Strikethrough,
  Trash2,
  Type,
  Underline,
  Unlock,
} from "lucide-react"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { cn } from "@/lib/utils"
import type { PdfWatermarkElement, PdfWatermarkSettings } from "@/types/desktop"
import {
  BUILTIN_TEXT_PRESETS,
  FONT_FAMILY,
  FONT_FAMILY_OPTIONS,
  FONT_WEIGHT_OPTIONS,
  STROKE_COLOR,
  STROKE_WIDTH_PERCENT,
  TEXT_COLOR,
  TOOL_WIDTH_PX_PER_PERCENT,
} from "./constants"
import { IconTipButton, RotationControl, StrokeWidthControl, Toggle } from "./controls"
import { clampNumber, wrapRotation } from "./math"
import type { PanelTab } from "./types"
import { layerDisplayName } from "./utils"

interface WatermarkPanelProps {
  elementsState: ReturnType<typeof useWatermarkElements>
  draft: PdfWatermarkSettings
  setDraft: Dispatch<SetStateAction<PdfWatermarkSettings>>
  panelTab: PanelTab
  activePageIndex: number
  pagePaths: string[]
  selectedIds: string[]
  selectedIdsRef: MutableRefObject<string[]>
  imageStatus: Record<string, "loading" | "ok" | "error">
  onAddImageElement: () => void
  onAddImageSticker: () => void
  onReplaceSelectedImage: () => void
}

/**
 * 右侧「水印 / 页面元素」综合配置面板：
 * 叠加层总开关、添加入口、层级工具条、图层列表、多选/组合批量编辑与单元素完整属性面板。
 */
export function WatermarkPanel({
  elementsState,
  draft,
  setDraft,
  panelTab,
  activePageIndex,
  pagePaths,
  selectedIds,
  selectedIdsRef,
  imageStatus,
  onAddImageElement,
  onAddImageSticker,
  onReplaceSelectedImage,
}: WatermarkPanelProps) {
  const {
    selectedElements,
    selectedElement,
    panelElements,
    layerRows,
    collapsedGroupIds,
    renamingElementId,
    dragRowKey,
    dropIndicator,
    setDropIndicator,
    textStylePresets,
    presetName,
    setPresetName,
    canGroup,
    canUngroup,
    selectionInSingleGroup,
    selectionLowestIndex,
    selectionHighestIndex,
    panelBottomId,
    panelTopId,
    addTextElement: onAddTextElement,
    addTextSticker: onAddTextSticker,
    moveSelection: onMoveSelection,
    selectLayer: onSelectLayer,
    toggleGroupCollapsed: onToggleGroupCollapsed,
    duplicateElements: onDuplicateElements,
    duplicateSelected: onDuplicateSelected,
    removeElements: onRemoveElements,
    handleRowDragStart: onRowDragStart,
    handleRowDragOver: onRowDragOver,
    handleRowDrop: onRowDrop,
    resetRowDrag: onResetRowDrag,
    beginRename: onBeginRename,
    groupSelection: onGroupSelection,
    ungroupSelection: onUngroupSelection,
    updateSelection: onUpdateSelection,
    updateElement: onUpdateElement,
    applyTextPreset: onApplyTextPreset,
    saveTextStylePreset: onSaveTextStylePreset,
    removeTextStylePreset: onRemoveTextStylePreset,
    centerElement: onCenterElement,
    resetStyle: onResetStyle,
    rotateTo: onRotateTo,
    rotateByQuarter: onRotateByQuarter,
    cancelRotationAnimation: onCancelRotationAnimation,
    applyAngleStep: onApplyAngleStep,
    startAngleStepLoop: onStartAngleStepLoop,
  } = elementsState
  const firstSelectedElement = selectedElements[0]
  const mixedSize = selectedElements.some((element) => element.sizePercent !== firstSelectedElement?.sizePercent)
  const mixedOpacity = selectedElements.some((element) => element.opacity !== firstSelectedElement?.opacity)
  const mixedRotation = selectedElements.some((element) => element.rotation !== firstSelectedElement?.rotation)
  const mixedLockAspect = selectedElements.some((element) => element.lockAspect !== firstSelectedElement?.lockAspect)

  function pageLabelForElement(element: PdfWatermarkElement) {
    const indexes = (element.pagePaths ?? [])
      .map((path) => pagePaths.indexOf(path))
      .filter((index) => index >= 0)
    if (indexes.length === 0) return "目标缺失"
    if (indexes.length === 1) return `第 ${indexes[0] + 1} 页`
    return `${indexes.length} 页`
  }

  function renderLayerTypeIcon(element: PdfWatermarkElement) {
    if (element.type === "text") return <Type className="size-3.5 shrink-0 text-muted-foreground" />
    if (element.type === "image") return <FileImage className="size-3.5 shrink-0 text-muted-foreground" />
    if (element.type === "draw") return <Pencil className="size-3.5 shrink-0 text-muted-foreground" />
    return <Square className="size-3.5 shrink-0 text-muted-foreground" />
  }

  function renderLayerElementContent(element: PdfWatermarkElement) {
    const isSticker = element.scope === "pages"
    const stickerLabel = isSticker ? pageLabelForElement(element) : ""
    // 水印面板中的文字项优先展示实际文字内容，确保与下方“文字内容”及画布保持一致
    const displayLabel =
      element.type === "text" ? element.text.trim() || element.name?.trim() || "（空文字）" : layerDisplayName(element)
    return (
      <>
        {renderLayerTypeIcon(element)}
        <span className="truncate text-xs">{displayLabel}</span>
        {isSticker ? (
          <span
            className={cn(
              "shrink-0 rounded px-1 text-[10px] leading-4",
              stickerLabel === "目标缺失" ? "bg-destructive/10 text-destructive" : "bg-primary/10 text-primary",
            )}
          >
            {stickerLabel}
          </span>
        ) : null}
        {element.type === "image" && !element.imagePath ? (
          <span className="shrink-0 text-[10px] text-destructive">未选择</span>
        ) : null}
        {element.type === "image" && element.imagePath && imageStatus[element.imagePath] === "error" ? (
          <span className="shrink-0 text-[10px] text-destructive">加载失败</span>
        ) : null}
      </>
    )
  }

  return (
    <div className="space-y-4">
      <section className="space-y-2">
        {/* 叠加层总开关 */}
        <div className="flex items-center justify-between rounded-lg bg-muted/50 px-3 py-2">
          <div>
            <p className="text-sm font-medium">启用叠加层</p>
            <p className="text-[11px] text-muted-foreground">关闭后导出的 PDF 不包含任何叠加内容。</p>
          </div>
          <Toggle
            checked={draft.enabled}
            onChange={(checked) => setDraft((current) => ({ ...current, enabled: checked }))}
            label="启用叠加层"
          />
        </div>

        {/* 添加入口 */}
        {panelTab === "watermark" ? (
          <div className="flex items-center justify-between gap-2 rounded-lg bg-muted/50 px-3 py-2">
            <div className="min-w-0">
              <p className="text-sm font-medium">新增水印</p>
              <p className="text-[11px] text-muted-foreground">全局配置，作用于全部页面，不属于页面元素</p>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <Button type="button" variant="outline" size="sm" onClick={onAddTextElement} className="h-7 px-2 text-xs">
                <Plus />
                文字
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={onAddImageElement}
                className="h-7 px-2 text-xs"
                title="支持多选，单次最多 20 张"
              >
                <ImagePlus />
                图片
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex items-center justify-between gap-2 rounded-lg bg-muted/50 px-3 py-2">
            <div className="min-w-0">
              <p className="text-sm font-medium">新增页面元素</p>
              <p className="text-[11px] text-muted-foreground">只作用于第 {activePageIndex + 1} 页</p>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <Button type="button" variant="outline" size="sm" onClick={onAddTextSticker} className="h-7 px-2 text-xs">
                <Plus />
                文字
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={onAddImageSticker}
                className="h-7 px-2 text-xs"
                title="支持多选，单次最多 20 张"
              >
                <ImagePlus />
                图片
              </Button>
            </div>
          </div>
        )}

        {/* 层级工具条 */}
        <div className="flex items-center justify-between gap-2">
          <span className="min-w-0 text-[11px] leading-tight text-muted-foreground">
            层级（底层 → 顶层）
            <br />
            拖动行排序，或 ⌘] / ⌘[
          </span>
          <div className="flex shrink-0 items-center overflow-hidden rounded-md border border-input bg-background">
            {(
              [
                {
                  mode: "bottom",
                  label: "置于底层（⌘⇧[）",
                  icon: SendToBack,
                  disabled: selectedIds.length === 0 || selectionLowestIndex <= 0,
                },
                {
                  mode: "down",
                  label: "下移一层（⌘[）",
                  icon: ArrowDown,
                  disabled: selectedIds.length === 0 || selectionLowestIndex <= 0,
                },
                {
                  mode: "up",
                  label: "上移一层（⌘]）",
                  icon: ArrowUp,
                  disabled: selectedIds.length === 0 || selectionHighestIndex >= panelElements.length - 1,
                },
                {
                  mode: "top",
                  label: "置于顶层（⌘⇧]）",
                  icon: BringToFront,
                  disabled: selectedIds.length === 0 || selectionHighestIndex >= panelElements.length - 1,
                },
              ] as const
            ).map((item, index) => {
              const Icon = item.icon
              return (
                <IconTipButton
                  key={item.mode}
                  label={item.label}
                  disabled={item.disabled}
                  onClick={() => onMoveSelection(item.mode, selectedIds)}
                  className={cn(
                    "flex size-7 items-center justify-center text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-40",
                    index > 0 && "border-l border-input",
                  )}
                >
                  <Icon className="size-3.5" />
                </IconTipButton>
              )
            })}
          </div>
        </div>

        <div className="space-y-1">
          {layerRows.length === 0 ? (
            <p className="rounded-md border border-dashed p-2 text-xs text-muted-foreground">
              {panelTab === "watermark"
                ? "还没有水印，添加后每一页都会出现。"
                : "还没有页面元素。切换左侧图片后再添加，即可给不同图片分别设置。"}
            </p>
          ) : null}
          {layerRows.map((row) => {
            const rowElements = row.kind === "group" ? row.elements : [row.element]
            const rowIds = rowElements.map((element) => element.id)
            const rowSelected = rowIds.every((id) => elementsState.selectedSet.has(id))
            const groupCollapsed = row.kind === "group" && collapsedGroupIds.has(row.groupId)
            const rowNode = (
              <div
                key={row.key}
                onDragOver={(event) => onRowDragOver(event, row.key)}
                onDrop={(event) => onRowDrop(event, row.key)}
                onDragLeave={(event) => {
                  if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
                    setDropIndicator((previous) => (previous?.key === row.key ? null : previous))
                  }
                }}
                className={cn(
                  "group relative flex items-center gap-2 rounded-md border px-2 py-1.5 transition-colors",
                  rowSelected ? "border-primary bg-primary/10" : "border-input hover:bg-muted",
                  dragRowKey === row.key ? "opacity-40" : "",
                )}
              >
                {dropIndicator?.key === row.key && dragRowKey !== row.key ? (
                  <span
                    className={cn(
                      "pointer-events-none absolute inset-x-1 z-10 h-0.5 rounded-full bg-primary",
                      dropIndicator.position === "before" ? "-top-px" : "-bottom-px",
                    )}
                  />
                ) : null}
                <span
                  draggable={layerRows.length > 1}
                  onDragStart={(event) => onRowDragStart(event, row.key)}
                  onDragEnd={onResetRowDrag}
                  title={layerRows.length > 1 ? "拖动调整层级" : undefined}
                  aria-label="拖动调整层级"
                  className={cn(
                    "shrink-0 select-none text-muted-foreground/50 transition-colors",
                    layerRows.length > 1 ? "cursor-grab hover:text-foreground active:cursor-grabbing" : "opacity-30",
                  )}
                >
                  <GripVertical className="size-3.5" />
                </span>
                {row.kind === "group" ? (
                  <button
                    type="button"
                    onClick={() => onToggleGroupCollapsed(row.groupId)}
                    aria-expanded={!groupCollapsed}
                    aria-label={groupCollapsed ? "展开组合" : "折叠组合"}
                    className="flex size-4 shrink-0 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                  >
                    {groupCollapsed ? <ChevronRight className="size-3.5" /> : <ChevronDown className="size-3.5" />}
                  </button>
                ) : (
                  <span aria-hidden="true" className="size-4 shrink-0" />
                )}
                {row.kind !== "group" && renamingElementId === row.element.id ? (
                  <div className="flex min-w-0 flex-1 items-center gap-2">
                    {renderLayerTypeIcon(row.element)}
                    <LayerNameInput element={row.element} editor={elementsState} />
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={(event) => onSelectLayer(rowIds, event.metaKey || event.ctrlKey || event.shiftKey)}
                    onDoubleClick={(event) => {
                      if (row.kind === "group") return
                      event.stopPropagation()
                      onBeginRename(row.element, row.element.type === "text")
                    }}
                    title={row.kind === "group" ? undefined : row.element.type === "text" ? "双击修改文字内容" : "双击重命名"}
                    className="flex min-w-0 flex-1 items-center gap-2 text-left"
                  >
                    {row.kind === "group" ? (
                      <>
                        <Layers className="size-3.5 shrink-0 text-primary" />
                        <span className="truncate text-xs">{`Group (${row.elements.length})`}</span>
                      </>
                    ) : (
                      renderLayerElementContent(row.element)
                    )}
                  </button>
                )}
                <IconTipButton
                  label={row.kind === "group" ? "复制组合（⌘D）" : "复制元素（⌘D）"}
                  onClick={() => onDuplicateElements(rowIds)}
                  className="text-muted-foreground opacity-0 transition-opacity hover:text-foreground group-hover:opacity-100"
                >
                  <Copy className="size-3.5" />
                </IconTipButton>
                <IconTipButton
                  label={row.kind === "group" ? "删除组合" : "删除元素"}
                  onClick={() => onRemoveElements(rowIds)}
                  className="text-muted-foreground opacity-0 transition-opacity hover:text-destructive group-hover:opacity-100"
                >
                  <Trash2 className="size-3.5" />
                </IconTipButton>
              </div>
            )
            if (row.kind !== "group") return <div key={row.key}>{rowNode}</div>
            return (
              <div key={row.key} className="space-y-1">
                {rowNode}
                {groupCollapsed
                  ? null
                  : row.elements.map((element) =>
                      renamingElementId === element.id ? (
                        <div
                          key={`member:${element.id}`}
                          className="flex min-w-0 items-center gap-2 rounded-md py-1 pl-[70px] pr-2"
                        >
                          {renderLayerTypeIcon(element)}
                          <LayerNameInput element={element} editor={elementsState} />
                        </div>
                      ) : (
                        <button
                          key={`member:${element.id}`}
                          type="button"
                          onClick={(event) => onSelectLayer(rowIds, event.metaKey || event.ctrlKey || event.shiftKey)}
                          onDoubleClick={(event) => {
                            event.stopPropagation()
                            onBeginRename(element)
                          }}
                          title="双击重命名"
                          className={cn(
                            "flex w-full min-w-0 items-center gap-2 rounded-md py-1 pl-[70px] pr-2 text-left text-muted-foreground transition-colors hover:bg-muted hover:text-foreground",
                            rowSelected ? "text-foreground" : "",
                          )}
                        >
                          {renderLayerElementContent(element)}
                        </button>
                      ),
                    )}
              </div>
            )
          })}
        </div>
      </section>

      {selectedIds.length >= 2 ? (
        <>
          <section className="space-y-2 rounded-lg bg-primary/5 px-3 py-2 ring-1 ring-primary/20">
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                <Layers className="size-3.5 shrink-0 text-primary" />
                <span className="truncate text-sm font-medium">
                  {selectionInSingleGroup
                    ? `已组合（${selectedElements.length} 个元素）`
                    : `已选 ${selectedElements.length} 个元素`}
                </span>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-7 px-2 text-xs"
                  disabled={!canGroup}
                  onClick={() => onGroupSelection()}
                  title={canGroup ? "把选中元素组合为一个图层" : "需要至少两个非平铺元素，且不能已经同组"}
                >
                  组合
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-7 px-2 text-xs"
                  disabled={!canUngroup}
                  onClick={() => onUngroupSelection()}
                  title={canUngroup ? "取消当前选中的组合" : "当前选中内容不包含组合"}
                >
                  取消组合
                </Button>
              </div>
            </div>
            <p className="text-[11px] leading-relaxed text-muted-foreground">
              组合后整组作为一个图层：拖动任意成员整体移动，拖外接框四角等比缩放，拖四角外圈整体旋转。
            </p>
          </section>

          <section className="space-y-2">
            <Label>批量样式</Label>
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <Label className="text-xs">基准尺寸</Label>
                  <span className="text-xs tabular-nums text-muted-foreground">
                    {mixedSize ? "多个值" : `${firstSelectedElement?.sizePercent ?? 0}%`}
                  </span>
                </div>
                <input
                  type="range"
                  min={2}
                  max={100}
                  step={1}
                  value={firstSelectedElement?.sizePercent ?? 14}
                  onChange={(event) => onUpdateSelection({ sizePercent: Number(event.target.value) })}
                  className="w-full accent-primary"
                  aria-label="批量基准尺寸"
                />
              </div>
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <Label className="text-xs">透明度</Label>
                  <span className="text-xs tabular-nums text-muted-foreground">
                    {mixedOpacity ? "多个值" : `${firstSelectedElement?.opacity ?? 100}%`}
                  </span>
                </div>
                <input
                  type="range"
                  min={5}
                  max={100}
                  step={5}
                  value={firstSelectedElement?.opacity ?? 100}
                  onChange={(event) => onUpdateSelection({ opacity: Number(event.target.value) })}
                  className="w-full accent-primary"
                  aria-label="批量透明度"
                />
              </div>
            </div>
            <div className="flex items-center justify-between gap-3 rounded-md bg-muted/50 px-3 py-2">
              <div className="flex items-center gap-2">
                {!mixedLockAspect && firstSelectedElement?.lockAspect ? (
                  <Lock className="size-3.5 text-muted-foreground" />
                ) : (
                  <Unlock className="size-3.5 text-muted-foreground" />
                )}
                <div>
                  <p className="text-sm font-medium">锁定比例</p>
                  <p className="text-[11px] text-muted-foreground">
                    {mixedLockAspect ? "当前选择状态不一致，切换后统一生效。" : "开启后四角拖动等比缩放。"}
                  </p>
                </div>
              </div>
              <Toggle
                checked={selectedElements.every((element) => element.lockAspect)}
                onChange={(checked) => onUpdateSelection({ lockAspect: checked })}
                label="锁定比例"
              />
            </div>
          </section>

          <RotationControl
            rotation={mixedRotation ? 0 : firstSelectedElement?.rotation ?? 0}
            mixed={mixedRotation}
            onChange={(angle) => {
              onCancelRotationAnimation()
              onUpdateSelection({ rotation: angle })
            }}
            onStep={(direction) => onApplyAngleStep(selectedIdsRef.current, direction)}
            onStartStepLoop={(event, direction) => onStartAngleStepLoop(event, direction, selectedIdsRef.current)}
            onQuarter={(clockwise) => {
              onCancelRotationAnimation()
              const ids = new Set(selectedIdsRef.current)
              setDraft((current) => ({
                ...current,
                elements: current.elements.map((element) =>
                  ids.has(element.id)
                    ? { ...element, rotation: wrapRotation(element.rotation + (clockwise ? 90 : -90)) }
                    : element,
                ),
              }))
            }}
            onReset={() => {
              onCancelRotationAnimation()
              onUpdateSelection({ rotation: 0 })
            }}
          />

          <section className="space-y-2 rounded-lg bg-muted/50 px-3 py-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] text-muted-foreground">层级（整块移动，组内顺序不变）</span>
              <div className="flex items-center overflow-hidden rounded-md border border-input bg-background">
                {(
                  [
                    { mode: "bottom", label: "置于底层", icon: SendToBack, disabled: selectionLowestIndex <= 0 },
                    { mode: "down", label: "下移一层", icon: ArrowDown, disabled: selectionLowestIndex <= 0 },
                    {
                      mode: "up",
                      label: "上移一层",
                      icon: ArrowUp,
                      disabled: selectionHighestIndex >= panelElements.length - 1,
                    },
                    {
                      mode: "top",
                      label: "置于顶层",
                      icon: BringToFront,
                      disabled: selectionHighestIndex >= panelElements.length - 1,
                    },
                  ] as const
                ).map((item, index) => {
                  const Icon = item.icon
                  return (
                    <IconTipButton
                      key={item.mode}
                      label={item.label}
                      disabled={item.disabled}
                      onClick={() => onMoveSelection(item.mode, selectedIds)}
                      className={cn(
                        "flex size-7 items-center justify-center text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-40",
                        index > 0 && "border-l border-input",
                      )}
                    >
                      <Icon className="size-3.5" />
                    </IconTipButton>
                  )
                })}
              </div>
            </div>
            {selectedElements.some((element) => element.tile) ? (
              <p className="text-[11px] text-muted-foreground">所选中的平铺元素会忽略位置与层级，仅同步样式。</p>
            ) : null}
          </section>

          <section className="flex items-center gap-2">
            <Button type="button" variant="outline" size="sm" className="h-8 flex-1" onClick={onDuplicateSelected}>
              <Copy />
              复制所选
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-8 flex-1 border-destructive/60 text-destructive hover:bg-destructive/10 hover:text-destructive"
              onClick={() => onRemoveElements(selectedIds)}
            >
              <Trash2 />
              删除所选
            </Button>
          </section>
        </>
      ) : selectedElement ? (
        <>
          <section className="space-y-2">
            <Label>
              {selectedElement.type === "text"
                ? "文字内容"
                : selectedElement.type === "image"
                  ? "图片"
                  : "线条样式"}
            </Label>
            {selectedElement.type === "text" ? (
              <Input
                value={selectedElement.text}
                placeholder="例如：仅内部使用 / @你的昵称"
                onChange={(event) => onUpdateElement(selectedElement.id, { text: event.target.value })}
              />
            ) : selectedElement.type === "image" ? (
              <div className="flex items-center gap-2">
                <Button type="button" variant="outline" size="sm" onClick={onReplaceSelectedImage}>
                  <ImagePlus />
                  {selectedElement.imagePath ? "更换图片" : "选择图片"}
                </Button>
                <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
                  {selectedElement.imagePath ? selectedElement.imagePath.split(/[/\\]/).pop() : "尚未选择图片"}
                </span>
              </div>
            ) : (
              <div className="flex items-center gap-2">
                <input
                  type="color"
                  value={selectedElement.strokeColor || STROKE_COLOR}
                  onChange={(event) => onUpdateElement(selectedElement.id, { strokeColor: event.target.value })}
                  aria-label="描边颜色"
                  title="选择描边颜色"
                  className="h-8 w-9 shrink-0 cursor-pointer rounded border border-input bg-background p-0.5"
                />
                <div className="flex h-8 min-w-0 flex-1 items-center rounded-md border border-input bg-background px-2">
                  <StrokeWidthControl
                    value={Math.round(
                      (Number(selectedElement.strokeWidth) || STROKE_WIDTH_PERCENT) * TOOL_WIDTH_PX_PER_PERCENT,
                    )}
                    onChange={(px) =>
                      onUpdateElement(selectedElement.id, { strokeWidth: px / TOOL_WIDTH_PX_PER_PERCENT })
                    }
                  />
                </div>
              </div>
            )}
            {selectedElement.type === "text" && selectedElement.text.trim().length === 0 ? (
              <p className="text-xs text-destructive">请填写文字内容。</p>
            ) : null}
            {selectedElement.type === "image" && selectedElement.imagePath.length === 0 ? (
              <p className="text-xs text-destructive">请选择图片。</p>
            ) : null}
          </section>

          {selectedElement.type === "text" ? (
            <section className="space-y-3 rounded-lg bg-muted/50 px-3 py-2">
              <div className="flex items-center justify-between">
                <Label>文字样式</Label>
                <span className="text-[11px] text-muted-foreground">调整后画布实时预览</span>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1">
                  <Label className="text-[11px] text-muted-foreground">字体</Label>
                  <Select
                    value={selectedElement.fontFamily || FONT_FAMILY}
                    items={FONT_FAMILY_OPTIONS}
                    onValueChange={(value) => {
                      if (!value) return
                      onUpdateElement(selectedElement.id, { fontFamily: value })
                    }}
                  >
                    <SelectTrigger className="h-8 w-full text-xs" aria-label="字体">
                      <SelectValue style={{ fontFamily: selectedElement.fontFamily || FONT_FAMILY }} />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        {FONT_FAMILY_OPTIONS.map((option) => (
                          <SelectItem key={option.value} value={option.value} style={{ fontFamily: option.value }}>
                            {option.label}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1">
                  <Label className="text-[11px] text-muted-foreground">字重</Label>
                  <Select
                    value={String(Math.round(clampNumber(selectedElement.fontWeight, 100, 900, 600) / 100) * 100)}
                    items={FONT_WEIGHT_OPTIONS.map((option) => ({
                      value: String(option.value),
                      label: option.label,
                    }))}
                    onValueChange={(value) => {
                      if (!value) return
                      onUpdateElement(selectedElement.id, { fontWeight: Number(value) })
                    }}
                  >
                    <SelectTrigger className="h-8 w-full text-xs" aria-label="字重">
                      <SelectValue
                        style={{
                          fontWeight: Math.round(clampNumber(selectedElement.fontWeight, 100, 900, 600) / 100) * 100,
                        }}
                      />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        {FONT_WEIGHT_OPTIONS.map((option) => (
                          <SelectItem
                            key={option.value}
                            value={String(option.value)}
                            style={{ fontWeight: option.value }}
                          >
                            {option.label}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                </div>
              </div>

              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-1">
                  {(
                    [
                      { key: "italic", label: "斜体", icon: Italic, active: Boolean(selectedElement.italic) },
                      { key: "underline", label: "下划线", icon: Underline, active: Boolean(selectedElement.underline) },
                      { key: "strike", label: "删除线", icon: Strikethrough, active: Boolean(selectedElement.strike) },
                    ] as const
                  ).map((item) => {
                    const Icon = item.icon
                    return (
                      <IconTipButton
                        key={item.key}
                        label={item.label}
                        ariaPressed={item.active}
                        onClick={() => onUpdateElement(selectedElement.id, { [item.key]: !item.active })}
                        className={cn(
                          "flex size-7 items-center justify-center rounded-md border transition-colors",
                          item.active
                            ? "border-primary bg-primary text-primary-foreground"
                            : "border-input bg-background text-muted-foreground hover:text-foreground",
                        )}
                      >
                        <Icon className="size-3.5" />
                      </IconTipButton>
                    )
                  })}
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <input
                    type="color"
                    value={selectedElement.color || TEXT_COLOR}
                    onChange={(event) => onUpdateElement(selectedElement.id, { color: event.target.value })}
                    aria-label="字体颜色"
                    title="选择字体颜色"
                    className="h-7 w-9 cursor-pointer rounded border border-input bg-background p-0.5"
                  />
                  <span className="font-mono text-[11px] uppercase text-muted-foreground">
                    {selectedElement.color || TEXT_COLOR}
                  </span>
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <Label className="text-[11px] text-muted-foreground">样式预设</Label>
                  <span className="text-[10px] text-muted-foreground">点击应用</span>
                </div>
                <div className="flex flex-wrap gap-1">
                  {BUILTIN_TEXT_PRESETS.map((preset) => (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => onApplyTextPreset(preset.style)}
                      title="应用预设（只修改字体样式）"
                      className="rounded-md border border-input bg-background px-1.5 py-0.5 text-[11px] text-muted-foreground transition-colors hover:border-primary/50 hover:text-foreground"
                    >
                      {preset.name}
                    </button>
                  ))}
                  {textStylePresets.map((preset) => (
                    <span
                      key={preset.id}
                      className="inline-flex items-center overflow-hidden rounded-md border border-primary/40 bg-primary/5"
                    >
                      <button
                        type="button"
                        onClick={() => onApplyTextPreset(preset.style)}
                        title="应用自定义预设"
                        className="px-1.5 py-0.5 text-[11px] text-primary transition-colors hover:bg-primary/10"
                      >
                        {preset.name}
                      </button>
                      <button
                        type="button"
                        onClick={() => onRemoveTextStylePreset(preset.id)}
                        aria-label={`删除预设 ${preset.name}`}
                        title="删除预设"
                        className="px-1 py-0.5 text-[11px] text-muted-foreground transition-colors hover:text-destructive"
                      >
                        ×
                      </button>
                    </span>
                  ))}
                </div>
                <div className="flex items-center gap-1">
                  <Input
                    value={presetName}
                    onChange={(event) => setPresetName(event.target.value)}
                    placeholder="预设名称（可选）"
                    className="h-7 text-xs"
                    aria-label="预设名称"
                    onKeyDown={(event) => {
                      if (event.key === "Enter") onSaveTextStylePreset()
                    }}
                  />
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-7 shrink-0 px-2 text-xs"
                    onClick={onSaveTextStylePreset}
                    title="把当前字体样式保存为预设"
                  >
                    保存预设
                  </Button>
                </div>
              </div>
            </section>
          ) : null}

          <section className="space-y-2 rounded-lg bg-muted/50 px-3 py-2">
            <div className="flex items-center justify-between gap-2">
              <Label>位置与层级</Label>
              <div className="flex items-center gap-1">
                <IconTipButton
                  label="水平居中（X = 50%）"
                  disabled={selectedElement.tile}
                  onClick={() => onCenterElement("x")}
                  className="flex size-7 items-center justify-center rounded-md border border-input bg-background text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-40"
                >
                  <AlignCenterVertical className="size-3.5" />
                </IconTipButton>
                <IconTipButton
                  label="垂直居中（Y = 50%）"
                  disabled={selectedElement.tile}
                  onClick={() => onCenterElement("y")}
                  className="flex size-7 items-center justify-center rounded-md border border-input bg-background text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-40"
                >
                  <AlignCenterHorizontal className="size-3.5" />
                </IconTipButton>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div className="space-y-1">
                <Label className="text-[11px] text-muted-foreground">X（%）</Label>
                <Input
                  type="number"
                  step={0.1}
                  min={-100}
                  max={200}
                  disabled={selectedElement.tile}
                  value={Math.round(selectedElement.xPercent * 10) / 10}
                  aria-label="水平位置百分比"
                  className="h-8 text-xs"
                  onChange={(event) =>
                    onUpdateElement(selectedElement.id, {
                      xPercent: Math.round(clampNumber(event.target.value, -100, 200, selectedElement.xPercent) * 10) / 10,
                    })
                  }
                />
              </div>
              <div className="space-y-1">
                <Label className="text-[11px] text-muted-foreground">Y（%）</Label>
                <Input
                  type="number"
                  step={0.1}
                  min={-100}
                  max={200}
                  disabled={selectedElement.tile}
                  value={Math.round(selectedElement.yPercent * 10) / 10}
                  aria-label="垂直位置百分比"
                  className="h-8 text-xs"
                  onChange={(event) =>
                    onUpdateElement(selectedElement.id, {
                      yPercent: Math.round(clampNumber(event.target.value, -100, 200, selectedElement.yPercent) * 10) / 10,
                    })
                  }
                />
              </div>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] text-muted-foreground">层级（后添加的元素在上层）</span>
              <div className="flex items-center overflow-hidden rounded-md border border-input bg-background">
                {(
                  [
                    {
                      mode: "bottom",
                      label: "置于底层",
                      icon: SendToBack,
                      disabled: selectedElement.tile || panelBottomId === selectedElement.id,
                    },
                    {
                      mode: "down",
                      label: "下移一层",
                      icon: ArrowDown,
                      disabled: selectedElement.tile || panelBottomId === selectedElement.id,
                    },
                    {
                      mode: "up",
                      label: "上移一层",
                      icon: ArrowUp,
                      disabled: selectedElement.tile || panelTopId === selectedElement.id,
                    },
                    {
                      mode: "top",
                      label: "置于顶层",
                      icon: BringToFront,
                      disabled: selectedElement.tile || panelTopId === selectedElement.id,
                    },
                  ] as const
                ).map((item, index) => {
                  const Icon = item.icon
                  return (
                    <IconTipButton
                      key={item.mode}
                      label={item.label}
                      disabled={item.disabled}
                      onClick={() => onMoveSelection(item.mode, [selectedElement.id])}
                      className={cn(
                        "flex size-7 items-center justify-center text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:opacity-40",
                        index > 0 && "border-l border-input",
                      )}
                    >
                      <Icon className="size-3.5" />
                    </IconTipButton>
                  )
                })}
              </div>
            </div>
            {selectedElement.tile ? (
              <p className="text-[11px] text-muted-foreground">平铺元素忽略位置与层级设置。</p>
            ) : null}
          </section>

          <section className="space-y-2">
            <div className="flex items-center justify-between">
              <Label>样式</Label>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={onResetStyle}
                title="恢复默认样式（尺寸、透明度、比例；不改变旋转角度）"
                className="h-7 px-2 text-xs"
              >
                <RotateCcw />
                重置样式
              </Button>
            </div>
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <Label className="text-xs">{selectedElement.type === "text" ? "字号" : "基准尺寸"}</Label>
                  <span className="text-xs tabular-nums text-muted-foreground">{selectedElement.sizePercent}%</span>
                </div>
                <input
                  type="range"
                  min={2}
                  max={100}
                  step={1}
                  value={selectedElement.sizePercent}
                  onChange={(event) => onUpdateElement(selectedElement.id, { sizePercent: Number(event.target.value) })}
                  className="w-full accent-primary"
                />
              </div>
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <Label className="text-xs">透明度</Label>
                  <span className="text-xs tabular-nums text-muted-foreground">{selectedElement.opacity}%</span>
                </div>
                <input
                  type="range"
                  min={5}
                  max={100}
                  step={5}
                  value={selectedElement.opacity}
                  onChange={(event) => onUpdateElement(selectedElement.id, { opacity: Number(event.target.value) })}
                  className="w-full accent-primary"
                />
              </div>
            </div>
            <div className="flex items-center justify-between gap-3 rounded-md bg-muted/50 px-3 py-2">
              <div className="flex items-center gap-2">
                {selectedElement.lockAspect ? (
                  <Lock className="size-3.5 text-muted-foreground" />
                ) : (
                  <Unlock className="size-3.5 text-muted-foreground" />
                )}
                <div>
                  <p className="text-sm font-medium">锁定比例</p>
                  <p className="text-[11px] text-muted-foreground">开启后四角拖动等比缩放。</p>
                </div>
              </div>
              <Toggle
                checked={selectedElement.lockAspect}
                onChange={(checked) => onUpdateElement(selectedElement.id, { lockAspect: checked })}
                label="锁定比例"
              />
            </div>
          </section>

          <RotationControl
            rotation={selectedElement.rotation}
            onChange={(angle) => {
              onCancelRotationAnimation()
              onUpdateElement(selectedElement.id, { rotation: angle })
            }}
            onStep={(direction) => onApplyAngleStep([selectedElement.id], direction)}
            onStartStepLoop={(event, direction) => onStartAngleStepLoop(event, direction, [selectedElement.id])}
            onQuarter={(clockwise) => onRotateByQuarter(clockwise, selectedElement)}
            onReset={() => onRotateTo(0, selectedElement)}
          />

          <section className="space-y-2 rounded-lg bg-muted/50 px-3 py-2">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm font-medium">平铺元素</p>
                <p className="mt-0.5 text-xs text-muted-foreground">该元素忽略位置，整页重复排列。</p>
              </div>
              <Toggle
                checked={selectedElement.tile}
                onChange={(checked) => onUpdateElement(selectedElement.id, { tile: checked })}
                label="平铺元素"
              />
            </div>
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <Label className="text-xs">重复间距</Label>
                <span className="text-xs tabular-nums text-muted-foreground">{selectedElement.tileGap}%</span>
              </div>
              <input
                type="range"
                min={0}
                max={30}
                step={1}
                value={selectedElement.tileGap}
                disabled={!selectedElement.tile}
                onChange={(event) => onUpdateElement(selectedElement.id, { tileGap: Number(event.target.value) })}
                className="w-full accent-primary disabled:opacity-40"
              />
            </div>
          </section>
        </>
      ) : (
        <p className="rounded-md border border-dashed p-3 text-xs text-muted-foreground">
          在画布中点击一个元素，或在上面列表中选中，即可编辑它的参数。
        </p>
      )}
    </div>
  )
}
