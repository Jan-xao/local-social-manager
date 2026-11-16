import { useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react"
import { ChevronDown, ChevronRight, ChevronUp, Download, FileImage, Minus, Pencil, Plus, RotateCcw, RotateCw, Square, Type } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { mediaUrl } from "@/lib/file-system"
import { cn } from "@/lib/utils"
import type { PdfWatermarkElement } from "@/types/desktop"
import {
  ANGLE_STEP_SIZE,
  IMAGE_DOWNLOAD_SCALES,
  TOOL_WIDTH_PX_MAX,
  TOOL_WIDTH_PX_MIN,
} from "./constants"
import { clampNumber, formatDetailNumber, wrapRotation } from "./math"
import type { ImageDownloadFormat } from "./types"

/**
 * 剪映风格的圆形角度旋钮：
 * - 圆面用径向渐变模拟立体感，顶部指示点随角度旋转；
 * - 按下即对齐到指针方向，按住绕圆心拖动实时改变角度（0° 在正上方，顺时针为正）；
 * - 用指针捕获保证拖出圆面后仍连续响应，拖拽状态放在 ref 里避免额外渲染。
 */
export function AngleKnob({ value, onChange }: { value: number; onChange: (angle: number) => void }) {
  // 圆面 DOM 引用：拖动时用它的矩形换算指针方向
  const knobRef = useRef<HTMLDivElement | null>(null)
  // 是否正在拖拽（ref 避免每次移动都触发重渲染）
  const draggingRef = useRef(false)
  // 当前捕获的指针 id：多指操作时只跟随第一根手指
  const pointerIdRef = useRef<number | null>(null)

  /** 把指针位置换算成旋转角度：正上方为 0°，顺时针为正（与画布旋转方向一致） */
  function readAngle(event: ReactPointerEvent<HTMLDivElement>) {
    const rect = knobRef.current?.getBoundingClientRect()
    if (!rect) return null
    const centerX = rect.left + rect.width / 2
    const centerY = rect.top + rect.height / 2
    // atan2 得到「相对圆心的方向角」：右=0°、上=90°（数学逆时针）
    const pointerAngle = (Math.atan2(centerY - event.clientY, event.clientX - centerX) * 180) / Math.PI
    // 手柄在正上方代表 0°，因此用 90° 减去方向角，再环绕到 ±180° 内
    return Math.round(wrapRotation(90 - pointerAngle))
  }

  /** 按下：建立指针捕获并立即对齐角度，手感与直接点按表盘一致 */
  function handlePointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    // 鼠标仅响应左键；触摸与手写笔直接响应
    if (event.pointerType === "mouse" && event.button !== 0) return
    const angle = readAngle(event)
    if (angle === null) return
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    draggingRef.current = true
    pointerIdRef.current = event.pointerId
    onChange(angle)
  }

  /** 拖动：绕圆心连续换算角度并实时写入，画布由统一的 rAF 合并重绘 */
  function handlePointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    if (!draggingRef.current || pointerIdRef.current !== event.pointerId) return
    const angle = readAngle(event)
    if (angle === null) return
    event.preventDefault()
    onChange(angle)
  }

  /** 结束：释放指针捕获并清空拖拽状态（取消/移出窗口同样走这里） */
  function handlePointerEnd(event: ReactPointerEvent<HTMLDivElement>) {
    if (pointerIdRef.current !== event.pointerId) return
    pointerIdRef.current = null
    draggingRef.current = false
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
  }

  return (
    <div
      ref={knobRef}
      role="slider"
      aria-label="拖动圆形旋钮调整旋转角度"
      aria-valuemin={-180}
      aria-valuemax={180}
      aria-valuenow={Math.round(value)}
      title="拖动圆形旋钮调整角度：0° 在正上方，顺时针为正"
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerEnd}
      onPointerCancel={handlePointerEnd}
      className="relative size-7 shrink-0 cursor-grab touch-none select-none rounded-full border border-black/15 transition-transform active:scale-95 active:cursor-grabbing"
      // 圆面渐变用内联样式，避免 Tailwind 任意值里逗号/空格被错误解析
      style={{ background: "radial-gradient(circle at 32% 26%, #ffffff 0%, #f4f5f7 45%, #d8dce2 78%, #c3c8d0 100%)" }}
    >
      {/* 旋转指示层：整体随角度旋转，顶部小圆点即 0° 手柄 */}
      <div className="pointer-events-none absolute inset-0" style={{ transform: `rotate(${value}deg)` }}>
        <span className="absolute left-1/2 top-[2px] size-1 -translate-x-1/2 rounded-full bg-primary" />
      </div>
      {/* 圆心暗点：加强圆形旋钮的立体感 */}
      <span className="pointer-events-none absolute left-1/2 top-1/2 size-1 -translate-x-1/2 -translate-y-1/2 rounded-full bg-black/20" />
    </div>
  )
}

/** 简易开关：项目里没有 Switch 组件，用胶囊按钮保持视觉一致 */
export function Toggle({ checked, onChange, label }: { checked: boolean; onChange: (checked: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      onClick={() => onChange(!checked)}
      className={cn(
        "relative h-6 w-11 shrink-0 rounded-full border transition-colors outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
        checked ? "border-primary bg-primary" : "border-input bg-muted",
      )}
    >
      <span
        className={cn(
          "absolute top-0.5 left-0.5 size-[18px] rounded-full bg-background shadow transition-transform",
          checked && "translate-x-[22px]",
        )}
      />
    </button>
  )
}

/**
 * 纯图标按钮 + 黑色悬浮提示。
 * Base UI 的 TooltipTrigger 会吞掉 disabled，因此用 render 传入原生 button，
 * 保证置灰样式与点击拦截都能真正生效。
 */
export function IconTipButton({
  label,
  disabled,
  onClick,
  className,
  side = "top",
  ariaPressed,
  children,
}: {
  /** 提示文案，同时作为无障碍标签 */
  label: string
  disabled?: boolean
  onClick?: () => void
  className?: string
  side?: "top" | "bottom" | "left" | "right"
  /** 开关类按钮的按下状态 */
  ariaPressed?: boolean
  children: ReactNode
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        aria-label={label}
        aria-pressed={ariaPressed}
        disabled={disabled}
        onClick={onClick}
        render={<button type="button" disabled={disabled} />}
        className={className}
      >
        {children}
      </TooltipTrigger>
      <TooltipContent side={side} sideOffset={8}>
        {label}
      </TooltipContent>
    </Tooltip>
  )
}

/**
 * 线宽拖拽控件：不使用数字输入的上下箭头。
 * 鼠标悬停显示左右箭头光标，按住向左拖变细、向右拖变粗。
 * 铅笔与形状、以及右侧属性面板共用同一套交互。
 */
export function StrokeWidthControl({
  value,
  onChange,
  className,
}: {
  /** 当前线宽：基准画布宽度下的像素值 */
  value: number
  /** 线宽变化回调：参数是夹取后的整数像素值 */
  onChange: (next: number) => void
  className?: string
}) {
  // 拖拽状态：记录起点指针位置与起始线宽（跨移动事件保持稳定）
  const dragRef = useRef<{ startX: number; startValue: number; pointerId: number } | null>(null)
  // 数值输入态：点击数字后切换为输入框，支持直接键入线宽
  const [editing, setEditing] = useState(false)
  const [text, setText] = useState("")
  const inputRef = useRef<HTMLInputElement | null>(null)
  // 统一夹取到允许范围，并取整避免显示小数
  const clampPx = (px: number) => Math.min(TOOL_WIDTH_PX_MAX, Math.max(TOOL_WIDTH_PX_MIN, Math.round(px)))
  const current = clampPx(value)

  /** 进入输入态：等输入框挂载后聚焦并全选，方便直接覆盖输入 */
  function beginEdit() {
    setText(String(current))
    setEditing(true)
    window.setTimeout(() => {
      inputRef.current?.focus()
      inputRef.current?.select()
    }, 0)
  }

  /** 提交输入：合法数字则夹取后写回，空值视为取消 */
  function commitEdit() {
    if (text.trim() !== "" && Number.isFinite(Number(text))) onChange(clampPx(Number(text)))
    setEditing(false)
  }

  function handlePointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    // 只响应鼠标左键 / 触摸 / 手写笔
    if (event.pointerType === "mouse" && event.button !== 0) return
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    dragRef.current = { startX: event.clientX, startValue: current, pointerId: event.pointerId }
  }

  function handlePointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    const drag = dragRef.current
    if (!drag || drag.pointerId !== event.pointerId) return
    // 横向 8 像素对应 1 档：向左变细，向右变粗
    const next = clampPx(drag.startValue + (event.clientX - drag.startX) / 8)
    if (next !== current) onChange(next)
  }

  function handlePointerEnd(event: ReactPointerEvent<HTMLDivElement>) {
    if (dragRef.current?.pointerId !== event.pointerId) return
    dragRef.current = null
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
  }

  return (
    <div
      role="slider"
      tabIndex={0}
      aria-label="线宽（左右拖动调整）"
      aria-valuemin={TOOL_WIDTH_PX_MIN}
      aria-valuemax={TOOL_WIDTH_PX_MAX}
      aria-valuenow={current}
      title="按住左右拖动：向左变细，向右变粗"
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerEnd}
      onPointerCancel={handlePointerEnd}
      // 键盘左右键微调；阻止冒泡，避免同时触发画布上的元素微移
      onKeyDown={(event) => {
        if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return
        event.preventDefault()
        event.stopPropagation()
        onChange(clampPx(current + (event.key === "ArrowRight" ? 1 : -1)))
      }}
      className={cn("flex cursor-ew-resize touch-none select-none items-center gap-1.5", className)}
    >
      {/* 三横线图标：直观表达「线条粗细」，本身不响应指针事件 */}
      <span aria-hidden="true" className="pointer-events-none flex flex-col items-start gap-[3px]">
        <span className="h-0.5 w-3.5 rounded-full bg-foreground/70" />
        <span className="h-[3px] w-3.5 rounded-full bg-foreground/70" />
        <span className="h-1 w-3.5 rounded-full bg-foreground/70" />
      </span>
      {editing ? (
        // 输入态：直接键入数值，Enter 或失焦提交，Esc 取消
        <input
          ref={inputRef}
          type="text"
          inputMode="numeric"
          value={text}
          aria-label="线宽数值"
          // 阻止冒泡：输入时不要触发外层滑块的拖拽与方向键逻辑
          onPointerDown={(event) => event.stopPropagation()}
          onChange={(event) => setText(event.target.value.replace(/[^\d]/g, ""))}
          onBlur={commitEdit}
          onKeyDown={(event) => {
            event.stopPropagation()
            if (event.key === "Enter") {
              event.preventDefault()
              commitEdit()
            } else if (event.key === "Escape") {
              event.preventDefault()
              setEditing(false)
            }
          }}
          className="w-6 select-text bg-transparent text-center text-sm tabular-nums text-foreground outline-none"
        />
      ) : (
        <span
          role="button"
          tabIndex={-1}
          title="点击输入线宽"
          // 阻止冒泡：点击数字进入输入态，而不是开始拖拽
          onPointerDown={(event) => event.stopPropagation()}
          onClick={beginEdit}
          className="w-6 cursor-text text-center text-sm tabular-nums text-foreground"
        >
          {current}
        </span>
      )}
    </div>
  )
}

/** 右键菜单项：左侧图标 + 文案 + 右侧快捷键，禁用时整体变淡且不可点击 */
export function ContextMenuItem({
  icon,
  label,
  shortcut,
  disabled,
  onSelect,
}: {
  /** 左侧图标节点 */
  icon: ReactNode
  /** 菜单文案 */
  label: string
  /** 右侧快捷键提示（可选） */
  shortcut?: string
  /** 是否禁用 */
  disabled?: boolean
  /** 点击后的执行逻辑 */
  onSelect: () => void
}) {
  return (
    <button
      type="button"
      role="menuitem"
      disabled={disabled}
      onClick={onSelect}
      className="flex w-full items-center gap-2 rounded px-2 py-1 text-left text-xs transition-colors hover:bg-muted disabled:cursor-not-allowed disabled:opacity-40"
    >
      <span className="flex size-3.5 shrink-0 items-center justify-center text-muted-foreground">{icon}</span>
      <span className="truncate">{label}</span>
      {/* 快捷键提示固定在右侧，没有快捷键时保持文案宽度自适应 */}
      {shortcut ? <span className="ml-auto pl-2 text-[10px] text-muted-foreground">{shortcut}</span> : null}
    </button>
  )
}

/** 右键菜单分隔线：用于把「编辑 / 组合 / 层级」三组操作区分开 */
export function ContextMenuSeparator() {
  return <div role="separator" className="my-1 h-px bg-border" />
}

/**
 * 右键菜单的二级菜单行。
 * 悬停即展开，点击可手动切换；子菜单根据可用空间显示在父菜单的右侧或左侧。
 */
export function ContextSubmenuRow({
  icon,
  label,
  expanded,
  side,
  onOpen,
  children,
}: {
  /** 左侧图标节点 */
  icon: ReactNode
  /** 一级菜单文案 */
  label: string
  /** 当前子菜单是否展开 */
  expanded: boolean
  /** 子菜单展开方向：可用空间不足时改为向左展开 */
  side: "left" | "right"
  /** 悬停或点击时展开子菜单 */
  onOpen: () => void
  /** 二级菜单内容 */
  children: ReactNode
}) {
  return (
    <div className="relative" onMouseEnter={onOpen}>
      <button
        type="button"
        role="menuitem"
        aria-haspopup="menu"
        aria-expanded={expanded}
        onClick={onOpen}
        className="flex w-full items-center gap-2 rounded px-2 py-1 text-left text-xs transition-colors hover:bg-muted"
      >
        <span className="flex size-3.5 shrink-0 items-center justify-center text-muted-foreground">{icon}</span>
        <span className="truncate">{label}</span>
        <ChevronRight className="ml-auto size-3.5 text-muted-foreground" />
      </button>
      {/* 二级菜单：绝对定位贴在父菜单侧面，避免影响父菜单布局 */}
      {expanded ? (
        <div
          data-layer-menu
          role="menu"
          className={cn(
            "absolute top-0 z-10 w-[160px] rounded-md border border-black/10 bg-white p-1 text-xs shadow-xl",
            side === "left" ? "right-full mr-1" : "left-full ml-1",
          )}
        >
          {children}
        </div>
      ) : null}
    </div>
  )
}

/** 图层类型图标：文字 / 图片 / 手绘 / 形状各有专属图标 */
export function LayerTypeIcon({
  element,
  localPreviews,
}: {
  element: PdfWatermarkElement
  localPreviews: Record<string, string>
}) {
  if (element.type === "text") return <Type className="size-4" />
  if (element.type === "image") {
    const source = element.imagePath ? localPreviews[element.imagePath] ?? mediaUrl(element.imagePath) : ""
    // 有图片时直接展示缩略图，否则回落到文件名图标
    if (source) return <img src={source} alt="" className="size-full object-cover" />
    return <FileImage className="size-4" />
  }
  if (element.type === "draw") return <Pencil className="size-4" />
  return <Square className="size-4" />
}

/** 轻量数字输入框：浅灰底 + 右侧单位，贴合设置界面的样式规范 */
export function DetailNumberBox({
  unit,
  value,
  onCommit,
  disabled = false,
}: {
  unit: string
  value: number
  onCommit: (next: number) => void
  disabled?: boolean
}) {
  return (
    <div className="relative">
      <Input
        type="number"
        step={0.1}
        disabled={disabled}
        value={formatDetailNumber(value)}
        onChange={(event) => {
          const next = Number(event.target.value)
          if (Number.isFinite(next)) onCommit(next)
        }}
        // 去掉默认描边，使用浅灰填充，与参考图的字段样式一致
        className="h-9 border-0 bg-[#f2f3f6] pr-7 text-xs tabular-nums shadow-none focus-visible:ring-1 focus-visible:ring-neutral-300"
      />
      <span className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 text-[11px] text-neutral-400">
        {unit}
      </span>
    </div>
  )
}

/** 图层设置里可折叠的一行：右侧固定显示 + / − */
export function DetailCollapsibleRow({
  open,
  label,
  onToggle,
  body,
}: {
  open: boolean
  label: string
  onToggle: () => void
  body: ReactNode
}) {
  return (
    <div className="border-t border-neutral-100 py-3">
      <button
        type="button"
        aria-expanded={open}
        onClick={onToggle}
        className="flex w-full items-center justify-between text-left"
      >
        <span className="text-xs font-medium text-neutral-800">{label}</span>
        {open ? <Minus className="size-4 text-neutral-500" /> : <Plus className="size-4 text-neutral-500" />}
      </button>
      {open ? <div className="pt-3">{body}</div> : null}
    </div>
  )
}

/** 颜色行：左侧色块 + 右侧十六进制值，点击色块即可取色 */
export function DetailColorField({ value, onChange }: { value: string; onChange: (next: string) => void }) {
  return (
    <div className="flex items-center gap-2">
      <label className="relative size-6 shrink-0 overflow-hidden rounded border border-black/10">
        <span className="block size-full" style={{ backgroundColor: value }} />
        <input
          type="color"
          value={value}
          aria-label="选择颜色"
          onChange={(event) => onChange(event.target.value)}
          className="absolute inset-0 size-full cursor-pointer opacity-0"
        />
      </label>
      <span className="font-mono text-xs uppercase text-neutral-700">{value.replace("#", "")}</span>
    </div>
  )
}

/**
 * 统一的旋转控件：
 * 输入框（含长按步进）+ 逆/顺时针 90° 快捷按钮 + 圆形旋钮 + 重置。
 */
export function RotationControl({
  rotation,
  mixed,
  onChange,
  onStep,
  onStartStepLoop,
  onQuarter,
  onReset,
}: {
  rotation: number
  mixed?: boolean
  onChange: (angle: number) => void
  onStep: (direction: 1 | -1) => void
  onStartStepLoop: (event: ReactPointerEvent<HTMLButtonElement>, direction: 1 | -1) => void
  onQuarter: (clockwise: boolean) => void
  onReset: () => void
}) {
  return (
    <section className="flex items-center justify-between gap-2">
      <div className="flex min-w-0 items-center gap-2">
        <Label className="shrink-0">旋转</Label>
        <div className="relative inline-flex">
          {/* 输入框：隐藏原生 spinner，改由右侧自定义步进按钮统一处理连续调整 */}
          <Input
            type="number"
            step={ANGLE_STEP_SIZE}
            min={-180}
            max={180}
            value={mixed ? "" : rotation}
            placeholder={mixed ? "多个值" : undefined}
            aria-label="旋转"
            className="h-8 w-16 pl-2 pr-6 text-xs [appearance:textfield] [-moz-appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
            onChange={(event) => {
              // 输入过程中允许暂时为空，便于清空后重新输入
              if (event.target.value.trim() === "") return
              onChange(clampNumber(event.target.value, -180, 180, 0))
            }}
            onKeyDown={(event) => {
              // 上下方向键改走环绕步进：按住方向键即可连续调整，不会卡在 ±180°
              if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return
              event.preventDefault()
              onStep(event.key === "ArrowUp" ? 1 : -1)
            }}
          />
          {/* 自定义上下步进按钮：按下立即走一步，长按进入连续循环，样式贴近原生 spinner */}
          <div className="absolute inset-y-1 right-1 flex w-[18px] flex-col overflow-hidden rounded-sm border border-input bg-muted/60">
            <button
              type="button"
              aria-label="角度增加"
              onPointerDown={(event) => onStartStepLoop(event, 1)}
              className="flex flex-1 items-center justify-center text-muted-foreground transition-colors hover:bg-muted hover:text-foreground active:bg-primary/15"
            >
              <ChevronUp className="size-2.5" strokeWidth={2.5} />
            </button>
            <button
              type="button"
              aria-label="角度减少"
              onPointerDown={(event) => onStartStepLoop(event, -1)}
              className="flex flex-1 items-center justify-center border-t border-input text-muted-foreground transition-colors hover:bg-muted hover:text-foreground active:bg-primary/15"
            >
              <ChevronDown className="size-2.5" strokeWidth={2.5} />
            </button>
          </div>
        </div>
        {/* 快捷旋转：一次点击旋转 90° */}
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            aria-label="逆时针旋转 90 度"
            title="逆时针旋转 90°"
            onClick={() => onQuarter(false)}
            className="flex size-7 items-center justify-center rounded-md border border-input bg-background text-muted-foreground transition-colors hover:bg-muted hover:text-foreground active:bg-primary/15"
          >
            <RotateCcw className="size-3.5" />
          </button>
          <button
            type="button"
            aria-label="顺时针旋转 90 度"
            title="顺时针旋转 90°"
            onClick={() => onQuarter(true)}
            className="flex size-7 items-center justify-center rounded-md border border-input bg-background text-muted-foreground transition-colors hover:bg-muted hover:text-foreground active:bg-primary/15"
          >
            <RotateCw className="size-3.5" />
          </button>
        </div>
        {/* 圆形旋钮：拖动绕圆心实时调整 */}
        <AngleKnob value={mixed ? 0 : rotation} onChange={onChange} />
      </div>
      {/* 重置：恢复默认旋转 0° */}
      <Button
        type="button"
        size="sm"
        variant="outline"
        className="h-8 shrink-0 px-2 text-xs"
        onClick={onReset}
        title="恢复默认旋转 0°"
      >
        重置
      </Button>
    </section>
  )
}

/**
 * 下载按钮 + 悬浮参数浮层：图片 / 文字 / 形状 / 多选 / 组合共用同一套交互与参数。
 * baseWidth / baseHeight 为「1×」对应的输出像素（图片用原图尺寸，其它用选中区域尺寸）。
 */
export function DownloadControl({
  baseWidth,
  baseHeight,
  disabled,
  menuOpen,
  onMenuOpenChange,
  format,
  onFormatChange,
  scale,
  onScaleChange,
  compress,
  onCompressChange,
  onDownload,
}: {
  baseWidth: number
  baseHeight: number
  disabled?: boolean
  menuOpen: boolean
  onMenuOpenChange: (open: boolean) => void
  format: ImageDownloadFormat
  onFormatChange: (format: ImageDownloadFormat) => void
  scale: number
  onScaleChange: (scale: number) => void
  compress: boolean
  onCompressChange: (compress: boolean) => void
  onDownload: () => void
}) {
  const formatSizeLabel = (nextScale: number) =>
    baseWidth > 0
      ? `${nextScale}× (${Math.round(baseWidth * nextScale)} × ${Math.round(baseHeight * nextScale)}px)`
      : `${nextScale}×`
  return (
    <div
      className="relative"
      // 鼠标进入按钮或浮层时展开，离开整个区域后收起
      onMouseEnter={() => onMenuOpenChange(true)}
      onMouseLeave={() => onMenuOpenChange(false)}
    >
      <button
        type="button"
        aria-label="下载"
        title="下载"
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        disabled={disabled}
        onClick={onDownload}
        className="flex size-6 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground disabled:cursor-not-allowed disabled:opacity-40"
      >
        <Download className="size-3.5" />
      </button>
      {menuOpen && !disabled ? (
        <div
          // 外层用透明内边距把按钮与面板连起来，鼠标移入面板时不会因间隙触发收起
          className="absolute right-0 top-full z-[90] pt-2"
          role="dialog"
          aria-label="下载设置"
          // 浮层内操作不触发画布 / 选中逻辑
          onPointerDown={(event) => event.stopPropagation()}
        >
          <div className="w-[260px] rounded-xl border border-black/10 bg-white p-3 text-left text-xs shadow-xl">
            <p className="text-[13px] font-semibold text-neutral-900">下载</p>
            <div className="mt-2 space-y-2">
              {/* 格式：PNG 无损 / JPG / WebP */}
              <div className="flex items-center justify-between gap-2">
                <span className="text-neutral-600">格式</span>
                <select
                  value={format}
                  aria-label="下载格式"
                  onChange={(event) => onFormatChange(event.target.value as ImageDownloadFormat)}
                  className="h-7 rounded-md border border-neutral-200 bg-white px-1.5 text-xs outline-none transition-colors focus:border-primary"
                >
                  <option value="png">PNG</option>
                  <option value="jpeg">JPG</option>
                  <option value="webp">WebP</option>
                </select>
              </div>
              {/* 大小：相对 1× 的倍率与实际像素尺寸 */}
              <div className="flex items-center justify-between gap-2">
                <span className="text-neutral-600">大小</span>
                <select
                  value={String(scale)}
                  aria-label="下载大小"
                  onChange={(event) => onScaleChange(Number(event.target.value))}
                  className="h-7 max-w-[170px] rounded-md border border-neutral-200 bg-white px-1.5 text-xs tabular-nums outline-none transition-colors focus:border-primary"
                >
                  {IMAGE_DOWNLOAD_SCALES.map((nextScale) => (
                    <option key={nextScale} value={nextScale}>
                      {formatSizeLabel(nextScale)}
                    </option>
                  ))}
                </select>
              </div>
              {/* 压缩文件：仅 JPG / WebP 生效，PNG 为无损格式时置灰 */}
              <div className="flex items-center justify-between gap-2">
                <span className="text-neutral-600">
                  压缩文件
                  <span className="ml-1 text-[11px] text-neutral-400">（画质较低）</span>
                </span>
                <div
                  title={format === "png" ? "PNG 为无损格式，压缩不生效" : undefined}
                  className={cn(format === "png" && "pointer-events-none opacity-40")}
                >
                  <Toggle checked={compress} onChange={onCompressChange} label="压缩文件" />
                </div>
              </div>
            </div>
            {/* 执行下载：使用上面的参数导出 */}
            <button
              type="button"
              onClick={onDownload}
              className="mt-3 flex h-8 w-full items-center justify-center gap-1 rounded-full bg-neutral-900 text-xs font-medium text-white transition-colors hover:bg-neutral-800"
            >
              <Download className="size-3.5" />
              下载
            </button>
          </div>
        </div>
      ) : null}
    </div>
  )
}
