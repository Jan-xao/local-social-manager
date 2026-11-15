import type { Dispatch, RefObject, SetStateAction } from "react"
import { createPortal } from "react-dom"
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
  Check,
  ChevronDown,
  FileImage,
  ImagePlus,
  Info,
  Layers,
  SlidersHorizontal,
  Ungroup,
} from "lucide-react"

import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { cn } from "@/lib/utils"
import type { PdfWatermarkElement } from "@/types/desktop"
import {
  CAPSULE_SPACING_CLASS,
  DEFAULT_TOOL_COLOR,
  FONT_FAMILY,
  FONT_FAMILY_OPTIONS,
  STROKE_WIDTH_PERCENT,
  TEXT_COLOR,
  TEXT_SIZE_PX_OPTIONS,
  TOOL_WIDTH_PX_PER_PERCENT,
} from "./constants"
import { DownloadControl, StrokeWidthControl } from "./controls"
import type { ImageDownloadFormat, RailView } from "./types"
import { layerDisplayName } from "./utils"

const TEXT_ALIGN_OPTIONS = [
  { value: "left" as const, label: "左对齐", icon: AlignLeft },
  { value: "center" as const, label: "居中", icon: AlignCenter },
  { value: "right" as const, label: "右对齐", icon: AlignRight },
]

interface SelectionFloatingToolbarProps {
  menuHost: HTMLElement | null
  draggingCanvas: boolean
  selectedTextElement: PdfWatermarkElement | null
  selectedStyleElement: PdfWatermarkElement | null
  selectedGroupElements: PdfWatermarkElement[] | null
  selectedMultiElements: PdfWatermarkElement[] | null
  selectionInSingleGroup: boolean
  selectionToolbarRef: RefObject<HTMLDivElement | null>
  selectionToolbarPos: { left: number; top: number } | null
  canvasWidth: number
  textFontMenuOpen: boolean
  setTextFontMenuOpen: Dispatch<SetStateAction<boolean>>
  textAlignMenuOpen: boolean
  setTextAlignMenuOpen: Dispatch<SetStateAction<boolean>>
  multiAlignMenuOpen: boolean
  setMultiAlignMenuOpen: Dispatch<SetStateAction<boolean>>
  railView: RailView
  layerDetailId: string | null
  watermarkImages: Map<string, HTMLImageElement>
  getGroupFrame: (ids: string[]) => { width: number; height: number } | null
  updateElement: (id: string, patch: Partial<PdfWatermarkElement>) => void
  onCloseRailPanel: () => void
  onSelectIds: (ids: string[]) => void
  onOpenLayerDetail: (element: PdfWatermarkElement) => void
  onReplaceSelectedImage: () => void
  onGroupSelection: (ids: string[]) => void
  onUngroupSelection: (ids: string[]) => void
  onAlignSelection: (mode: "left" | "hcenter" | "right" | "top" | "vcenter" | "bottom") => void
  onDownloadSelectionAsPng: (ids: string[]) => void
  onDownloadSelectedImage: (element: PdfWatermarkElement) => void
  imageDownloadMenuOpen: boolean
  setImageDownloadMenuOpen: (open: boolean) => void
  imageDownloadFormat: ImageDownloadFormat
  setImageDownloadFormat: (format: ImageDownloadFormat) => void
  imageDownloadScale: number
  setImageDownloadScale: (scale: number) => void
  imageDownloadCompress: boolean
  setImageDownloadCompress: (compress: boolean) => void
}

/**
 * 选中元素浮动工具栏（文字胶囊 & 图片/画笔/形状/多选/组合胶囊），通过 Portal 挂载到弹窗内容区。
 */
export function SelectionFloatingToolbar({
  menuHost,
  draggingCanvas,
  selectedTextElement,
  selectedStyleElement,
  selectedGroupElements,
  selectedMultiElements,
  selectionInSingleGroup,
  selectionToolbarRef,
  selectionToolbarPos,
  canvasWidth,
  textFontMenuOpen,
  setTextFontMenuOpen,
  textAlignMenuOpen,
  setTextAlignMenuOpen,
  multiAlignMenuOpen,
  setMultiAlignMenuOpen,
  railView,
  layerDetailId,
  watermarkImages,
  getGroupFrame,
  updateElement,
  onCloseRailPanel,
  onSelectIds,
  onOpenLayerDetail,
  onReplaceSelectedImage,
  onGroupSelection,
  onUngroupSelection,
  onAlignSelection,
  onDownloadSelectionAsPng,
  onDownloadSelectedImage,
  imageDownloadMenuOpen,
  setImageDownloadMenuOpen,
  imageDownloadFormat,
  setImageDownloadFormat,
  imageDownloadScale,
  setImageDownloadScale,
  imageDownloadCompress,
  setImageDownloadCompress,
}: SelectionFloatingToolbarProps) {
  if (!menuHost || draggingCanvas) return null

  const downloadProps = {
    menuOpen: imageDownloadMenuOpen,
    onMenuOpenChange: setImageDownloadMenuOpen,
    format: imageDownloadFormat,
    onFormatChange: setImageDownloadFormat,
    scale: imageDownloadScale,
    onScaleChange: setImageDownloadScale,
    compress: imageDownloadCompress,
    onCompressChange: setImageDownloadCompress,
  }

  if (selectedTextElement) {
    const frame = getGroupFrame([selectedTextElement.id])
    return createPortal(
      <div
        ref={selectionToolbarRef}
        data-selection-text-toolbar
        role="toolbar"
        aria-label="文字格式"
        className={cn(
          "absolute z-[70] flex w-max items-center rounded-full border border-black/10 bg-white/95 shadow-lg backdrop-blur",
          CAPSULE_SPACING_CLASS,
        )}
        style={{
          left: selectionToolbarPos?.left ?? 0,
          top: selectionToolbarPos?.top ?? 0,
          visibility: selectionToolbarPos ? "visible" : "hidden",
        }}
        onPointerDown={(event) => event.stopPropagation()}
      >
        {/* 字体 */}
        <div className="relative" data-text-font-trigger>
          <button
            type="button"
            aria-haspopup="listbox"
            aria-expanded={textFontMenuOpen}
            aria-label="字体"
            onClick={() => setTextFontMenuOpen((value) => !value)}
            className="flex w-[92px] shrink-0 items-center justify-between gap-0.5 rounded-full px-1.5 py-0.5 text-[11px] transition-colors hover:bg-muted"
          >
            <span
              className="min-w-0 flex-1 truncate"
              style={{ fontFamily: selectedTextElement.fontFamily || FONT_FAMILY }}
            >
              {(selectedTextElement.fontFamily || FONT_FAMILY) === FONT_FAMILY
                ? "默认"
                : FONT_FAMILY_OPTIONS.find((option) => option.value === selectedTextElement.fontFamily)?.label ?? "默认"}
            </span>
            <ChevronDown
              className={cn("size-2.5 text-muted-foreground transition-transform", textFontMenuOpen && "rotate-180")}
            />
          </button>
          {textFontMenuOpen ? (
            <div
              data-text-font-menu
              role="listbox"
              aria-label="字体"
              className="absolute left-0 top-full z-50 mt-2 w-36 overflow-hidden rounded-xl border border-black/10 bg-white p-1 text-xs shadow-xl"
            >
              {FONT_FAMILY_OPTIONS.map((option) => {
                const selected = option.value === (selectedTextElement.fontFamily || FONT_FAMILY)
                return (
                  <button
                    key={option.value}
                    type="button"
                    role="option"
                    aria-selected={selected}
                    onClick={() => {
                      updateElement(selectedTextElement.id, { fontFamily: option.value })
                      setTextFontMenuOpen(false)
                    }}
                    className={cn(
                      "flex w-full items-center gap-1.5 rounded-lg px-2 py-1.5 text-left transition-colors",
                      selected ? "bg-primary/10 text-primary" : "text-foreground hover:bg-muted",
                    )}
                  >
                    <Check className={cn("size-3.5 shrink-0", selected ? "opacity-100" : "opacity-0")} />
                    <span style={{ fontFamily: option.value }}>
                      {option.value === FONT_FAMILY ? "默认" : option.label}
                    </span>
                  </button>
                )
              })}
            </div>
          ) : null}
        </div>
        {/* 字号 */}
        <label className="relative flex items-center">
          <select
            value={String(Math.round((canvasWidth * selectedTextElement.sizePercent) / 100))}
            aria-label="字号"
            onChange={(event) => {
              const px = Number(event.target.value)
              if (!Number.isFinite(px) || px <= 0) return
              updateElement(selectedTextElement.id, { sizePercent: (px / canvasWidth) * 100 })
            }}
            className="appearance-none bg-transparent py-0.5 pl-1 pr-3.5 text-[11px] tabular-nums outline-none"
          >
            {TEXT_SIZE_PX_OPTIONS.map((px) => (
              <option key={px} value={px}>
                {px}
              </option>
            ))}
            {TEXT_SIZE_PX_OPTIONS.includes(Math.round((canvasWidth * selectedTextElement.sizePercent) / 100)) ? null : (
              <option value={Math.round((canvasWidth * selectedTextElement.sizePercent) / 100)}>
                {Math.round((canvasWidth * selectedTextElement.sizePercent) / 100)}
              </option>
            )}
          </select>
          <ChevronDown className="pointer-events-none absolute right-0.5 size-2.5 text-muted-foreground" />
        </label>
        {/* 文字颜色 */}
        <label
          className="relative flex size-6 cursor-pointer items-center justify-center rounded-full transition-colors hover:bg-muted"
          title="文字颜色"
        >
          <span className="text-xs font-semibold leading-none" style={{ color: selectedTextElement.color || TEXT_COLOR }}>
            A
          </span>
          <span
            className="absolute bottom-0.5 h-0.5 w-3 rounded-sm"
            style={{ background: selectedTextElement.color || TEXT_COLOR }}
          />
          <input
            type="color"
            value={selectedTextElement.color || TEXT_COLOR}
            aria-label="文字颜色"
            onChange={(event) => updateElement(selectedTextElement.id, { color: event.target.value })}
            className="absolute inset-0 size-full cursor-pointer opacity-0"
          />
        </label>
        {/* 对齐 */}
        <div className="relative">
          <button
            type="button"
            aria-label="文字对齐"
            aria-expanded={textAlignMenuOpen}
            onClick={() => setTextAlignMenuOpen((value) => !value)}
            className="flex size-6 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            {(() => {
              const currentAlign =
                selectedTextElement.align === "left" || selectedTextElement.align === "right"
                  ? selectedTextElement.align
                  : "center"
              const Icon = TEXT_ALIGN_OPTIONS.find((option) => option.value === currentAlign)?.icon ?? AlignCenter
              return <Icon className="size-3.5" />
            })()}
          </button>
          {textAlignMenuOpen ? (
            <div
              className={cn(
                "absolute left-1/2 top-full z-50 mt-1.5 flex -translate-x-1/2 items-center rounded-full border border-black/10 bg-white shadow-xl",
                CAPSULE_SPACING_CLASS,
              )}
            >
              {TEXT_ALIGN_OPTIONS.map((option) => {
                const Icon = option.icon
                const currentAlign =
                  selectedTextElement.align === "left" || selectedTextElement.align === "right"
                    ? selectedTextElement.align
                    : "center"
                const active = currentAlign === option.value
                return (
                  <button
                    key={option.value}
                    type="button"
                    aria-label={option.label}
                    aria-pressed={active}
                    onClick={() => {
                      updateElement(selectedTextElement.id, { align: option.value })
                      setTextAlignMenuOpen(false)
                    }}
                    className={cn(
                      "flex size-6 items-center justify-center rounded-full transition-colors",
                      active ? "bg-primary/10 text-primary" : "text-muted-foreground hover:bg-muted hover:text-foreground",
                    )}
                  >
                    <Icon className="size-3.5" />
                  </button>
                )
              })}
            </div>
          ) : null}
        </div>
        {/* 更多样式 */}
        <button
          type="button"
          aria-label="更多文字样式"
          title="更多文字样式"
          onClick={() => {
            setTextFontMenuOpen(false)
            setTextAlignMenuOpen(false)
            const id = selectedTextElement.id
            if (railView === "layers" && layerDetailId === id) {
              onCloseRailPanel()
              onSelectIds([id])
              return
            }
            onOpenLayerDetail(selectedTextElement)
          }}
          className="flex size-6 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        >
          <SlidersHorizontal className="size-3.5" />
        </button>
        {/* 下载 */}
        <DownloadControl
          baseWidth={Math.round((frame?.width ?? 1) + 16)}
          baseHeight={Math.round((frame?.height ?? 1) + 16)}
          onDownload={() => onDownloadSelectionAsPng([selectedTextElement.id])}
          {...downloadProps}
        />
      </div>,
      menuHost,
    )
  }

  if (selectedStyleElement || selectedGroupElements || selectedMultiElements) {
    return createPortal(
      <div
        ref={selectionToolbarRef}
        data-selection-element-toolbar
        role="toolbar"
        aria-label="元素编辑"
        className={cn(
          "absolute z-[70] flex w-max items-center rounded-full border border-black/10 bg-white/95 shadow-lg backdrop-blur",
          CAPSULE_SPACING_CLASS,
        )}
        style={{
          left: selectionToolbarPos?.left ?? 0,
          top: selectionToolbarPos?.top ?? 0,
          visibility: selectionToolbarPos ? "visible" : "hidden",
        }}
        onPointerDown={(event) => event.stopPropagation()}
      >
        {selectedStyleElement?.type === "image"
          ? (() => {
              const imagePath = selectedStyleElement.imagePath
              const imageName = layerDisplayName(selectedStyleElement)
              const decoded = imagePath ? watermarkImages.get(imagePath) : undefined
              const sizeLabel = decoded ? `${decoded.naturalWidth} × ${decoded.naturalHeight}` : "—"
              return (
                <div className="flex min-w-0 items-center gap-1">
                  <FileImage className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                  <span className="max-w-[96px] truncate text-[11px] text-neutral-700" title={imageName}>
                    {imageName}
                  </span>
                  <span className="shrink-0 text-[11px] tabular-nums text-neutral-400">{sizeLabel}</span>
                  <Popover>
                    <PopoverTrigger
                      render={
                        <button
                          type="button"
                          aria-label="图片信息"
                          title="图片信息"
                          className="flex size-6 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
                        />
                      }
                    >
                      <Info className="size-3.5" />
                    </PopoverTrigger>
                    <PopoverContent
                      align="start"
                      side="bottom"
                      sideOffset={8}
                      className="w-[240px] gap-0 rounded-xl border border-black/10 p-3 shadow-xl"
                    >
                      <div className="flex items-start justify-between gap-3 py-1 text-[11px]">
                        <span className="shrink-0 text-neutral-500">名称</span>
                        <span className="min-w-0 truncate text-right text-neutral-800" title={imageName}>
                          {imageName}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-3 py-1 text-[11px]">
                        <span className="shrink-0 text-neutral-500">尺寸</span>
                        <span className="tabular-nums text-neutral-800">{sizeLabel}</span>
                      </div>
                    </PopoverContent>
                  </Popover>
                  <span aria-hidden="true" className="mx-0.5 h-4 w-px shrink-0 bg-black/10" />
                </div>
              )
            })()
          : null}

        {selectedStyleElement ? (
          selectedStyleElement.type === "image" ? (
            <button
              type="button"
              aria-label="更换图片"
              title="更换图片"
              onClick={onReplaceSelectedImage}
              className="flex size-6 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
            >
              <ImagePlus className="size-3.5" />
            </button>
          ) : (
            <>
              <label
                className="relative flex size-6 cursor-pointer items-center justify-center rounded-full transition-colors hover:bg-muted"
                title="描边颜色"
              >
                <span
                  className="size-4 rounded-full border border-black/10"
                  style={{ backgroundColor: selectedStyleElement.strokeColor || DEFAULT_TOOL_COLOR }}
                />
                <input
                  type="color"
                  value={selectedStyleElement.strokeColor || DEFAULT_TOOL_COLOR}
                  aria-label="描边颜色"
                  onChange={(event) => updateElement(selectedStyleElement.id, { strokeColor: event.target.value })}
                  className="absolute inset-0 size-full cursor-pointer opacity-0"
                />
              </label>
              <StrokeWidthControl
                value={Math.round(
                  (Number(selectedStyleElement.strokeWidth) || STROKE_WIDTH_PERCENT) * TOOL_WIDTH_PX_PER_PERCENT,
                )}
                onChange={(px) => updateElement(selectedStyleElement.id, { strokeWidth: px / TOOL_WIDTH_PX_PER_PERCENT })}
              />
            </>
          )
        ) : null}

        {selectedGroupElements || selectedMultiElements
          ? (() => {
              const groupOrMulti = selectedGroupElements ?? selectedMultiElements ?? []
              const targetIds = groupOrMulti.map((element) => element.id)
              const frame = getGroupFrame(targetIds)
              return (
                <>
                  <button
                    type="button"
                    aria-label={selectionInSingleGroup ? "取消组合" : "组合"}
                    title={selectionInSingleGroup ? "取消组合（⇧⌘G）" : "组合（⌘G）"}
                    onClick={() =>
                      selectionInSingleGroup ? onUngroupSelection(targetIds) : onGroupSelection(targetIds)
                    }
                    className="flex h-6 items-center gap-1 rounded-full px-1.5 text-[11px] text-neutral-700 transition-colors hover:bg-muted"
                  >
                    {selectionInSingleGroup ? <Ungroup className="size-3.5" /> : <Layers className="size-3.5" />}
                    {selectionInSingleGroup ? "取消组合" : "组合"}
                  </button>
                  <span aria-hidden="true" className="mx-0.5 h-4 w-px bg-black/10" />
                  <div className="relative">
                    <button
                      type="button"
                      aria-label="对齐"
                      title="对齐"
                      aria-expanded={multiAlignMenuOpen}
                      onClick={() => setMultiAlignMenuOpen((value) => !value)}
                      className="flex h-6 items-center gap-0.5 rounded-full px-1.5 text-neutral-700 transition-colors hover:bg-muted"
                    >
                      <AlignCenter className="size-3.5" />
                      <ChevronDown
                        className={cn(
                          "size-2.5 text-muted-foreground transition-transform",
                          multiAlignMenuOpen && "rotate-180",
                        )}
                      />
                    </button>
                    {multiAlignMenuOpen ? (
                      <div className="absolute left-1/2 top-full z-[90] mt-1.5 w-32 -translate-x-1/2 overflow-hidden rounded-lg border border-black/10 bg-white p-0.5 text-[11px] shadow-xl">
                        {(
                          [
                            { value: "left" as const, label: "左对齐", icon: AlignStartVertical },
                            { value: "hcenter" as const, label: "水平居中", icon: AlignCenterVertical },
                            { value: "right" as const, label: "右对齐", icon: AlignEndVertical },
                            { value: "top" as const, label: "顶部对齐", icon: AlignStartHorizontal },
                            { value: "vcenter" as const, label: "垂直居中", icon: AlignCenterHorizontal },
                            { value: "bottom" as const, label: "底部对齐", icon: AlignEndHorizontal },
                          ] as const
                        ).map((option) => {
                          const Icon = option.icon
                          return (
                            <button
                              key={option.value}
                              type="button"
                              onClick={() => {
                                onAlignSelection(option.value)
                                setMultiAlignMenuOpen(false)
                              }}
                              className="flex w-full items-center gap-1.5 rounded-md px-1.5 py-1 text-left transition-colors hover:bg-muted"
                            >
                              <Icon className="size-3 shrink-0 text-muted-foreground" />
                              <span className="flex-1">{option.label}</span>
                            </button>
                          )
                        })}
                      </div>
                    ) : null}
                  </div>
                  <span aria-hidden="true" className="mx-0.5 h-4 w-px bg-black/10" />
                  <DownloadControl
                    baseWidth={Math.round((frame?.width ?? 1) + 16)}
                    baseHeight={Math.round((frame?.height ?? 1) + 16)}
                    onDownload={() => onDownloadSelectionAsPng(targetIds)}
                    {...downloadProps}
                  />
                </>
              )
            })()
          : null}

        {selectedStyleElement ? (
          <button
            type="button"
            aria-label="更多样式"
            title="更多样式"
            onClick={() => {
              const id = selectedStyleElement.id
              if (railView === "layers" && layerDetailId === id) {
                onCloseRailPanel()
                onSelectIds([id])
                return
              }
              onOpenLayerDetail(selectedStyleElement)
            }}
            className="flex size-6 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            <SlidersHorizontal className="size-3.5" />
          </button>
        ) : null}

        {selectedStyleElement && selectedStyleElement.type !== "image"
          ? (() => {
              const frame = getGroupFrame([selectedStyleElement.id])
              return (
                <DownloadControl
                  baseWidth={Math.round((frame?.width ?? 1) + 16)}
                  baseHeight={Math.round((frame?.height ?? 1) + 16)}
                  onDownload={() => onDownloadSelectionAsPng([selectedStyleElement.id])}
                  {...downloadProps}
                />
              )
            })()
          : null}

        {selectedStyleElement?.type === "image" ? (
          <DownloadControl
            baseWidth={
              (selectedStyleElement.imagePath
                ? watermarkImages.get(selectedStyleElement.imagePath)?.naturalWidth
                : 0) ?? 0
            }
            baseHeight={
              (selectedStyleElement.imagePath
                ? watermarkImages.get(selectedStyleElement.imagePath)?.naturalHeight
                : 0) ?? 0
            }
            disabled={!selectedStyleElement.imagePath}
            onDownload={() => onDownloadSelectedImage(selectedStyleElement)}
            {...downloadProps}
          />
        ) : null}
      </div>,
      menuHost,
    )
  }

  return null
}
