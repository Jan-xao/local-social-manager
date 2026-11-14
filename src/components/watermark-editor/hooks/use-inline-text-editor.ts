import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type Dispatch,
  type FocusEvent as ReactFocusEvent,
  type RefObject,
  type SetStateAction,
} from "react"

import {
  computeTextPlacement,
  countTextLines,
  hasSavableText,
  normalizeTextDraftValue,
  shouldSaveOnTextBlur,
} from "@/lib/text-editing"
import type { PdfWatermarkElement, PdfWatermarkSettings } from "@/types/desktop"
import {
  DEFAULT_TEXT_SIZE_PX,
  PREVIEW_PX_PER_INCH,
  TEXT_SHADOW_BLUR_INCH,
  TEXT_SHADOW_COLOR,
  TEXT_TOOLBAR_GAP,
} from "../constants"
import type { EditorTool, TextDraft } from "../types"
import { clampNumber } from "../math"
import { createTextElement, measureTextBlock } from "../utils"

interface UseInlineTextEditorOptions {
  draft: PdfWatermarkSettings
  setDraft: Dispatch<SetStateAction<PdfWatermarkSettings>>
  setSelectedIds: Dispatch<SetStateAction<string[]>>
  updateElement: (id: string, patch: Partial<PdfWatermarkElement>) => void
  canvasRef: RefObject<HTMLCanvasElement | null>
  canvasWidth: number
  canvasHeight: number
  zoom: number
  activePagePath: string
  activeToolRef: RefObject<EditorTool>
  setActiveTool: (tool: EditorTool) => void
  setCursor: (cursor: string) => void
}

/**
 * 行内文字编辑器 Hook：
 * 管理文字草稿创建/双击编辑、失焦自动保存、字体/对齐下拉菜单关闭及工具条防裁切锚点定位。
 */
export function useInlineTextEditor({
  draft,
  setDraft,
  setSelectedIds,
  updateElement,
  canvasRef,
  canvasWidth,
  canvasHeight,
  zoom,
  activePagePath,
  activeToolRef,
  setActiveTool,
  setCursor,
}: UseInlineTextEditorOptions) {
  const [textDraft, setTextDraft] = useState<TextDraft | null>(null)
  const textDraftRef = useRef<TextDraft | null>(null)
  textDraftRef.current = textDraft
  const [textAlignMenuOpen, setTextAlignMenuOpen] = useState(false)
  const [textFontMenuOpen, setTextFontMenuOpen] = useState(false)
  const suppressTextClickRef = useRef(false)
  const editorPointerDownRef = useRef(false)
  const textInputRef = useRef<HTMLTextAreaElement | null>(null)
  const editorToolbarRef = useRef<HTMLDivElement | null>(null)
  const [editorBarAnchorState, setEditorBarAnchorState] = useState<{
    centerX: number
    topOffset: number
  } | null>(null)

  function cancelTextDraft() {
    textDraftRef.current = null
    setTextDraft(null)
    setTextAlignMenuOpen(false)
    setTextFontMenuOpen(false)
  }

  function commitTextDraft(): PdfWatermarkElement | null {
    const current = textDraftRef.current
    if (!current) return null
    textDraftRef.current = null
    setTextDraft(null)
    setTextAlignMenuOpen(false)
    setTextFontMenuOpen(false)
    const text = normalizeTextDraftValue(current.value)
    if (!hasSavableText(text)) return null
    if (current.elementId) {
      updateElement(current.elementId, {
        text,
        fontFamily: current.fontFamily,
        sizePercent: current.sizePercent,
        color: current.color,
        align: current.align,
      })
      return null
    }
    const sizePx = (canvasWidth * current.sizePercent) / 100
    const measured = measureTextBlock(text, current.fontFamily, 600, sizePx)
    const placement = computeTextPlacement({
      clickX: current.x,
      clickY: current.y,
      textWidth: measured.width,
      textHeight: measured.height,
      pageWidth: canvasWidth,
      pageHeight: canvasHeight,
    })
    const element: PdfWatermarkElement = {
      ...createTextElement("pages", activePagePath),
      text,
      fontFamily: current.fontFamily,
      fontWeight: 600,
      italic: false,
      underline: false,
      strike: false,
      color: current.color,
      align: current.align,
      sizePercent: current.sizePercent,
      opacity: 100,
      xPercent: placement.xPercent,
      yPercent: placement.yPercent,
    }
    setDraft((previous) => ({ ...previous, elements: [...previous.elements, element] }))
    setSelectedIds([])
    return element
  }

  function saveTextDraft() {
    const current = textDraftRef.current
    if (!current) return
    const nextText = normalizeTextDraftValue(current.value)
    if (!hasSavableText(nextText)) {
      if (current.elementId) {
        cancelTextDraft()
        return
      }
      cancelTextDraft()
      activeToolRef.current = "select"
      setActiveTool("select")
      setCursor("default")
      return
    }
    commitTextDraft()
    if (current.elementId) return
    activeToolRef.current = "select"
    setActiveTool("select")
    setCursor("default")
  }

  function handleTextDraftBlur(event: ReactFocusEvent<HTMLTextAreaElement>) {
    const next = event.relatedTarget as HTMLElement | null
    const focusStaysInEditor = Boolean(next?.closest("[data-text-editor]"))
    if (
      !shouldSaveOnTextBlur({
        pointerDownInsideEditor: editorPointerDownRef.current,
        focusStaysInEditor,
      })
    ) {
      return
    }
    saveTextDraft()
  }

  const saveTextDraftRef = useRef(saveTextDraft)
  saveTextDraftRef.current = saveTextDraft
  const cancelTextDraftRef = useRef(cancelTextDraft)
  cancelTextDraftRef.current = cancelTextDraft

  const textEditing = textDraft !== null

  useEffect(() => {
    if (!textEditing) return
    const timer = window.setTimeout(() => {
      const input = textInputRef.current
      input?.focus()
      if (input && textDraftRef.current?.elementId) {
        const end = input.value.length
        input.setSelectionRange(end, end)
      }
    }, 0)
    return () => window.clearTimeout(timer)
  }, [textEditing, textDraft?.elementId])

  useEffect(() => {
    if (!textEditing) return
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as HTMLElement | null
      if (target?.closest("[data-text-editor]")) return
      if (target?.closest("canvas")) return
      saveTextDraftRef.current()
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return
      event.preventDefault()
      event.stopPropagation()
      cancelTextDraftRef.current()
    }
    window.addEventListener("pointerdown", handlePointerDown, true)
    window.addEventListener("keydown", handleKeyDown, true)
    return () => {
      window.removeEventListener("pointerdown", handlePointerDown, true)
      window.removeEventListener("keydown", handleKeyDown, true)
    }
  }, [textEditing])

  useEffect(() => {
    if (!textFontMenuOpen) return
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as HTMLElement | null
      if (target?.closest("[data-text-font-menu]") || target?.closest("[data-text-font-trigger]")) return
      setTextFontMenuOpen(false)
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return
      event.preventDefault()
      event.stopPropagation()
      setTextFontMenuOpen(false)
    }
    window.addEventListener("pointerdown", handlePointerDown, true)
    window.addEventListener("keydown", handleKeyDown, true)
    return () => {
      window.removeEventListener("pointerdown", handlePointerDown, true)
      window.removeEventListener("keydown", handleKeyDown, true)
    }
  }, [textFontMenuOpen])

  useEffect(() => {
    if (!textAlignMenuOpen) return
    const handlePointerDown = (event: PointerEvent) => {
      const target = event.target as HTMLElement | null
      if (target?.closest("[data-text-align-menu]") || target?.closest("[data-text-align-trigger]")) return
      setTextAlignMenuOpen(false)
    }
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return
      event.preventDefault()
      event.stopPropagation()
      setTextAlignMenuOpen(false)
    }
    window.addEventListener("pointerdown", handlePointerDown, true)
    window.addEventListener("keydown", handleKeyDown, true)
    return () => {
      window.removeEventListener("pointerdown", handlePointerDown, true)
      window.removeEventListener("keydown", handleKeyDown, true)
    }
  }, [textAlignMenuOpen])

  // —— 行内文字编辑器派生尺寸 ——
  const textDraftElement = textDraft?.elementId
    ? draft.elements.find((element) => element.id === textDraft.elementId) ?? null
    : null
  const textDraftSizePx = textDraft ? (canvasWidth * textDraft.sizePercent) / 100 : DEFAULT_TEXT_SIZE_PX
  const textDraftSizePxRounded = Math.round((canvasWidth * (textDraft?.sizePercent ?? 0)) / 100)
  const textDraftMeasure = textDraft
    ? measureTextBlock(
        textDraft.value || "添加正文",
        textDraft.fontFamily,
        textDraftElement?.fontWeight ?? 600,
        textDraftSizePx,
        { italic: textDraftElement?.italic, letterSpacing: textDraftElement?.letterSpacing },
      )
    : { width: 0, height: 0 }
  const textDraftLineHeight = 1.2 + Math.max(0, Number(textDraftElement?.lineHeight) || 0) / 100
  const textDraftLineCount = textDraft ? countTextLines(textDraft.value) : 1
  const textEditorBoxWidth = textDraftElement
    ? textDraft?.value
      ? Math.max(1, textDraftMeasure.width)
      : textDraftSizePx * 2
    : textDraft?.value
      ? Math.max(textDraftSizePx, textDraftMeasure.width + 2)
      : Math.max(textDraftSizePx * 2, 60)
  const textEditorBoxHeight = textDraftSizePx * textDraftLineHeight * textDraftLineCount
  const textEditorCenterX = textDraftElement
    ? (canvasWidth * textDraftElement.xPercent) / 100
    : textDraft
      ? textDraft.x + textEditorBoxWidth / 2
      : 0
  const textEditorCenterY = textDraftElement
    ? (canvasHeight * textDraftElement.yPercent) / 100
    : textDraft
      ? textDraft.y + textEditorBoxHeight / 2
      : 0
  const textEditorLeft = textEditorCenterX - textEditorBoxWidth / 2
  const textEditorTop = textEditorCenterY - textEditorBoxHeight / 2
  const textEditorScaleX = textDraftElement
    ? (Number(textDraftElement.scaleX) || 1) * (textDraftElement.flipX ? -1 : 1)
    : 1
  const textEditorScaleY = textDraftElement
    ? (Number(textDraftElement.scaleY) || 1) * (textDraftElement.flipY ? -1 : 1)
    : 1
  const textEditorTransform = textDraftElement
    ? `rotate(${Number(textDraftElement.rotation) || 0}deg) scale(${textEditorScaleX}, ${textEditorScaleY})`
    : undefined
  const textDraftOpacity = textDraftElement ? clampNumber(textDraftElement.opacity, 0, 100, 100) / 100 : 1
  const textDraftTextShadow = `0 0 ${TEXT_SHADOW_BLUR_INCH * PREVIEW_PX_PER_INCH * zoom}px ${TEXT_SHADOW_COLOR}`
  const textEditorRadians = ((textDraftElement ? Number(textDraftElement.rotation) || 0 : 0) * Math.PI) / 180
  const textEditorVisualWidth = textEditorBoxWidth * Math.abs(textEditorScaleX)
  const textEditorVisualHeight = textEditorBoxHeight * Math.abs(textEditorScaleY)
  const textEditorVisualBoxHeight =
    textEditorVisualWidth * Math.abs(Math.sin(textEditorRadians)) +
    textEditorVisualHeight * Math.abs(Math.cos(textEditorRadians))
  const textEditorVisualTop = textEditorCenterY - textEditorVisualBoxHeight / 2
  const textEditorVisualBottom = textEditorCenterY + textEditorVisualBoxHeight / 2
  const editorBarAnchor = editorBarAnchorState ?? {
    centerX: textEditorCenterX,
    topOffset: (textEditorVisualTop - textEditorTop) * zoom - 30 - TEXT_TOOLBAR_GAP,
  }

  const hasEditorBarAnchor = editorBarAnchorState !== null

  useLayoutEffect(() => {
    if (!textEditing) {
      setEditorBarAnchorState(null)
      return
    }
    const computeAnchor = () => {
      let centerX = textEditorCenterX
      let below = textEditorVisualTop * zoom < 72
      let barHeight = editorToolbarRef.current?.offsetHeight ?? 30
      const toolbar = editorToolbarRef.current
      const canvas = canvasRef.current
      const dialog = canvas?.closest('[data-slot="dialog-content"]') as HTMLElement | null
      if (toolbar && canvas && dialog) {
        const canvasRect = canvas.getBoundingClientRect()
        const dialogRect = dialog.getBoundingClientRect()
        barHeight = toolbar.offsetHeight
        const width = toolbar.offsetWidth
        const screenCenter = canvasRect.left + centerX * zoom
        const clampedLeft = Math.max(
          dialogRect.left + 8,
          Math.min(screenCenter - width / 2, dialogRect.right - 8 - width),
        )
        centerX = (clampedLeft + width / 2 - canvasRect.left) / zoom
        const aboveScreen = canvasRect.top + textEditorVisualTop * zoom - TEXT_TOOLBAR_GAP - barHeight
        below = aboveScreen < dialogRect.top + 8
      }
      const topOffset = below
        ? (textEditorVisualBottom - textEditorTop) * zoom + TEXT_TOOLBAR_GAP
        : (textEditorVisualTop - textEditorTop) * zoom - barHeight - TEXT_TOOLBAR_GAP
      return { centerX, topOffset }
    }
    if (!hasEditorBarAnchor) {
      setEditorBarAnchorState(computeAnchor())
      return
    }
    const timer = window.setTimeout(() => setEditorBarAnchorState(computeAnchor()), 200)
    return () => window.clearTimeout(timer)
  }, [
    canvasRef,
    hasEditorBarAnchor,
    textEditing,
    textEditorCenterX,
    textEditorTop,
    textEditorVisualBottom,
    textEditorVisualTop,
    zoom,
  ])

  return {
    textDraft,
    setTextDraft,
    textDraftRef,
    textAlignMenuOpen,
    setTextAlignMenuOpen,
    textFontMenuOpen,
    setTextFontMenuOpen,
    suppressTextClickRef,
    editorPointerDownRef,
    textInputRef,
    editorToolbarRef,
    cancelTextDraft,
    commitTextDraft,
    saveTextDraft,
    handleTextDraftBlur,
    textDraftElement,
    textDraftSizePx,
    textDraftSizePxRounded,
    textDraftLineHeight,
    textEditorBoxWidth,
    textEditorBoxHeight,
    textEditorLeft,
    textEditorTop,
    textEditorTransform,
    textDraftOpacity,
    textDraftTextShadow,
    editorBarAnchor,
  }
}
