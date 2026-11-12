import { getBackgroundRect } from "../geometry"
import { useRef, useState, type Dispatch, type PointerEvent as ReactPointerEvent, type RefObject, type SetStateAction } from "react"

import type { PdfWatermarkSettings } from "@/types/desktop"
import {
  BASE_CANVAS_HEIGHT,
  BASE_CANVAS_WIDTH,
  MIN_CANVAS_SIDE,
  PAGE_PRESETS,
  PAGE_SIZE_MAX_INCH,
  PAGE_SIZE_MIN_INCH,
} from "../constants"
import type { EditorGuides } from "../types"

interface UsePageLayoutOptions {
  draft: PdfWatermarkSettings
  setDraft: Dispatch<SetStateAction<PdfWatermarkSettings>>
  canvasRef: RefObject<HTMLCanvasElement | null>
  pageImagesRef: RefObject<Map<string, HTMLImageElement>>
  pagePaths: string[]
  activePageIndex: number
  updateGuides: (next: EditorGuides) => void
}

/**
 * 页面尺寸与底图布局 Hook：
 * 管理页面宽高输入、比例锁定、边缘拖拽调整页面尺寸与底图变换重置。
 */
export function usePageLayout({
  draft,
  setDraft,
  canvasRef,
  pageImagesRef,
  pagePaths,
  activePageIndex,
  updateGuides,
}: UsePageLayoutOptions) {
  const [pageInput, setPageInput] = useState({ width: "7.5", height: "10" })
  const [ratioLocked, setRatioLocked] = useState(false)
  const [pageResizeHint, setPageResizeHint] = useState<string | null>(null)
  const [lastCustomSize, setLastCustomSize] = useState<{ width: number; height: number } | null>(null)
  const pageResizeRef = useRef<{
    axis: "width" | "height"
    startClient: number
    startWidth: number
    startHeight: number
  } | null>(null)

  const pageWidthInch = Math.min(PAGE_SIZE_MAX_INCH, Math.max(PAGE_SIZE_MIN_INCH, Number(draft.pageWidthInch) || 7.5))
  const pageHeightInch = Math.min(PAGE_SIZE_MAX_INCH, Math.max(PAGE_SIZE_MIN_INCH, Number(draft.pageHeightInch) || 10))
  const pageRatio = pageHeightInch / pageWidthInch
  const currentIsPreset = PAGE_PRESETS.some(
    (preset) => Math.abs(preset.width - pageWidthInch) < 0.05 && Math.abs(preset.height - pageHeightInch) < 0.05,
  )
  const canvasWidth = Math.max(
    Math.min(MIN_CANVAS_SIDE, BASE_CANVAS_WIDTH),
    Math.min(BASE_CANVAS_WIDTH, Math.round(BASE_CANVAS_HEIGHT / pageRatio)),
  )
  const canvasHeight = Math.round(canvasWidth * pageRatio)
  const canvasSizeRef = useRef({ width: canvasWidth, height: canvasHeight })
  canvasSizeRef.current = { width: canvasWidth, height: canvasHeight }

  function handlePageInput(axis: "width" | "height", value: string) {
    setPageInput((current) => ({ ...current, [axis]: value }))
    const parsed = Number(value)
    if (!Number.isFinite(parsed) || parsed <= 0) return
    const clamped = Math.round(Math.min(PAGE_SIZE_MAX_INCH, Math.max(PAGE_SIZE_MIN_INCH, parsed)) * 10) / 10
    if (!ratioLocked) {
      setDraft((current) => ({
        ...current,
        ...(axis === "width" ? { pageWidthInch: clamped } : { pageHeightInch: clamped }),
      }))
      return
    }
    const ratio = pageHeightInch / pageWidthInch
    const partner =
      Math.round(
        Math.min(PAGE_SIZE_MAX_INCH, Math.max(PAGE_SIZE_MIN_INCH, axis === "width" ? clamped * ratio : clamped / ratio)) *
          10,
      ) / 10
    setDraft((current) => ({
      ...current,
      pageWidthInch: axis === "width" ? clamped : partner,
      pageHeightInch: axis === "width" ? partner : clamped,
    }))
    setPageInput((current) => ({ ...current, [axis === "width" ? "height" : "width"]: String(partner) }))
  }

  function resetImageTransform() {
    setDraft((current) => ({ ...current, imageScale: 1, imageOffsetXPercent: 0, imageOffsetYPercent: 0 }))
    updateGuides({ v: [], h: [] })
  }

  function applyPageSize(width: number, height: number) {
    if (!currentIsPreset) {
      setLastCustomSize({
        width: Math.round(pageWidthInch * 100) / 100,
        height: Math.round(pageHeightInch * 100) / 100,
      })
    }
    const w = Math.round(Math.min(PAGE_SIZE_MAX_INCH, Math.max(PAGE_SIZE_MIN_INCH, width)) * 10) / 10
    const h = Math.round(Math.min(PAGE_SIZE_MAX_INCH, Math.max(PAGE_SIZE_MIN_INCH, height)) * 10) / 10
    setDraft((current) => ({ ...current, pageWidthInch: w, pageHeightInch: h }))
    setPageInput({ width: String(w), height: String(h) })
  }

  function resetPageSize() {
    applyPageSize(7.5, 10)
  }

  function startPageResize(event: ReactPointerEvent<HTMLDivElement>, axis: "width" | "height") {
    if (event.button !== 0) return
    event.preventDefault()
    event.stopPropagation()
    event.currentTarget.setPointerCapture(event.pointerId)
    pageResizeRef.current = {
      axis,
      startClient: axis === "width" ? event.clientX : event.clientY,
      startWidth: pageWidthInch,
      startHeight: pageHeightInch,
    }
    setPageResizeHint(`${pageWidthInch} × ${pageHeightInch} in`)
  }

  function handlePageResizeMove(event: ReactPointerEvent<HTMLDivElement>) {
    const drag = pageResizeRef.current
    if (!drag) return
    event.stopPropagation()
    const canvas = canvasRef.current
    if (!canvas) return
    const rect = canvas.getBoundingClientRect()
    const pxPerInchX = Math.max(1, rect.width / pageWidthInch)
    const pxPerInchY = Math.max(1, rect.height / pageHeightInch)
    const deltaInch =
      drag.axis === "width"
        ? (event.clientX - drag.startClient) / pxPerInchX
        : (event.clientY - drag.startClient) / pxPerInchY
    const clampInch = (value: number) =>
      Math.round(Math.min(PAGE_SIZE_MAX_INCH, Math.max(PAGE_SIZE_MIN_INCH, value)) * 10) / 10
    let width = drag.startWidth
    let height = drag.startHeight
    if (drag.axis === "width") width = clampInch(drag.startWidth + deltaInch)
    else height = clampInch(drag.startHeight + deltaInch)
    if (ratioLocked) {
      const ratio = drag.startHeight / drag.startWidth
      if (drag.axis === "width") height = clampInch(width * ratio)
      else width = clampInch(height / ratio)
    }
    setDraft((current) => ({ ...current, pageWidthInch: width, pageHeightInch: height }))
    setPageInput({ width: String(width), height: String(height) })
    const hitLimit =
      width <= PAGE_SIZE_MIN_INCH ||
      height <= PAGE_SIZE_MIN_INCH ||
      width >= PAGE_SIZE_MAX_INCH ||
      height >= PAGE_SIZE_MAX_INCH
    setPageResizeHint(`${width.toFixed(1)} × ${height.toFixed(1)} in${hitLimit ? "（已达边界）" : ""}`)
  }

  function handlePageResizeEnd(event: ReactPointerEvent<HTMLDivElement>) {
    if (!pageResizeRef.current) return
    pageResizeRef.current = null
    setPageResizeHint(null)
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
  }

  function getBackgroundDisplaySize() {
    const image = pageImagesRef.current.get(pagePaths[activePageIndex] ?? "")
    if (!image || image.naturalWidth === 0) return null
    return getBackgroundRect(image, canvasWidth, canvasHeight, draft)
  }

  return {
    pageInput,
    setPageInput,
    ratioLocked,
    setRatioLocked,
    pageResizeHint,
    lastCustomSize,
    pageWidthInch,
    pageHeightInch,
    currentIsPreset,
    canvasWidth,
    canvasHeight,
    canvasSizeRef,
    handlePageInput,
    resetImageTransform,
    resetPageSize,
    applyPageSize,
    startPageResize,
    handlePageResizeMove,
    handlePageResizeEnd,
    getBackgroundDisplaySize,
  }
}
