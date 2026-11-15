import type { RefObject } from "react"
import { createPortal } from "react-dom"
import {
  ArrowDown,
  ArrowUp,
  BringToFront,
  ClipboardPaste,
  Copy,
  CopyPlus,
  FlipHorizontal,
  FlipVertical,
  Group,
  ImageDown,
  Layers,
  MousePointer2,
  Scissors,
  SendToBack,
  Trash2,
  Ungroup,
} from "lucide-react"

import { ContextMenuItem, ContextMenuSeparator, ContextSubmenuRow } from "./controls"
import type { ContextMenuState } from "./types"

interface CanvasContextMenuProps {
  contextMenu: ContextMenuState
  menuHost: HTMLElement | null
  menuRef: RefObject<HTMLDivElement | null>
  menuPosition: { left: number; top: number } | null
  openSubmenu: "layer" | "select" | "flip" | null
  setOpenSubmenu: (submenu: "layer" | "select" | "flip" | null) => void
  submenuSide: "left" | "right"
  menuCanGroup: boolean
  menuCanUngroup: boolean
  menuHasGroup: boolean
  menuLowestIndex: number
  menuHighestIndex: number
  panelElementsLength: number
  runAction: (action: () => void) => void
  onCopyAsPng: (ids: string[]) => void
  onCopy: (ids: string[]) => void
  onCut: (ids: string[]) => void
  onDuplicate: (ids: string[]) => void
  onPaste: () => void
  onRemove: (ids: string[]) => void
  onGroup: (ids: string[]) => void
  onUngroup: (ids: string[]) => void
  onMoveLayer: (mode: "up" | "down" | "top" | "bottom", ids: string[]) => void
  onSelectLayers: (mode: "sameType" | "group" | "all" | "clear", ids: string[]) => void
  onFlip: (axis: "x" | "y", ids: string[]) => void
}

/**
 * 画布与图层行共用的右键操作菜单。
 */
export function CanvasContextMenu({
  contextMenu,
  menuHost,
  menuRef,
  menuPosition,
  openSubmenu,
  setOpenSubmenu,
  submenuSide,
  menuCanGroup,
  menuCanUngroup,
  menuHasGroup,
  menuLowestIndex,
  menuHighestIndex,
  panelElementsLength,
  runAction,
  onCopyAsPng,
  onCopy,
  onCut,
  onDuplicate,
  onPaste,
  onRemove,
  onGroup,
  onUngroup,
  onMoveLayer,
  onSelectLayers,
  onFlip,
}: CanvasContextMenuProps) {
  if (!contextMenu || !menuHost) return null

  return createPortal(
    <div
      ref={menuRef}
      data-layer-menu
      role="menu"
      aria-label="画布元素操作"
      className="absolute z-[80] w-[216px] rounded-md border border-black/10 bg-white p-1 text-xs shadow-xl"
      style={{
        left: menuPosition?.left ?? contextMenu.x,
        top: menuPosition?.top ?? contextMenu.y,
      }}
      onPointerDown={(event) => event.stopPropagation()}
      onContextMenu={(event) => event.preventDefault()}
      onMouseLeave={() => setOpenSubmenu(null)}
    >
      {/* —— 基础编辑 —— */}
      <ContextMenuItem
        icon={<ImageDown className="size-3.5" />}
        label="复制为 PNG"
        shortcut="⇧⌘C"
        onSelect={() => runAction(() => onCopyAsPng(contextMenu.ids))}
      />
      <ContextMenuItem
        icon={<Copy className="size-3.5" />}
        label="复制"
        shortcut="⌘C"
        onSelect={() => runAction(() => onCopy(contextMenu.ids))}
      />
      <ContextMenuItem
        icon={<Scissors className="size-3.5" />}
        label="剪切"
        shortcut="⌘X"
        onSelect={() => runAction(() => onCut(contextMenu.ids))}
      />
      <ContextMenuItem
        icon={<CopyPlus className="size-3.5" />}
        label="创建副本"
        shortcut="⌘D"
        onSelect={() => runAction(() => onDuplicate(contextMenu.ids))}
      />
      <ContextMenuItem
        icon={<ClipboardPaste className="size-3.5" />}
        label="粘贴"
        shortcut="⌘V"
        onSelect={() => runAction(onPaste)}
      />
      <ContextMenuItem
        icon={<Trash2 className="size-3.5" />}
        label="删除"
        shortcut="⌫"
        onSelect={() => runAction(() => onRemove(contextMenu.ids))}
      />
      <ContextMenuSeparator />
      {/* —— 组合关系 —— */}
      <ContextMenuItem
        icon={<Group className="size-3.5" />}
        label="组合"
        shortcut="⌘G"
        disabled={!menuCanGroup}
        onSelect={() => runAction(() => onGroup(contextMenu.ids))}
      />
      <ContextMenuItem
        icon={<Ungroup className="size-3.5" />}
        label="取消组合"
        shortcut="⇧⌘G"
        disabled={!menuCanUngroup}
        onSelect={() => runAction(() => onUngroup(contextMenu.ids))}
      />
      <ContextMenuSeparator />
      {/* —— 图层顺序 —— */}
      <ContextSubmenuRow
        icon={<Layers className="size-3.5" />}
        label="图层顺序"
        expanded={openSubmenu === "layer"}
        side={submenuSide}
        onOpen={() => setOpenSubmenu("layer")}
      >
        <ContextMenuItem
          icon={<BringToFront className="size-3.5" />}
          label="置于顶层"
          shortcut="⌘⇧]"
          disabled={menuHighestIndex >= panelElementsLength - 1}
          onSelect={() => runAction(() => onMoveLayer("top", contextMenu.ids))}
        />
        <ContextMenuItem
          icon={<ArrowUp className="size-3.5" />}
          label="上移一层"
          shortcut="⌘]"
          disabled={menuHighestIndex >= panelElementsLength - 1}
          onSelect={() => runAction(() => onMoveLayer("up", contextMenu.ids))}
        />
        <ContextMenuItem
          icon={<ArrowDown className="size-3.5" />}
          label="下移一层"
          shortcut="⌘["
          disabled={menuLowestIndex <= 0}
          onSelect={() => runAction(() => onMoveLayer("down", contextMenu.ids))}
        />
        <ContextMenuItem
          icon={<SendToBack className="size-3.5" />}
          label="置于底层"
          shortcut="⌘⇧["
          disabled={menuLowestIndex <= 0}
          onSelect={() => runAction(() => onMoveLayer("bottom", contextMenu.ids))}
        />
      </ContextSubmenuRow>
      {/* —— 选择图层 —— */}
      <ContextSubmenuRow
        icon={<MousePointer2 className="size-3.5" />}
        label="选择图层"
        expanded={openSubmenu === "select"}
        side={submenuSide}
        onOpen={() => setOpenSubmenu("select")}
      >
        <ContextMenuItem
          icon={<Layers className="size-3.5" />}
          label="选择同类型图层"
          onSelect={() => runAction(() => onSelectLayers("sameType", contextMenu.ids))}
        />
        <ContextMenuItem
          icon={<Group className="size-3.5" />}
          label="选择同组图层"
          disabled={!menuHasGroup}
          onSelect={() => runAction(() => onSelectLayers("group", contextMenu.ids))}
        />
        <ContextMenuItem
          icon={<MousePointer2 className="size-3.5" />}
          label="选择当前页全部图层"
          disabled={panelElementsLength === 0}
          onSelect={() => runAction(() => onSelectLayers("all", contextMenu.ids))}
        />
        <ContextMenuItem
          icon={<MousePointer2 className="size-3.5" />}
          label="取消选择"
          onSelect={() => runAction(() => onSelectLayers("clear", contextMenu.ids))}
        />
      </ContextSubmenuRow>
      {/* —— 翻转 —— */}
      <ContextSubmenuRow
        icon={<FlipHorizontal className="size-3.5" />}
        label="翻转"
        expanded={openSubmenu === "flip"}
        side={submenuSide}
        onOpen={() => setOpenSubmenu("flip")}
      >
        <ContextMenuItem
          icon={<FlipHorizontal className="size-3.5" />}
          label="水平翻转"
          onSelect={() => runAction(() => onFlip("x", contextMenu.ids))}
        />
        <ContextMenuItem
          icon={<FlipVertical className="size-3.5" />}
          label="垂直翻转"
          onSelect={() => runAction(() => onFlip("y", contextMenu.ids))}
        />
      </ContextSubmenuRow>
    </div>,
    menuHost,
  )
}
