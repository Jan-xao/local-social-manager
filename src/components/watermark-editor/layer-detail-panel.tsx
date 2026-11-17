import type { Dispatch, PointerEvent as ReactPointerEvent, SetStateAction } from "react"
import {
  AlignCenter,
  AlignCenterHorizontal,
  AlignCenterVertical,
  AlignEndHorizontal,
  AlignEndVertical,
  AlignLeft,
  AlignRight,
  AlignStartHorizontal,
  AlignStartVertical,
  ArrowDown,
  ArrowUp,
  BringToFront,
  CaseSensitive,
  ChevronLeft,
  Italic,
  Layers,
  Link2,
  PanelRightClose,
  SendToBack,
  Underline,
  Ungroup,
  Unlink,
} from "lucide-react"

import { Button } from "@/components/ui/button"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { mediaUrl } from "@/lib/file-system"
import { cn } from "@/lib/utils"
import type { PdfWatermarkElement } from "@/types/desktop"
import {
  BUILTIN_TEXT_PRESETS,
  FONT_FAMILY,
  FONT_FAMILY_OPTIONS,
  STROKE_COLOR,
  STROKE_WIDTH_PERCENT,
  TEXT_COLOR,
  TEXT_SIZE_PX_OPTIONS,
  TOOL_WIDTH_PX_PER_PERCENT,
} from "./constants"
import {
  DetailCollapsibleRow,
  DetailColorField,
  DetailNumberBox,
  IconTipButton,
  LayerTypeIcon,
  RotationControl,
  Toggle,
} from "./controls"
import { clampNumber, wrapRotation } from "./math"
import type { ElementGeometry, TextStylePatch, TextStylePreset } from "./types"
import { elementTypeLabel } from "./utils"

interface LayerDetailPanelProps {
  element: PdfWatermarkElement
  geometry: ElementGeometry
  panelElements: PdfWatermarkElement[]
  canvasWidth: number
  canvasHeight: number
  localPreviews: Record<string, string>
  detailRows: Record<string, boolean>
  setDetailRows: Dispatch<SetStateAction<Record<string, boolean>>>
  textStylePresets: TextStylePreset[]
  onBack: () => void
  onCloseRail: () => void
  onUpdateElement: (id: string, patch: Partial<PdfWatermarkElement>) => void
  onMoveSelection: (mode: "up" | "down" | "top" | "bottom", ids: string[]) => void
  onAlignLayerElement: (
    element: PdfWatermarkElement,
    mode: "left" | "hcenter" | "right" | "top" | "vcenter" | "bottom",
  ) => void
  onResizeLayerElement: (element: PdfWatermarkElement, axis: "width" | "height", value: number) => void
  onApplyTextPreset: (style: TextStylePatch) => void
  onCancelRotationAnimation: () => void
  onApplyAngleStep: (ids: string[], direction: 1 | -1) => void
  onStartAngleStepLoop: (event: ReactPointerEvent<HTMLButtonElement>, direction: 1 | -1, ids: string[]) => void
  onSettleRotation: (id: string, from: number, to: number) => void
}

/**
 * 单图层详情设置面板（布局 + 文字排版/样式 / 图片风格 / 形状描边）。
 */
export function LayerDetailPanel({
  element,
  geometry,
  panelElements,
  canvasWidth,
  canvasHeight,
  localPreviews,
  detailRows,
  setDetailRows,
  textStylePresets,
  onBack,
  onCloseRail,
  onUpdateElement,
  onMoveSelection,
  onAlignLayerElement,
  onResizeLayerElement,
  onApplyTextPreset,
  onCancelRotationAnimation,
  onApplyAngleStep,
  onStartAngleStepLoop,
  onSettleRotation,
}: LayerDetailPanelProps) {
  const title = elementTypeLabel(element)
  const isImage = element.type === "image"
  const imageSource = isImage
    ? element.imagePath
      ? localPreviews[element.imagePath] ?? mediaUrl(element.imagePath)
      : ""
    : ""

  const index = panelElements.findIndex((item) => item.id === element.id)
  const atTop = index < 0 || index >= panelElements.length - 1
  const atBottom = index <= 0

  function toggleRow(key: string) {
    setDetailRows((current) => ({ ...current, [key]: !current[key] }))
  }

  function renderOrderButton(
    mode: "up" | "down" | "top" | "bottom",
    Icon: typeof ArrowUp,
    label: string,
    disabled: boolean,
  ) {
    return (
      <IconTipButton
        label={label}
        disabled={disabled}
        onClick={() => onMoveSelection(mode, [element.id])}
        className="flex size-8 items-center justify-center rounded-md text-neutral-700 transition-colors hover:bg-white disabled:cursor-not-allowed disabled:opacity-35 disabled:hover:bg-transparent"
      >
        <Icon className="size-4" />
      </IconTipButton>
    )
  }

  function renderAlignButton(
    mode: "left" | "hcenter" | "right" | "top" | "vcenter" | "bottom",
    Icon: typeof AlignLeft,
    label: string,
  ) {
    return (
      <IconTipButton
        label={label}
        disabled={element.tile}
        onClick={() => onAlignLayerElement(element, mode)}
        className="flex size-8 items-center justify-center rounded-md text-neutral-700 transition-colors hover:bg-white disabled:cursor-not-allowed disabled:opacity-35 disabled:hover:bg-transparent"
      >
        <Icon className="size-4" />
      </IconTipButton>
    )
  }

  const opacityControl = (
    <div className="space-y-2">
      <p className="text-xs text-neutral-500">不透明度</p>
      <div className="flex items-center gap-2">
        <input
          type="range"
          min={0}
          max={100}
          step={1}
          value={element.opacity}
          aria-label="不透明度"
          onChange={(event) => onUpdateElement(element.id, { opacity: Number(event.target.value) })}
          className="h-1.5 flex-1 cursor-pointer accent-neutral-900"
        />
        <span className="w-16 rounded-lg bg-[#f2f3f6] px-2 py-1.5 text-right text-xs tabular-nums text-neutral-800">
          {element.opacity} %
        </span>
      </div>
    </div>
  )

  const sizePx = Math.round((canvasWidth * element.sizePercent) / 100)
  const bold = Math.round(clampNumber(element.fontWeight, 100, 900, 600) / 100) * 100 >= 700
  const strokeColor = element.strokeColor || STROKE_COLOR
  const dashStyle = element.dashStyle || "solid"
  const cornerRadius = Math.round(element.cornerRadius ?? 0)
  const strokePx = Math.round((Number(element.strokeWidth) || STROKE_WIDTH_PERCENT) * TOOL_WIDTH_PX_PER_PERCENT)

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-11 shrink-0 items-center gap-2 border-b border-neutral-100 px-3">
        <IconTipButton
          label="返回图层"
          onClick={onBack}
          className="flex size-8 items-center justify-center rounded-lg text-neutral-700 transition-colors hover:bg-neutral-100"
        >
          <ChevronLeft className="size-4" />
        </IconTipButton>
        <span className="flex size-7 shrink-0 items-center justify-center overflow-hidden rounded-md bg-[#f2f3f6] text-neutral-700">
          {imageSource ? (
            <img src={imageSource} alt="" className="size-full object-cover" />
          ) : (
            <LayerTypeIcon element={element} localPreviews={localPreviews} />
          )}
        </span>
        <span className="truncate text-sm font-semibold text-neutral-900">{title}</span>
        <IconTipButton
          label="收起面板"
          onClick={onCloseRail}
          className="ml-auto flex size-8 items-center justify-center rounded-lg text-neutral-500 transition-colors hover:bg-neutral-100 hover:text-neutral-900"
        >
          <PanelRightClose className="size-4" />
        </IconTipButton>
      </div>

      <div className="scrollbar-none min-h-0 flex-1 overflow-y-auto px-4 pb-8 pt-4">
        {/* 布局区 */}
        <div className="space-y-4">
          <p className="text-[13px] font-semibold text-neutral-900">布局</p>

          <div className="grid grid-cols-2 gap-2">
            <div className="flex items-center justify-around rounded-lg bg-[#f2f3f6] py-1.5">
              {renderOrderButton("up", ArrowUp, "上移一层", atTop)}
              {renderOrderButton("down", ArrowDown, "下移一层", atBottom)}
            </div>
            <div className="flex items-center justify-around rounded-lg bg-[#f2f3f6] py-1.5">
              {renderOrderButton("top", BringToFront, "置于顶层", atTop)}
              {renderOrderButton("bottom", SendToBack, "置于底层", atBottom)}
            </div>
          </div>

          <div className="space-y-2">
            <p className="text-xs text-neutral-500">对齐</p>
            <div className="grid grid-cols-2 gap-2">
              <div className="flex items-center justify-around rounded-lg bg-[#f2f3f6] py-1.5">
                {renderAlignButton("left", AlignStartVertical, "左对齐")}
                {renderAlignButton("hcenter", AlignCenterVertical, "水平居中")}
                {renderAlignButton("right", AlignEndVertical, "右对齐")}
              </div>
              <div className="flex items-center justify-around rounded-lg bg-[#f2f3f6] py-1.5">
                {renderAlignButton("top", AlignStartHorizontal, "顶部对齐")}
                {renderAlignButton("vcenter", AlignCenterHorizontal, "垂直居中")}
                {renderAlignButton("bottom", AlignEndHorizontal, "底部对齐")}
              </div>
            </div>
          </div>

          <div className="space-y-2">
            <p className="text-xs text-neutral-500">位置</p>
            <div className="grid grid-cols-2 gap-2">
              <DetailNumberBox
                unit="X"
                value={geometry.cx}
                onCommit={(next) =>
                  onUpdateElement(element.id, {
                    xPercent: Math.round(clampNumber((next / canvasWidth) * 100, -100, 200, element.xPercent) * 10) / 10,
                  })
                }
              />
              <DetailNumberBox
                unit="Y"
                value={geometry.cy}
                onCommit={(next) =>
                  onUpdateElement(element.id, {
                    yPercent: Math.round(clampNumber((next / canvasHeight) * 100, -100, 200, element.yPercent) * 10) / 10,
                  })
                }
              />
            </div>
          </div>

          <div className="space-y-2">
            <p className="text-xs text-neutral-500">大小</p>
            <div className="relative grid grid-cols-2 gap-2">
              <DetailNumberBox
                unit="W"
                value={geometry.width}
                disabled={element.tile}
                onCommit={(next) => onResizeLayerElement(element, "width", next)}
              />
              <DetailNumberBox
                unit="H"
                value={geometry.height}
                disabled={element.tile}
                onCommit={(next) => onResizeLayerElement(element, "height", next)}
              />
              <button
                type="button"
                aria-label={element.lockAspect ? "解锁比例" : "锁定比例"}
                title={element.lockAspect ? "解锁比例" : "锁定比例"}
                onClick={() => onUpdateElement(element.id, { lockAspect: !element.lockAspect })}
                className="absolute left-1/2 top-1/2 flex size-5 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-white text-neutral-500 shadow-sm ring-1 ring-black/10 transition-colors hover:text-neutral-900"
              >
                {element.lockAspect ? <Link2 className="size-3" /> : <Unlink className="size-3" />}
              </button>
            </div>
          </div>

          <RotationControl
            rotation={element.rotation}
            onChange={(angle) => {
              onCancelRotationAnimation()
              onUpdateElement(element.id, { rotation: angle })
            }}
            onStep={(direction) => onApplyAngleStep([element.id], direction)}
            onStartStepLoop={(event, direction) => onStartAngleStepLoop(event, direction, [element.id])}
            onQuarter={(clockwise) => {
              const target = wrapRotation(element.rotation + (clockwise ? 90 : -90))
              onSettleRotation(element.id, element.rotation, target)
            }}
            onReset={() => onSettleRotation(element.id, element.rotation, 0)}
          />
        </div>

        <div className="my-4 h-px bg-neutral-100" />

        {element.type === "text" ? (
          <div className="space-y-5">
            <div className="space-y-4">
              <p className="text-[13px] font-semibold text-neutral-900">排版</p>
              <div className="flex items-center gap-2">
                <Select
                  value={element.fontFamily || FONT_FAMILY}
                  items={FONT_FAMILY_OPTIONS}
                  onValueChange={(value) => {
                    if (!value) return
                    onUpdateElement(element.id, { fontFamily: value })
                  }}
                >
                  <SelectTrigger className="h-9 flex-1 border-0 bg-[#f2f3f6] text-xs shadow-none" aria-label="字体">
                    <SelectValue style={{ fontFamily: element.fontFamily || FONT_FAMILY }} />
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
                <Select
                  value={String(sizePx)}
                  items={[
                    ...TEXT_SIZE_PX_OPTIONS.map((px) => ({ value: String(px), label: String(px) })),
                    ...(TEXT_SIZE_PX_OPTIONS.includes(sizePx) ? [] : [{ value: String(sizePx), label: String(sizePx) }]),
                  ]}
                  onValueChange={(value) => {
                    const px = Number(value)
                    if (!Number.isFinite(px) || px <= 0) return
                    onUpdateElement(element.id, { sizePercent: (px / canvasWidth) * 100 })
                  }}
                >
                  <SelectTrigger className="h-9 w-24 border-0 bg-[#f2f3f6] text-xs shadow-none" aria-label="字号">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      {TEXT_SIZE_PX_OPTIONS.map((px) => (
                        <SelectItem key={px} value={String(px)}>
                          {px}
                        </SelectItem>
                      ))}
                      {TEXT_SIZE_PX_OPTIONS.includes(sizePx) ? null : (
                        <SelectItem value={String(sizePx)}>{sizePx}</SelectItem>
                      )}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </div>

              <div className="flex items-center justify-around rounded-lg bg-[#f2f3f6] py-1">
                {(
                  [
                    {
                      key: "bold",
                      label: "加粗",
                      active: bold,
                      icon: null,
                      content: <span className="text-sm font-bold">B</span>,
                    },
                    { key: "italic", label: "斜体", active: Boolean(element.italic), icon: Italic, content: null },
                    {
                      key: "underline",
                      label: "下划线",
                      active: Boolean(element.underline),
                      icon: Underline,
                      content: null,
                    },
                    {
                      key: "case",
                      label: "大写",
                      active: element.textCase === "upper",
                      icon: CaseSensitive,
                      content: null,
                    },
                  ] as const
                ).map((item) => {
                  const Icon = item.icon
                  return (
                    <IconTipButton
                      key={item.key}
                      label={item.label}
                      ariaPressed={item.active}
                      onClick={() => {
                        if (item.key === "bold") onUpdateElement(element.id, { fontWeight: bold ? 400 : 700 })
                        if (item.key === "italic") onUpdateElement(element.id, { italic: !element.italic })
                        if (item.key === "underline") onUpdateElement(element.id, { underline: !element.underline })
                        if (item.key === "case")
                          onUpdateElement(element.id, { textCase: element.textCase === "upper" ? "none" : "upper" })
                      }}
                      className={cn(
                        "flex size-7 items-center justify-center rounded-md transition-colors",
                        item.active ? "bg-white text-neutral-900 shadow-sm" : "text-neutral-600 hover:text-neutral-900",
                      )}
                    >
                      {item.content ?? (Icon ? <Icon className="size-4" /> : null)}
                    </IconTipButton>
                  )
                })}
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1.5">
                  <p className="text-xs text-neutral-500">行距</p>
                  <DetailNumberBox
                    unit=""
                    value={element.lineHeight ?? 0}
                    onCommit={(next) => onUpdateElement(element.id, { lineHeight: Math.max(0, Math.round(next)) })}
                  />
                </div>
                <div className="space-y-1.5">
                  <p className="text-xs text-neutral-500">字母间距</p>
                  <DetailNumberBox
                    unit=""
                    value={element.letterSpacing ?? 0}
                    onCommit={(next) => onUpdateElement(element.id, { letterSpacing: Math.max(0, Math.round(next)) })}
                  />
                </div>
              </div>

              <div className="space-y-2">
                <p className="text-xs text-neutral-500">对齐</p>
                <div className="flex items-center gap-1 rounded-lg bg-[#f2f3f6] p-1">
                  {(
                    [
                      { value: "left" as const, label: "左对齐", icon: AlignLeft },
                      { value: "center" as const, label: "居中", icon: AlignCenter },
                      { value: "right" as const, label: "右对齐", icon: AlignRight },
                    ]
                  ).map((option) => {
                    const Icon = option.icon
                    const active = (element.align ?? "center") === option.value
                    return (
                      <button
                        key={option.value}
                        type="button"
                        aria-label={option.label}
                        aria-pressed={active}
                        onClick={() => onUpdateElement(element.id, { align: option.value })}
                        className={cn(
                          "flex h-7 flex-1 items-center justify-center rounded-md transition-colors",
                          active
                            ? "bg-white text-neutral-900 shadow-sm"
                            : "text-neutral-500 hover:text-neutral-900",
                        )}
                      >
                        <Icon className="size-4" />
                      </button>
                    )
                  })}
                </div>
              </div>
            </div>

            <div className="h-px bg-neutral-100" />

            <div className="space-y-3">
              <p className="text-[13px] font-semibold text-neutral-900">样式</p>
              {opacityControl}

              <DetailCollapsibleRow
                open={Boolean(detailRows["text-preset"])}
                label="预设"
                onToggle={() => toggleRow("text-preset")}
                body={
                  <div className="flex flex-wrap gap-1">
                    {BUILTIN_TEXT_PRESETS.map((preset) => (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => onApplyTextPreset(preset.style)}
                        className="rounded-md border border-neutral-200 bg-white px-2 py-1 text-[11px] text-neutral-600 transition-colors hover:border-neutral-400 hover:text-neutral-900"
                      >
                        {preset.name}
                      </button>
                    ))}
                    {textStylePresets.map((preset) => (
                      <button
                        key={preset.id}
                        type="button"
                        onClick={() => onApplyTextPreset(preset.style)}
                        className="rounded-md border border-primary/40 bg-primary/5 px-2 py-1 text-[11px] text-primary"
                      >
                        {preset.name}
                      </button>
                    ))}
                  </div>
                }
              />

              <DetailCollapsibleRow
                open={Boolean(detailRows["text-fill"])}
                label="填充"
                onToggle={() => toggleRow("text-fill")}
                body={
                  <DetailColorField
                    value={element.color || TEXT_COLOR}
                    onChange={(next) => onUpdateElement(element.id, { color: next })}
                  />
                }
              />
              <DetailCollapsibleRow
                open={Boolean(detailRows["text-stroke"])}
                label="描边"
                onToggle={() => toggleRow("text-stroke")}
                body={<p className="text-[11px] text-neutral-400">暂未设置</p>}
              />
              <DetailCollapsibleRow
                open={Boolean(detailRows["text-shadow"])}
                label="阴影"
                onToggle={() => toggleRow("text-shadow")}
                body={<p className="text-[11px] text-neutral-400">暂未设置</p>}
              />
              <DetailCollapsibleRow
                open={Boolean(detailRows["text-background"])}
                label="背景"
                onToggle={() => toggleRow("text-background")}
                body={<p className="text-[11px] text-neutral-400">暂未设置</p>}
              />
              <DetailCollapsibleRow
                open={Boolean(detailRows["text-glow"])}
                label="发光"
                onToggle={() => toggleRow("text-glow")}
                body={<p className="text-[11px] text-neutral-400">暂未设置</p>}
              />
            </div>
          </div>
        ) : element.type === "image" ? (
          <div className="space-y-3">
            <p className="text-[13px] font-semibold text-neutral-900">风格</p>
            {opacityControl}
          </div>
        ) : (
          <div className="space-y-3">
            <p className="text-[13px] font-semibold text-neutral-900">风格</p>
            {opacityControl}

            <DetailCollapsibleRow
              open={Boolean(detailRows["shape-fill"])}
              label="填充颜色"
              onToggle={() => toggleRow("shape-fill")}
              body={
                <div className="space-y-2">
                  <DetailColorField
                    value={element.fillColor || "#ffffff"}
                    onChange={(next) => onUpdateElement(element.id, { fillColor: next })}
                  />
                  <button
                    type="button"
                    onClick={() => onUpdateElement(element.id, { fillColor: undefined })}
                    className="text-[11px] text-neutral-500 transition-colors hover:text-neutral-900"
                  >
                    清除填充
                  </button>
                </div>
              }
            />

            <DetailCollapsibleRow
              open={Boolean(detailRows["shape-stroke"])}
              label="描边"
              onToggle={() => toggleRow("shape-stroke")}
              body={
                <div className="space-y-4">
                  <DetailColorField
                    value={strokeColor}
                    onChange={(next) => onUpdateElement(element.id, { strokeColor: next })}
                  />

                  <div className="flex items-center justify-between px-1">
                    {(
                      [
                        { value: "solid" as const, label: "实线" },
                        { value: "dashed" as const, label: "虚线" },
                        { value: "dotted" as const, label: "点线" },
                        { value: "dotted-large" as const, label: "大点线" },
                      ]
                    ).map((option) => {
                      const active = dashStyle === option.value
                      return (
                        <IconTipButton
                          key={option.value}
                          label={option.label}
                          ariaPressed={active}
                          onClick={() => onUpdateElement(element.id, { dashStyle: option.value })}
                          className={cn(
                            "flex size-10 items-center justify-center rounded-full transition-colors",
                            active ? "bg-sky-100 text-neutral-900" : "text-neutral-400 hover:bg-neutral-100",
                          )}
                        >
                          <span
                            className={cn(
                              "block w-5 border-t-2 border-current",
                              option.value === "dashed" && "border-dashed",
                              option.value === "dotted" && "border-dotted",
                              option.value === "dotted-large" && "border-dotted border-t-4",
                            )}
                          />
                        </IconTipButton>
                      )
                    })}
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs text-neutral-500">圆角半径</span>
                      <span className="w-14 rounded-lg bg-[#f2f3f6] px-2 py-1 text-right text-xs tabular-nums text-neutral-800">
                        {cornerRadius}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={50}
                      step={1}
                      value={cornerRadius}
                      aria-label="圆角半径"
                      disabled={element.shapeKind !== "rect"}
                      onChange={(event) => onUpdateElement(element.id, { cornerRadius: Number(event.target.value) })}
                      className="h-1.5 w-full cursor-pointer accent-neutral-900 disabled:opacity-40"
                    />
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="text-xs text-neutral-500">描边宽度</span>
                      <span className="w-14 rounded-lg bg-[#f2f3f6] px-2 py-1 text-right text-xs tabular-nums text-neutral-800">
                        {strokePx}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={1}
                      max={20}
                      step={1}
                      value={strokePx}
                      aria-label="描边宽度"
                      onChange={(event) =>
                        onUpdateElement(element.id, { strokeWidth: Number(event.target.value) / TOOL_WIDTH_PX_PER_PERCENT })
                      }
                      className="h-1.5 w-full cursor-pointer accent-neutral-900"
                    />
                  </div>
                </div>
              }
            />
          </div>
        )}
      </div>
    </div>
  )
}

/**
 * 组合设置详情：对整组生效的整体缩放 / 不透明度 / 锁定 / 拆散。
 */
export function GroupDetailPanel({
  group,
  groupScaleValue,
  onBack,
  onCloseRail,
  onApplyGroupScale,
  onApplyGroupOpacity,
  onToggleGroupLock,
  onUngroupSelection,
}: {
  group: { id: string; elements: PdfWatermarkElement[] }
  groupScaleValue: number
  onBack: () => void
  onCloseRail: () => void
  onApplyGroupScale: (next: number) => void
  onApplyGroupOpacity: (value: number) => void
  onToggleGroupLock: (group: { elements: PdfWatermarkElement[] }) => void
  onUngroupSelection: (ids: string[]) => void
}) {
  const groupIds = group.elements.map((element) => element.id)
  const allLocked = group.elements.every((element) => Boolean(element.locked))
  const averageOpacity = Math.round(
    group.elements.reduce((sum, element) => sum + clampNumber(element.opacity, 0, 100, 100), 0) /
      group.elements.length,
  )

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="flex h-11 shrink-0 items-center gap-2 border-b border-neutral-100 px-3">
        <IconTipButton
          label="返回图层"
          onClick={onBack}
          className="flex size-8 items-center justify-center rounded-lg text-neutral-700 transition-colors hover:bg-neutral-100"
        >
          <ChevronLeft className="size-4" />
        </IconTipButton>
        <span className="flex size-7 shrink-0 items-center justify-center rounded-md bg-[#f2f3f6] text-neutral-700">
          <Layers className="size-4" />
        </span>
        <span className="truncate text-sm font-semibold text-neutral-900">Group</span>
        <IconTipButton
          label="收起面板"
          onClick={onCloseRail}
          className="ml-auto flex size-8 items-center justify-center rounded-lg text-neutral-500 transition-colors hover:bg-neutral-100 hover:text-neutral-900"
        >
          <PanelRightClose className="size-4" />
        </IconTipButton>
      </div>

      <div className="scrollbar-none min-h-0 flex-1 space-y-5 overflow-y-auto px-4 pb-8 pt-4">
        <p className="text-[11px] leading-relaxed text-neutral-400">
          组合内共 {group.elements.length} 个元素，以下调整会同时作用于全部成员。
        </p>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="text-xs text-neutral-500">整体缩放</span>
            <span className="w-14 rounded-lg bg-[#f2f3f6] px-2 py-1 text-right text-xs tabular-nums text-neutral-800">
              {Math.round(groupScaleValue * 100)}%
            </span>
          </div>
          <input
            type="range"
            min={10}
            max={300}
            step={1}
            value={Math.round(groupScaleValue * 100)}
            aria-label="组合整体缩放"
            onChange={(event) => onApplyGroupScale(Number(event.target.value) / 100)}
            className="h-1.5 w-full cursor-pointer accent-neutral-900"
          />
        </div>

        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="text-xs text-neutral-500">不透明度</span>
            <span className="w-14 rounded-lg bg-[#f2f3f6] px-2 py-1 text-right text-xs tabular-nums text-neutral-800">
              {averageOpacity}%
            </span>
          </div>
          <input
            type="range"
            min={0}
            max={100}
            step={1}
            value={averageOpacity}
            aria-label="组合不透明度"
            onChange={(event) => onApplyGroupOpacity(Number(event.target.value))}
            className="h-1.5 w-full cursor-pointer accent-neutral-900"
          />
        </div>

        <div className="flex items-center justify-between rounded-lg bg-neutral-50 px-3 py-2">
          <div className="min-w-0">
            <p className="text-xs font-medium text-neutral-800">锁定图层</p>
            <p className="text-[11px] text-neutral-400">锁定后无法在画布上选中或拖动</p>
          </div>
          <Toggle checked={allLocked} onChange={() => onToggleGroupLock(group)} label="锁定组合" />
        </div>

        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-8 w-full text-xs"
          onClick={() => {
            onUngroupSelection(groupIds)
            onBack()
          }}
        >
          <Ungroup />
          取消组合
        </Button>
      </div>
    </div>
  )
}
