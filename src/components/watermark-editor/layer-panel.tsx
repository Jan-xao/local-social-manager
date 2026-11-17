import { LayerNameInput } from "./layer-name-input"
import type { useWatermarkElements } from "./hooks/use-watermark-elements"
import type { MouseEvent as ReactMouseEvent } from "react"
import { ChevronDown, ChevronRight, Layers, Lock, SlidersHorizontal, Trash2, Unlock } from "lucide-react"

import { cn } from "@/lib/utils"
import { IconTipButton, LayerTypeIcon } from "./controls"
import type { PanelTab } from "./types"
import { layerDisplayName } from "./utils"

interface LayerPanelProps {
  elementsState: ReturnType<typeof useWatermarkElements>
  localPreviews: Record<string, string>
  onSwitchPanelTab: (next: PanelTab) => void
  onRowContextMenu: (event: ReactMouseEvent<HTMLElement>, ids: string[]) => void
}

/**
 * 右侧胶囊「图层」面板：顶层 → 底层；组合折叠/展开、组内缩进、内联重命名、锁定/设置/删除及拖拽排序。
 */
export function LayerPanel({
  elementsState,
  localPreviews,
  onSwitchPanelTab,
  onRowContextMenu,
}: LayerPanelProps) {
  const {
    railLayers,
    railLayerRows,
    selectedSet: selectedIds,
    collapsedGroupIds,
    renamingElementId,
    dragRowKey,
    dropIndicator,
    setDropIndicator,
    selectLayer: onSelectLayer,
    toggleGroupCollapsed: onToggleGroupCollapsed,
    openGroupDetail: onOpenGroupDetail,
    toggleGroupLock: onToggleGroupLock,
    removeElements: onRemoveElements,
    openLayerDetail: onOpenLayerDetail,
    toggleLayerLock: onToggleLayerLock,
    beginRename: onBeginRename,
    handleRowDragStart: onRailRowDragStart,
    handleRowDragOver: onRailRowDragOver,
    handleRailRowDrop: onRailRowDrop,
    resetRowDrag: onResetRailRowDrag,
  } = elementsState
  const isEmpty = railLayers.length === 0

  return (
    <div className={isEmpty ? "h-full" : "space-y-0.5"}>
      {isEmpty ? (
        <div className="flex h-full min-h-[320px] flex-col items-center justify-center gap-3 text-center">
          <span className="flex size-14 items-center justify-center rounded-2xl bg-neutral-100 text-neutral-400">
            <Layers className="size-6" />
          </span>
          <p className="text-sm font-medium text-neutral-700">图层</p>
          <p className="text-xs text-neutral-400">当前页还没有图层，添加元素后将在此展示</p>
        </div>
      ) : null}
      {railLayerRows.map((row) => {
        if (row.kind === "group") {
          const rowIds = row.elements.map((element) => element.id)
          const rowSelected = rowIds.every((id) => selectedIds.has(id))
          const collapsed = collapsedGroupIds.has(row.groupId)
          const allLocked = row.elements.every((element) => Boolean(element.locked))
          const groupDragging = dragRowKey === row.key
          const groupDropHint = dropIndicator?.key === row.key && dragRowKey !== row.key ? dropIndicator : null
          return (
            <div key={row.key} className="space-y-0.5">
              <div
                onContextMenu={(event) => onRowContextMenu(event, rowIds)}
                onDragOver={(event) => onRailRowDragOver(event, row.key, true)}
                onDrop={(event) => onRailRowDrop(event, row.key, true)}
                onDragLeave={(event) => {
                  if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
                    setDropIndicator((previous) => (previous?.key === row.key ? null : previous))
                  }
                }}
                className={cn(
                  "group relative flex items-center gap-0.5 rounded-md px-1.5 py-1 transition-colors",
                  rowSelected ? "bg-[#f1f2f4]" : "hover:bg-[#f7f8f9]",
                  groupDragging && "opacity-40",
                  groupDropHint?.position === "inside" && "bg-primary/5 ring-2 ring-primary",
                )}
              >
                {groupDropHint && groupDropHint.position !== "inside" ? (
                  <span
                    className={cn(
                      "pointer-events-none absolute inset-x-1 z-10 h-0.5 rounded-full bg-primary",
                      groupDropHint.position === "before" ? "-top-px" : "-bottom-px",
                    )}
                  />
                ) : null}
                <button
                  type="button"
                  onClick={() => onToggleGroupCollapsed(row.groupId)}
                  aria-expanded={!collapsed}
                  aria-label={collapsed ? "展开组合" : "折叠组合"}
                  className="flex size-4 shrink-0 items-center justify-center rounded text-neutral-500 transition-colors hover:bg-white hover:text-neutral-900"
                >
                  {collapsed ? <ChevronRight className="size-3" /> : <ChevronDown className="size-3" />}
                </button>
                <button
                  type="button"
                  draggable
                  onDragStart={(event) => onRailRowDragStart(event, row.key)}
                  onDragEnd={onResetRailRowDrag}
                  onClick={(event) => {
                    onSwitchPanelTab("sticker")
                    onSelectLayer(rowIds, event.metaKey || event.ctrlKey || event.shiftKey)
                  }}
                  title="拖动调整组合顺序，或将图层拖入组内；点击选中整组；右键打开操作菜单"
                  className="flex min-w-0 flex-1 cursor-grab items-center gap-1.5 text-left active:cursor-grabbing"
                >
                  <span className="flex size-6 shrink-0 items-center justify-center rounded bg-[#f1f2f4] text-neutral-600">
                    <Layers className="size-3.5" />
                  </span>
                  <span className="truncate text-[11px] leading-4 text-neutral-800">{`Group (${row.elements.length})`}</span>
                </button>
                <IconTipButton
                  label="组合设置"
                  onClick={() => onOpenGroupDetail(row.groupId)}
                  className={cn(
                    "flex size-6 items-center justify-center rounded-md text-neutral-500 transition-all hover:bg-white hover:text-neutral-900",
                    rowSelected ? "opacity-100" : "opacity-0 group-hover:opacity-100",
                  )}
                >
                  <SlidersHorizontal className="size-3.5" />
                </IconTipButton>
                <IconTipButton
                  label={allLocked ? "解锁组合" : "锁定组合"}
                  ariaPressed={allLocked}
                  onClick={() => onToggleGroupLock(row)}
                  className={cn(
                    "flex size-6 items-center justify-center rounded-md transition-all hover:bg-white",
                    allLocked ? "text-neutral-900" : "text-neutral-500",
                    allLocked || rowSelected ? "opacity-100" : "opacity-0 group-hover:opacity-100",
                  )}
                >
                  {allLocked ? <Lock className="size-3.5" /> : <Unlock className="size-3.5" />}
                </IconTipButton>
                <IconTipButton
                  label="删除组合"
                  onClick={() => onRemoveElements(rowIds)}
                  className={cn(
                    "flex size-6 items-center justify-center rounded-md text-neutral-500 transition-all hover:bg-white hover:text-destructive",
                    rowSelected ? "opacity-100" : "opacity-0 group-hover:opacity-100",
                  )}
                >
                  <Trash2 className="size-3.5" />
                </IconTipButton>
              </div>
              {collapsed
                ? null
                : row.elements.map((element) => {
                    const memberDragging = dragRowKey === element.id
                    const memberDropHint = dropIndicator?.key === element.id && dragRowKey !== element.id ? dropIndicator : null
                    return (
                    <div
                      key={`rail-member:${element.id}`}
                      onContextMenu={(event) => onRowContextMenu(event, rowIds)}
                      onDragOver={(event) => onRailRowDragOver(event, element.id)}
                      onDrop={(event) => onRailRowDrop(event, element.id)}
                      onDragLeave={(event) => {
                        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
                          setDropIndicator((previous) => (previous?.key === element.id ? null : previous))
                        }
                      }}
                      className={cn(
                        "group relative flex items-center rounded-md pl-7 pr-1.5 transition-colors hover:bg-[#f7f8f9]",
                        memberDragging && "opacity-40",
                      )}
                    >
                      {memberDropHint && memberDropHint.position !== "inside" ? (
                        <span
                          className={cn(
                            "pointer-events-none absolute right-1 left-7 z-10 h-0.5 rounded-full bg-primary",
                            memberDropHint.position === "before" ? "-top-px" : "-bottom-px",
                          )}
                        />
                      ) : null}
                      {renamingElementId === element.id ? (
                        <div className="flex min-w-0 flex-1 items-center gap-1.5 py-1">
                          <span className="flex size-6 shrink-0 items-center justify-center overflow-hidden rounded bg-[#f1f2f4] text-neutral-600">
                            <LayerTypeIcon element={element} localPreviews={localPreviews} />
                          </span>
                          <LayerNameInput element={element} editor={elementsState} />
                        </div>
                      ) : (
                        <button
                          type="button"
                          draggable
                          onDragStart={(event) => onRailRowDragStart(event, element.id)}
                          onDragEnd={onResetRailRowDrag}
                          onClick={(event) => {
                            onSwitchPanelTab("sticker")
                            onSelectLayer(rowIds, event.metaKey || event.ctrlKey || event.shiftKey)
                          }}
                          onDoubleClick={(event) => {
                            event.stopPropagation()
                            onBeginRename(element)
                          }}
                          title="拖动可调整组内顺序或移出组合；双击重命名"
                          className="flex min-w-0 flex-1 cursor-grab items-center gap-1.5 py-1 text-left active:cursor-grabbing"
                        >
                          <span className="flex size-6 shrink-0 items-center justify-center overflow-hidden rounded bg-[#f1f2f4] text-neutral-600">
                            <LayerTypeIcon element={element} localPreviews={localPreviews} />
                          </span>
                          <span className="truncate text-[11px] leading-4 text-neutral-800">
                            {layerDisplayName(element)}
                          </span>
                        </button>
                      )}
                      <IconTipButton
                        label="设置"
                        onClick={() => onOpenLayerDetail(element)}
                        className="flex size-6 items-center justify-center rounded-md text-neutral-500 opacity-0 transition-all hover:bg-white hover:text-neutral-900 group-hover:opacity-100"
                      >
                        <SlidersHorizontal className="size-3.5" />
                      </IconTipButton>
                      <IconTipButton
                        label={element.locked ? "解锁图层" : "锁定图层"}
                        ariaPressed={Boolean(element.locked)}
                        onClick={() => onToggleLayerLock(element)}
                        className={cn(
                          "flex size-6 items-center justify-center rounded-md transition-all hover:bg-white",
                          element.locked
                            ? "text-neutral-900 opacity-100"
                            : "text-neutral-500 opacity-0 group-hover:opacity-100",
                        )}
                      >
                        {element.locked ? <Lock className="size-3.5" /> : <Unlock className="size-3.5" />}
                      </IconTipButton>
                      <IconTipButton
                        label="删除图层"
                        onClick={() => onRemoveElements([element.id])}
                        className="flex size-6 items-center justify-center rounded-md text-neutral-500 opacity-0 transition-all hover:bg-white hover:text-destructive group-hover:opacity-100"
                      >
                        <Trash2 className="size-3.5" />
                      </IconTipButton>
                    </div>
                  )
                  })}
            </div>
          )
        }

        const element = row.element
        const selected = selectedIds.has(element.id)
        const locked = Boolean(element.locked)
        const rowKey = element.id
        const dragging = dragRowKey === rowKey
        const dropHint = dropIndicator?.key === rowKey && dragRowKey !== rowKey ? dropIndicator : null
        return (
          <div
            key={element.id}
            onContextMenu={(event) => onRowContextMenu(event, [element.id])}
            onDragOver={(event) => onRailRowDragOver(event, element.id, true)}
            onDrop={(event) => onRailRowDrop(event, element.id, true)}
            onDragLeave={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
                setDropIndicator((previous) => (previous?.key === rowKey ? null : previous))
              }
            }}
            className={cn(
              "group relative flex items-center gap-0.5 rounded-md px-1.5 py-1 transition-colors",
              selected ? "bg-[#f1f2f4]" : "hover:bg-[#f7f8f9]",
              dragging ? "opacity-40" : "",
              dropHint?.position === "inside" && "bg-primary/5 ring-2 ring-primary",
            )}
          >
            {dropHint && dropHint.position !== "inside" ? (
              <span
                className={cn(
                  "pointer-events-none absolute inset-x-1 z-10 h-0.5 rounded-full bg-primary",
                  dropHint.position === "before" ? "-top-px" : "-bottom-px",
                )}
              />
            ) : null}
            {renamingElementId === element.id ? (
              <div className="flex min-w-0 flex-1 items-center gap-1.5">
                <span className="flex size-6 shrink-0 items-center justify-center overflow-hidden rounded bg-[#f1f2f4] text-neutral-600">
                  <LayerTypeIcon element={element} localPreviews={localPreviews} />
                </span>
                <LayerNameInput element={element} editor={elementsState} />
              </div>
            ) : (
              <button
                type="button"
                draggable
                onDragStart={(event) => onRailRowDragStart(event, element.id)}
                onDragEnd={onResetRailRowDrag}
                onDoubleClick={(event) => {
                  event.stopPropagation()
                  onBeginRename(element)
                }}
                title="拖动调整图层顺序；双击重命名；⌘/Ctrl/Shift + 点击可多选"
                onClick={(event) => {
                  onSwitchPanelTab("sticker")
                  onSelectLayer([element.id], event.metaKey || event.ctrlKey || event.shiftKey)
                }}
                className="flex min-w-0 flex-1 cursor-grab items-center gap-1.5 text-left active:cursor-grabbing"
              >
                <span className="flex size-6 shrink-0 items-center justify-center overflow-hidden rounded bg-[#f1f2f4] text-neutral-600">
                  <LayerTypeIcon element={element} localPreviews={localPreviews} />
                </span>
                <span className="truncate text-[11px] leading-4 text-neutral-800">{layerDisplayName(element)}</span>
              </button>
            )}
            <IconTipButton
              label="设置"
              onClick={() => onOpenLayerDetail(element)}
              className={cn(
                "flex size-6 items-center justify-center rounded-md text-neutral-500 transition-all hover:bg-white hover:text-neutral-900",
                selected ? "opacity-100" : "opacity-0 group-hover:opacity-100",
              )}
            >
              <SlidersHorizontal className="size-3.5" />
            </IconTipButton>
            <IconTipButton
              label={locked ? "解锁图层" : "锁定图层"}
              ariaPressed={locked}
              onClick={() => onToggleLayerLock(element)}
              className={cn(
                "flex size-6 items-center justify-center rounded-md transition-all hover:bg-white",
                locked ? "text-neutral-900 opacity-100" : "text-neutral-500",
                locked || selected ? "opacity-100" : "opacity-0 group-hover:opacity-100",
              )}
            >
              {locked ? <Lock className="size-3.5" /> : <Unlock className="size-3.5" />}
            </IconTipButton>
            <IconTipButton
              label="删除图层"
              onClick={() => onRemoveElements([element.id])}
              className={cn(
                "flex size-6 items-center justify-center rounded-md text-neutral-500 transition-all hover:bg-white hover:text-destructive",
                selected ? "opacity-100" : "opacity-0 group-hover:opacity-100",
              )}
            >
              <Trash2 className="size-3.5" />
            </IconTipButton>
          </div>
        )
      })}
    </div>
  )
}
