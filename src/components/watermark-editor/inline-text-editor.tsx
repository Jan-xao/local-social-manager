import type {
  Dispatch,
  FocusEvent as ReactFocusEvent,
  MutableRefObject,
  RefObject,
  SetStateAction,
} from "react"
import { AlignCenter, AlignLeft, AlignRight, Check, ChevronDown, SlidersHorizontal } from "lucide-react"

import { cn } from "@/lib/utils"
import type { PdfWatermarkElement } from "@/types/desktop"
import { CAPSULE_SPACING_CLASS, FONT_FAMILY, FONT_FAMILY_OPTIONS, TEXT_SIZE_PX_OPTIONS } from "./constants"
import type { TextDraft } from "./types"

const TEXT_ALIGN_OPTIONS = [
  { value: "left" as const, label: "左对齐", icon: AlignLeft },
  { value: "center" as const, label: "居中", icon: AlignCenter },
  { value: "right" as const, label: "右对齐", icon: AlignRight },
]

interface InlineTextEditorProps {
  textDraft: TextDraft
  textDraftElement: PdfWatermarkElement | null
  textEditorLeft: number
  textEditorTop: number
  textEditorBoxWidth: number
  textEditorBoxHeight: number
  textEditorTransform?: string
  textDraftSizePx: number
  textDraftSizePxRounded: number
  textDraftLineHeight: number
  textDraftTextShadow: string
  textDraftOpacity: number
  zoom: number
  canvasWidth: number
  editorBarAnchor: { centerX: number; topOffset: number }
  textInputRef: RefObject<HTMLTextAreaElement | null>
  editorToolbarRef: RefObject<HTMLDivElement | null>
  editorPointerDownRef: MutableRefObject<boolean>
  textFontMenuOpen: boolean
  setTextFontMenuOpen: Dispatch<SetStateAction<boolean>>
  textAlignMenuOpen: boolean
  setTextAlignMenuOpen: Dispatch<SetStateAction<boolean>>
  setTextDraft: Dispatch<SetStateAction<TextDraft | null>>
  onBlur: (event: ReactFocusEvent<HTMLTextAreaElement>) => void
  onOpenMoreStyles: () => void
}

/**
 * 行内文字输入框 + 浮动格式工具条（字体、字号、颜色、对齐、更多样式）。
 */
export function InlineTextEditor({
  textDraft,
  textDraftElement,
  textEditorLeft,
  textEditorTop,
  textEditorBoxWidth,
  textEditorBoxHeight,
  textEditorTransform,
  textDraftSizePx,
  textDraftSizePxRounded,
  textDraftLineHeight,
  textDraftTextShadow,
  textDraftOpacity,
  zoom,
  canvasWidth,
  editorBarAnchor,
  textInputRef,
  editorToolbarRef,
  editorPointerDownRef,
  textFontMenuOpen,
  setTextFontMenuOpen,
  textAlignMenuOpen,
  setTextAlignMenuOpen,
  setTextDraft,
  onBlur,
  onOpenMoreStyles,
}: InlineTextEditorProps) {
  return (
    <div
      data-text-editor
      className="absolute z-40"
      style={{
        left: textEditorLeft * zoom,
        top: textEditorTop * zoom,
        // 固定容器尺寸：输入框与工具条共用同一套定位基准，尺寸不随内容行盒抖动
        width: textEditorBoxWidth * zoom,
        height: textEditorBoxHeight * zoom,
      }}
      // 阻止冒泡：编辑文字时不要触发画布的选择/绘制逻辑
      onPointerDown={(event) => {
        event.stopPropagation()
        // 标记「本次失焦来自编辑器内部操作」，避免点工具条时触发保存
        editorPointerDownRef.current = true
        window.setTimeout(() => {
          editorPointerDownRef.current = false
        }, 0)
      }}
    >
      {/* 输入框：蓝色选框 + 四角手柄，宽度贴合内容、高度按行数展开 */}
      <div
        // 用 block 而非 inline-block：避免内联块行盒撑高外层容器，
        // 否则工具条的定位基准会比输入框多出一截，胶囊整体上移
        className="relative block"
        style={{
          width: textEditorBoxWidth * zoom,
          height: textEditorBoxHeight * zoom,
          // 用 outline 而非 border 画选框：outline 不占内部空间，
          // 输入文字的原点与落笔后元素的文字原点完全重合，不会偏移 1px
          outline: "1px solid #38a3ff",
          // 编辑已有元素时输入框跟随元素的旋转与缩放，文字朝向与最终渲染一致
          transform: textEditorTransform,
          transformOrigin: "center",
        }}
      >
        <textarea
          ref={textInputRef}
          value={textDraft.value}
          placeholder="添加正文"
          aria-label="输入文字内容"
          wrap="off"
          onChange={(event) => setTextDraft((draft) => (draft ? { ...draft, value: event.target.value } : draft))}
          // 失去焦点即自动保存；回车保持 textarea 默认的换行行为
          onBlur={onBlur}
          className="h-full w-full resize-none overflow-hidden bg-transparent px-0 placeholder:text-neutral-400 focus:outline-none"
          style={{
            fontFamily: textDraft.fontFamily,
            fontSize: textDraftSizePx * zoom,
            // 以下样式与画布绘制文字保持一致，保证「编辑态 = 最终效果」
            fontWeight: textDraftElement?.fontWeight ?? 600,
            fontStyle: textDraftElement?.italic ? "italic" : "normal",
            textDecorationLine:
              [textDraftElement?.underline ? "underline" : "", textDraftElement?.strike ? "line-through" : ""]
                .filter(Boolean)
                .join(" ") || "none",
            letterSpacing: `${((textDraftSizePx * (Number(textDraftElement?.letterSpacing) || 0)) / 100) * zoom}px`,
            textTransform: textDraftElement?.textCase === "upper" ? "uppercase" : "none",
            lineHeight: textDraftLineHeight,
            color: textDraft.color,
            textAlign: textDraft.align,
            textShadow: textDraftTextShadow,
            opacity: textDraftOpacity,
          }}
        />
        {/* 四角选择手柄：纯装饰，呼应设计稿的选中态 */}
        {["-left-1 -top-1", "-right-1 -top-1", "-left-1 -bottom-1", "-right-1 -bottom-1"].map((position) => (
          <span
            key={position}
            aria-hidden="true"
            className={cn("pointer-events-none absolute size-1.5 border border-[#38a3ff] bg-white", position)}
          />
        ))}
      </div>

      {/* 格式工具条：字体、字号、颜色、对齐、完成；位置使用防抖锚点，避免输入时频繁跳动 */}
      <div
        ref={editorToolbarRef}
        className={cn(
          "absolute flex w-max items-center rounded-full border border-black/10 bg-white/95 shadow-lg backdrop-blur",
          CAPSULE_SPACING_CLASS,
        )}
        style={{
          left: (editorBarAnchor.centerX - textEditorLeft) * zoom,
          top: editorBarAnchor.topOffset,
          transform: "translateX(-50%)",
        }}
        onPointerDown={(event) => event.stopPropagation()}
      >
        {/* 字体：自定义下拉，每个字体名按自身字体渲染 */}
        <div className="relative" data-text-font-trigger>
          <button
            type="button"
            aria-haspopup="listbox"
            aria-expanded={textFontMenuOpen}
            aria-label="字体"
            onClick={() => setTextFontMenuOpen((value) => !value)}
            className="flex w-[92px] shrink-0 items-center justify-between gap-0.5 rounded-full px-1.5 py-0.5 text-[11px] transition-colors hover:bg-muted"
          >
            <span className="min-w-0 flex-1 truncate" style={{ fontFamily: textDraft.fontFamily }}>
              {textDraft.fontFamily === FONT_FAMILY
                ? "默认"
                : FONT_FAMILY_OPTIONS.find((option) => option.value === textDraft.fontFamily)?.label ?? "默认"}
            </span>
            <ChevronDown
              className={cn("size-3 text-muted-foreground transition-transform", textFontMenuOpen && "rotate-180")}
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
                const selected = option.value === textDraft.fontFamily
                return (
                  <button
                    key={option.value}
                    type="button"
                    role="option"
                    aria-selected={selected}
                    onClick={() => {
                      setTextDraft((draft) => (draft ? { ...draft, fontFamily: option.value } : draft))
                      setTextFontMenuOpen(false)
                      window.setTimeout(() => textInputRef.current?.focus(), 0)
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
        {/* 字号：按基准画布像素展示，内部仍存页面宽度百分比 */}
        <label className="relative flex items-center">
          <select
            value={String(textDraftSizePxRounded)}
            aria-label="字号"
            onChange={(event) => {
              const px = Number(event.target.value)
              if (!Number.isFinite(px) || px <= 0) return
              setTextDraft((draft) => (draft ? { ...draft, sizePercent: (px / canvasWidth) * 100 } : draft))
            }}
            className="appearance-none bg-transparent py-0.5 pl-1 pr-3.5 text-[11px] tabular-nums outline-none"
          >
            {TEXT_SIZE_PX_OPTIONS.map((px) => (
              <option key={px} value={px}>
                {px}
              </option>
            ))}
            {TEXT_SIZE_PX_OPTIONS.includes(textDraftSizePxRounded) ? null : (
              <option value={textDraftSizePxRounded}>{textDraftSizePxRounded}</option>
            )}
          </select>
          <ChevronDown className="pointer-events-none absolute right-0.5 size-2.5 text-muted-foreground" />
        </label>
        {/* 文字颜色：A + 下划线色块作为取色入口 */}
        <label
          className="relative flex size-6 cursor-pointer items-center justify-center rounded-full transition-colors hover:bg-muted"
          title="文字颜色"
        >
          <span className="text-xs font-semibold leading-none" style={{ color: textDraft.color }}>
            A
          </span>
          <span className="absolute bottom-0.5 h-0.5 w-3 rounded-sm" style={{ background: textDraft.color }} />
          <input
            type="color"
            value={textDraft.color}
            aria-label="文字颜色"
            onChange={(event) => setTextDraft((draft) => (draft ? { ...draft, color: event.target.value } : draft))}
            className="absolute inset-0 size-full cursor-pointer opacity-0"
          />
        </label>
        {/* 对齐：点击展开左/中/右三个选项 */}
        <div className="relative">
          <button
            type="button"
            aria-label="文字对齐"
            aria-expanded={textAlignMenuOpen}
            onClick={() => setTextAlignMenuOpen((value) => !value)}
            className="flex size-6 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            {(() => {
              const Icon = TEXT_ALIGN_OPTIONS.find((option) => option.value === textDraft.align)?.icon ?? AlignLeft
              return <Icon className="size-3.5" />
            })()}
          </button>
          {textAlignMenuOpen ? (
            <div
              className={cn(
                "absolute bottom-full left-1/2 z-50 mb-1.5 flex -translate-x-1/2 items-center rounded-full border border-black/10 bg-white shadow-xl",
                CAPSULE_SPACING_CLASS,
              )}
            >
              {TEXT_ALIGN_OPTIONS.map((option) => {
                const Icon = option.icon
                const active = textDraft.align === option.value
                return (
                  <button
                    key={option.value}
                    type="button"
                    aria-label={option.label}
                    aria-pressed={active}
                    onClick={() => {
                      setTextDraft((draft) => (draft ? { ...draft, align: option.value } : draft))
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
          onClick={onOpenMoreStyles}
          className="flex size-6 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
        >
          <SlidersHorizontal className="size-3.5" />
        </button>
      </div>
    </div>
  )
}
