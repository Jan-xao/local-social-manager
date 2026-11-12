import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type Dispatch,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
  type SetStateAction,
} from "react"

import type { PdfWatermarkSettings } from "@/types/desktop"
import { ZOOM_MAX, ZOOM_MIN, ZOOM_TRANSITION_MS } from "../constants"
import type { SelectionFrame } from "../types"

interface UseEditorZoomOptions {
  open: boolean
  canvasRef: RefObject<HTMLCanvasElement | null>
  stageRef: RefObject<HTMLDivElement | null>
  canvasWidth: number
  canvasHeight: number
  canvasSizeRef: RefObject<{ width: number; height: number }>
  getSelectionFrame: () => SelectionFrame
  setDraft: Dispatch<SetStateAction<PdfWatermarkSettings>>
  onStageBlankPointerDown: () => void
}

/**
 * 预览缩放与空格抓手平移 Hook：
 * - 支持 ⌘/Ctrl + 滚轮无跳动锚点缩放（non-passive wheel + useLayoutEffect 修正滚动）；
 * - 支持适应画布、缩放至选中区域及空格拖拽平移工作区。
 */
export function useEditorZoom({
  open,
  canvasRef,
  stageRef,
  canvasWidth,
  canvasHeight,
  canvasSizeRef,
  getSelectionFrame,
  setDraft,
  onStageBlankPointerDown,
}: UseEditorZoomOptions) {
  const [zoom, setZoom] = useState(1)
  const [zoomMenuOpen, setZoomMenuOpen] = useState(false)
  const [zoomAnimating, setZoomAnimating] = useState(false)
  const [zoomInput, setZoomInput] = useState<string | null>(null)
  const [spaceHeld, setSpaceHeld] = useState(false)
  const [isPanning, setIsPanning] = useState(false)

  const zoomRef = useRef(1)
  zoomRef.current = zoom
  const zoomAnchorRef = useRef<{
    clientX: number
    clientY: number
    pointX: number
    pointY: number
  } | null>(null)
  const zoomFixRafRef = useRef<number | null>(null)
  const spaceHeldRef = useRef(false)
  const panRef = useRef<{
    pointerId: number
    startX: number
    startY: number
    scrollLeft: number
    scrollTop: number
  } | null>(null)

  function clampZoom(next: number) {
    return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round(next * 100) / 100))
  }

  function anchorScrollTo(anchor: { clientX: number; clientY: number; pointX: number; pointY: number }) {
    const canvas = canvasRef.current
    const stage = stageRef.current
    if (!canvas || !stage) return
    const rect = canvas.getBoundingClientRect()
    const shown = rect.width > 0 ? rect.width / canvasWidth : 1
    const dx = rect.left + anchor.pointX * shown - anchor.clientX
    const dy = rect.top + anchor.pointY * shown - anchor.clientY
    if (Math.abs(dx) > 0.5) stage.scrollLeft += dx
    if (Math.abs(dy) > 0.5) stage.scrollTop += dy
  }

  function applyZoomAt(nextZoom: number, clientX: number, clientY: number, animate = false) {
    const canvas = canvasRef.current
    const stage = stageRef.current
    if (!canvas || !stage) return
    const current = zoomRef.current
    const clamped = clampZoom(nextZoom)
    if (Math.abs(clamped - current) < 0.005) return
    const before = canvas.getBoundingClientRect()
    const shownBefore = before.width > 0 ? before.width / canvasWidth : current
    const anchor = {
      clientX,
      clientY,
      pointX: (clientX - before.left) / shownBefore,
      pointY: (clientY - before.top) / shownBefore,
    }
    zoomAnchorRef.current = anchor
    if (zoomFixRafRef.current !== null) {
      cancelAnimationFrame(zoomFixRafRef.current)
      zoomFixRafRef.current = null
    }
    zoomRef.current = clamped
    setZoomAnimating(animate)
    setZoom(clamped)
    if (animate) {
      const startTime = performance.now()
      const follow = () => {
        anchorScrollTo(anchor)
        const rect = canvas.getBoundingClientRect()
        const settled = Math.abs(rect.width - canvasWidth * clamped) < 0.5
        if (settled || performance.now() - startTime > ZOOM_TRANSITION_MS + 300) {
          zoomFixRafRef.current = null
          setZoomAnimating(false)
          anchorScrollTo(anchor)
          return
        }
        zoomFixRafRef.current = requestAnimationFrame(follow)
      }
      zoomFixRafRef.current = requestAnimationFrame(follow)
    }
  }

  function zoomTo(nextZoom: number, animate = false) {
    const stage = stageRef.current
    if (!stage) return
    const rect = stage.getBoundingClientRect()
    applyZoomAt(nextZoom, rect.left + rect.width / 2, rect.top + rect.height / 2, animate)
  }

  function resetZoom() {
    zoomTo(1, true)
  }

  function commitZoomInput() {
    if (zoomInput === null) return
    const parsed = Number.parseInt(zoomInput, 10)
    setZoomInput(null)
    if (!Number.isFinite(parsed)) return
    const next = clampZoom(parsed / 100)
    if (Math.abs(next - zoomRef.current) < 0.0001) return
    zoomTo(next, true)
  }

  function stepZoomInput(deltaPercent: number) {
    const typed = Number.parseInt(zoomInput ?? "", 10)
    const base = Number.isFinite(typed) ? typed : Math.round(zoomRef.current * 100)
    const next = Math.min(ZOOM_MAX * 100, Math.max(ZOOM_MIN * 100, base + deltaPercent))
    setZoomInput(String(next))
    zoomTo(next / 100, true)
  }

  function getStageContentSize() {
    const stage = stageRef.current
    if (!stage) return null
    const style = window.getComputedStyle(stage)
    const paddingX = parseFloat(style.paddingLeft) + parseFloat(style.paddingRight)
    const paddingY = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom)
    return {
      width: Math.max(1, stage.clientWidth - paddingX),
      height: Math.max(1, stage.clientHeight - paddingY),
    }
  }

  function fitToStage() {
    const size = getStageContentSize()
    if (!size) return
    const margin = 16
    const availableWidth = Math.max(1, size.width - margin * 2)
    const availableHeight = Math.max(1, size.height - margin * 2)
    const { width: logicalWidth, height: logicalHeight } = canvasSizeRef.current
    zoomTo(clampZoom(Math.min(availableWidth / logicalWidth, availableHeight / logicalHeight)), true)
  }

  function zoomToSelection() {
    const frame = getSelectionFrame()
    const stage = stageRef.current
    const size = getStageContentSize()
    if (!frame || !stage || !size) return
    const box =
      frame.kind === "single"
        ? {
            cx: frame.geometry.cx,
            cy: frame.geometry.cy,
            width: frame.geometry.boxWidth,
            height: frame.geometry.boxHeight,
          }
        : { cx: frame.cx, cy: frame.cy, width: frame.width, height: frame.height }
    const ids = new Set(frame.ids)
    const dxPercent = ((canvasWidth / 2 - box.cx) / canvasWidth) * 100
    const dyPercent = ((canvasHeight / 2 - box.cy) / canvasHeight) * 100
    if (Math.abs(dxPercent) > 0.001 || Math.abs(dyPercent) > 0.001) {
      setDraft((current) => ({
        ...current,
        elements: current.elements.map((element) =>
          ids.has(element.id) && !element.tile
            ? {
                ...element,
                xPercent: element.xPercent + dxPercent,
                yPercent: element.yPercent + dyPercent,
              }
            : element,
        ),
      }))
    }
    const targetCx = canvasWidth / 2
    const targetCy = canvasHeight / 2
    const next = clampZoom(
      Math.min((size.width - 48) / Math.max(1, box.width), (size.height - 72) / Math.max(1, box.height)),
    )
    zoomRef.current = next
    setZoom(next)
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        stage.scrollLeft = targetCx * next - size.width / 2
        stage.scrollTop = targetCy * next - size.height / 2
      })
    })
  }

  function handleStagePointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (!spaceHeldRef.current) {
      const target = event.target as HTMLElement
      if (!target.closest("canvas") && !target.closest("[data-text-editor]")) {
        onStageBlankPointerDown()
      }
      return
    }
    event.preventDefault()
    panRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      scrollLeft: event.currentTarget.scrollLeft,
      scrollTop: event.currentTarget.scrollTop,
    }
    event.currentTarget.setPointerCapture(event.pointerId)
    setIsPanning(true)
  }

  function handleStagePointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    const pan = panRef.current
    if (!pan) return
    event.currentTarget.scrollLeft = pan.scrollLeft - (event.clientX - pan.startX)
    event.currentTarget.scrollTop = pan.scrollTop - (event.clientY - pan.startY)
  }

  function handleStagePointerUp(event: ReactPointerEvent<HTMLDivElement>) {
    if (!panRef.current) return
    panRef.current = null
    setIsPanning(false)
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
  }

  // 通过最新 ref 供长生命周期事件监听器与动画效果读取，避免重复绑定
  const anchorScrollToRef = useRef(anchorScrollTo)
  anchorScrollToRef.current = anchorScrollTo
  const applyZoomAtRef = useRef(applyZoomAt)
  applyZoomAtRef.current = applyZoomAt

  // ⌘/Ctrl + 滚轮缩放预览：必须用非 passive 监听阻止浏览器默认缩放
  useEffect(() => {
    if (!open) return
    const stage = stageRef.current
    if (!stage) return
    const handleWheel = (event: WheelEvent) => {
      if (!(event.metaKey || event.ctrlKey)) return
      event.preventDefault()
      applyZoomAtRef.current(zoomRef.current * Math.exp(-event.deltaY * 0.0018), event.clientX, event.clientY)
    }
    stage.addEventListener("wheel", handleWheel, { passive: false })
    return () => stage.removeEventListener("wheel", handleWheel)
  }, [open, stageRef])

  // 缩放提交后同步修正滚动，避免画面先错位再被拉回
  useLayoutEffect(() => {
    const anchor = zoomAnchorRef.current
    if (!anchor) return
    zoomAnchorRef.current = null
    anchorScrollToRef.current(anchor)
  }, [zoom])

  // 卸载时清理缩放过渡跟随帧
  useEffect(() => {
    return () => {
      if (zoomFixRafRef.current !== null) cancelAnimationFrame(zoomFixRafRef.current)
    }
  }, [])

  return {
    zoom,
    setZoom,
    zoomRef,
    zoomMenuOpen,
    setZoomMenuOpen,
    zoomAnimating,
    setZoomAnimating,
    zoomInput,
    setZoomInput,
    spaceHeld,
    setSpaceHeld,
    spaceHeldRef,
    isPanning,
    setIsPanning,
    panRef,
    zoomTo,
    resetZoom,
    commitZoomInput,
    stepZoomInput,
    fitToStage,
    zoomToSelection,
    handleStagePointerDown,
    handleStagePointerMove,
    handleStagePointerUp,
  }
}
