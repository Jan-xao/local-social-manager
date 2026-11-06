import { useCallback, useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type RefObject } from "react"

export const LIGHTBOX_MIN_PCT = 10
export const LIGHTBOX_MAX_PCT = 520
export const LIGHTBOX_SCALE_STEP_PCT = 25
export const LIGHTBOX_MIN_SCALE = LIGHTBOX_MIN_PCT / 100
export const LIGHTBOX_MAX_SCALE = LIGHTBOX_MAX_PCT / 100
export const LIGHTBOX_SCALE_STEP = LIGHTBOX_SCALE_STEP_PCT / 100

const WHEEL_GESTURE_GAP_MS = 250

interface DragGesture {
  mode: "pan" | "swipe"
  startX: number
  startY: number
  originX: number
  originY: number
  axis: "x" | "y" | null
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value))
}

function computeFitScale(natural: { w: number; h: number } | null, viewport: { w: number; h: number }) {
  if (!natural || !viewport.w || !viewport.h) return 1
  const availW = viewport.w - 48
  const availH = viewport.h - 140
  return Math.min(availW / natural.w, availH / natural.h, 1)
}

function clampOffsetToBounds(
  x: number,
  y: number,
  natural: { w: number; h: number },
  renderScale: number,
  viewport: { w: number; h: number },
) {
  const maxX = Math.max(0, (natural.w * renderScale - viewport.w) / 2)
  const maxY = Math.max(0, (natural.h * renderScale - viewport.h) / 2)
  return { x: clamp(x, -maxX, maxX), y: clamp(y, -maxY, maxY) }
}

interface UseLightboxTransformOptions {
  open: boolean
  itemKey: string | undefined
  hasItem: boolean
  itemCount: number
  index: number
  onIndexChange: (index: number) => void
  toolbarRef: RefObject<HTMLDivElement | null>
}

/**
 * 灯箱缩放、平移、旋转与翻页交互 Hook：
 * 封装舞台尺寸观测、滚轮惯性翻页/缩放、快捷键响应、拖拽平移与边界约束。
 */
export function useLightboxTransform({
  open,
  itemKey,
  hasItem,
  itemCount,
  index,
  onIndexChange,
  toolbarRef,
}: UseLightboxTransformOptions) {
  const stageRef = useRef<HTMLDivElement | null>(null)
  const [viewport, setViewport] = useState({ w: 0, h: 0 })
  const [natural, setNatural] = useState<{ w: number; h: number } | null>(null)
  const stageObserverRef = useRef<ResizeObserver | null>(null)
  const stageWheelCleanupRef = useRef<(() => void) | null>(null)

  const [scale, setScale] = useState<number | null>(null)
  const [turns, setTurns] = useState(0)
  const rotation = ((turns % 4) + 4) % 4
  const [offset, setOffset] = useState({ x: 0, y: 0 })
  const [swipeDx, setSwipeDx] = useState<number | null>(null)
  const [grabbing, setGrabbing] = useState(false)
  const [pctDraft, setPctDraft] = useState<string | null>(null)
  const [pageDraft, setPageDraft] = useState<string | null>(null)
  const [navDirection, setNavDirection] = useState<0 | 1 | -1>(0)
  const [hasLoadedOnce, setHasLoadedOnce] = useState(false)

  const gestureRef = useRef<DragGesture | null>(null)
  const wheelDirRef = useRef<0 | 1 | -1>(0)
  const wheelIdleTimerRef = useRef<number | null>(null)

  const rotated = rotation % 2 === 1
  const effectiveNatural = natural && rotated ? { w: natural.h, h: natural.w } : natural
  const fitScale = computeFitScale(natural, viewport)
  const renderScale = scale ?? fitScale
  const renderW = effectiveNatural ? effectiveNatural.w * renderScale : 240
  const renderH = effectiveNatural ? effectiveNatural.h * renderScale : 160
  const mediaW = natural ? natural.w * renderScale : renderW
  const mediaH = natural ? natural.h * renderScale : renderH
  const canPan = effectiveNatural !== null && (renderW > viewport.w + 1 || renderH > viewport.h + 1)
  const isFitPage = scale === null
  const percent = natural ? Math.round(renderScale * 100) : null

  const liveRef = useRef({ renderScale, effectiveNatural, offset, viewport, isFitPage })
  liveRef.current = { renderScale, effectiveNatural, offset, viewport, isFitPage }

  const scaleAt = useCallback((rawScale: number, anchor?: { x: number; y: number }) => {
    const { renderScale: currentScale, offset: currentOffset, effectiveNatural: currentNatural, viewport: vp } = liveRef.current
    if (!currentNatural || !vp.w) return
    const nextScale = Math.round(clamp(rawScale, LIGHTBOX_MIN_SCALE, LIGHTBOX_MAX_SCALE) * 100) / 100
    if (nextScale === Math.round(currentScale * 100) / 100) return
    const ratio = nextScale / currentScale
    const anchorX = anchor?.x ?? vp.w / 2
    const anchorY = anchor?.y ?? vp.h / 2
    const nextOffset = clampOffsetToBounds(
      anchorX - vp.w / 2 - (anchorX - vp.w / 2 - currentOffset.x) * ratio,
      anchorY - vp.h / 2 - (anchorY - vp.h / 2 - currentOffset.y) * ratio,
      currentNatural,
      nextScale,
      vp,
    )
    setScale(nextScale)
    setOffset(nextOffset)
  }, [])

  const resetView = useCallback(() => {
    setScale(null)
    setOffset({ x: 0, y: 0 })
  }, [])

  const go = useCallback(
    (direction: -1 | 1) => {
      if (itemCount < 2) return
      setNavDirection(direction)
      onIndexChange((index + direction + itemCount) % itemCount)
    },
    [index, itemCount, onIndexChange],
  )

  const goRef = useRef(go)
  goRef.current = go

  function toggleFitOriginal() {
    if (!natural) return
    if (isFitPage) scaleAt(1)
    else resetView()
  }

  function rotateClockwise() {
    setTurns((current) => current + 1)
  }

  function commitPercent() {
    if (pctDraft === null) return
    if (natural) {
      const parsed = Number.parseInt(pctDraft, 10)
      if (Number.isInteger(parsed)) {
        const targetPct = clamp(parsed, LIGHTBOX_MIN_PCT, LIGHTBOX_MAX_PCT)
        const targetScale = targetPct / 100
        setScale(targetScale)
        setOffset((current) =>
          clampOffsetToBounds(current.x, current.y, effectiveNatural ?? { w: 0, h: 0 }, targetScale, viewport),
        )
      }
    }
    setPctDraft(null)
  }

  function commitPage() {
    if (pageDraft === null) return
    const parsed = Number.parseInt(pageDraft, 10)
    if (Number.isInteger(parsed)) {
      const targetIndex = clamp(parsed, 1, itemCount) - 1
      if (targetIndex !== index) setNavDirection(targetIndex > index ? 1 : -1)
      onIndexChange(targetIndex)
    }
    setPageDraft(null)
  }

  function handleEditableKeyDown(
    event: ReactKeyboardEvent<HTMLInputElement>,
    commit: () => void,
    cancel: () => void,
  ) {
    event.stopPropagation()
    if (event.key === "Enter") {
      event.preventDefault()
      commit()
      event.currentTarget.blur()
    } else if (event.key === "Escape") {
      event.preventDefault()
      cancel()
      requestAnimationFrame(() => event.currentTarget.blur())
    }
  }

  useEffect(() => {
    if (!open) return
    setScale(null)
    setTurns(0)
    setOffset({ x: 0, y: 0 })
    setSwipeDx(null)
    setNatural(null)
    setPctDraft(null)
    setPageDraft(null)
  }, [open, itemKey])

  useEffect(() => {
    if (open) {
      setNavDirection(0)
      setHasLoadedOnce(false)
    }
  }, [open])

  const handleStageWheel = useCallback(
    (event: WheelEvent) => {
      if (toolbarRef.current?.contains(event.target as Node)) return
      event.preventDefault()
      const el = event.currentTarget as HTMLElement
      const isPinch = event.ctrlKey
      const isHorizontal = Math.abs(event.deltaX) > Math.abs(event.deltaY)

      if (!isPinch && (isHorizontal || liveRef.current.isFitPage)) {
        const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? el.clientHeight : 1
        const deltaPx = (isHorizontal ? event.deltaX : event.deltaY) * unit
        if (deltaPx === 0) return

        if (wheelIdleTimerRef.current !== null) window.clearTimeout(wheelIdleTimerRef.current)
        wheelIdleTimerRef.current = window.setTimeout(() => {
          wheelDirRef.current = 0
          wheelIdleTimerRef.current = null
        }, WHEEL_GESTURE_GAP_MS)

        const direction: -1 | 1 = deltaPx > 0 ? 1 : -1
        if (wheelDirRef.current !== direction) {
          wheelDirRef.current = direction
          goRef.current(direction)
        }
        return
      }

      const rect = el.getBoundingClientRect()
      const factor = Math.exp(-event.deltaY * 0.0015)
      scaleAt(liveRef.current.renderScale * factor, {
        x: event.clientX - rect.left,
        y: event.clientY - rect.top,
      })
    },
    [scaleAt, toolbarRef],
  )

  const wheelHandlerRef = useRef(handleStageWheel)
  wheelHandlerRef.current = handleStageWheel

  const setStageElement = useCallback((el: HTMLDivElement | null) => {
    stageRef.current = el
    stageObserverRef.current?.disconnect()
    stageObserverRef.current = null
    stageWheelCleanupRef.current?.()
    stageWheelCleanupRef.current = null
    if (wheelIdleTimerRef.current !== null) window.clearTimeout(wheelIdleTimerRef.current)
    wheelIdleTimerRef.current = null
    wheelDirRef.current = 0

    if (!el) {
      setViewport({ w: 0, h: 0 })
      return
    }
    const update = () => setViewport({ w: el.clientWidth, h: el.clientHeight })
    update()
    const observer = new ResizeObserver(update)
    observer.observe(el)
    stageObserverRef.current = observer

    const onWheel = (event: WheelEvent) => wheelHandlerRef.current(event)
    el.addEventListener("wheel", onWheel, { passive: false })
    stageWheelCleanupRef.current = () => el.removeEventListener("wheel", onWheel)
  }, [])

  useEffect(
    () => () => {
      stageObserverRef.current?.disconnect()
      stageWheelCleanupRef.current?.()
      if (wheelIdleTimerRef.current !== null) window.clearTimeout(wheelIdleTimerRef.current)
    },
    [],
  )

  useEffect(() => {
    if (!effectiveNatural || !viewport.w) return
    setOffset((current) => clampOffsetToBounds(current.x, current.y, effectiveNatural, renderScale, viewport))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rotation, viewport.w, viewport.h])

  useEffect(() => {
    if (!open) return

    const handleKeyDown = (event: KeyboardEvent) => {
      const target = event.target
      if (target instanceof HTMLElement && (target.matches("input, textarea, select") || target.isContentEditable)) return

      if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
        event.preventDefault()
        go(-1)
      } else if (event.key === "ArrowRight" || event.key === "ArrowDown") {
        event.preventDefault()
        go(1)
      } else if (event.key === "+" || event.key === "=") {
        scaleAt(liveRef.current.renderScale + LIGHTBOX_SCALE_STEP)
      } else if (event.key === "-" || event.key === "_") {
        scaleAt(liveRef.current.renderScale - LIGHTBOX_SCALE_STEP)
      } else if (event.key === "0") {
        resetView()
      }
    }

    window.addEventListener("keydown", handleKeyDown, true)
    return () => window.removeEventListener("keydown", handleKeyDown, true)
  }, [open, go, scaleAt, resetView])

  function handlePointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (!hasItem || event.button !== 0) return
    if (event.target instanceof HTMLVideoElement && !canPan) return

    gestureRef.current = {
      mode: canPan ? "pan" : "swipe",
      startX: event.clientX,
      startY: event.clientY,
      originX: offset.x,
      originY: offset.y,
      axis: null,
    }
    event.currentTarget.setPointerCapture(event.pointerId)
    setGrabbing(true)
  }

  function handlePointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    const gesture = gestureRef.current
    if (!gesture || !effectiveNatural) return
    const dx = event.clientX - gesture.startX
    const dy = event.clientY - gesture.startY

    if (!gesture.axis && Math.hypot(dx, dy) > 8) {
      gesture.axis = Math.abs(dx) > Math.abs(dy) ? "x" : "y"
    }

    if (gesture.mode === "pan") {
      setOffset(clampOffsetToBounds(gesture.originX + dx, gesture.originY + dy, effectiveNatural, renderScale, viewport))
    } else if (gesture.axis === "x") {
      setSwipeDx(dx)
    }
  }

  function handlePointerUp(event: ReactPointerEvent<HTMLDivElement>) {
    const gesture = gestureRef.current
    if (gesture) {
      if (gesture.mode === "swipe" && gesture.axis === "x") {
        const dx = event.clientX - gesture.startX
        const threshold = Math.min(72, viewport.w * 0.18)
        if (dx <= -threshold) go(1)
        else if (dx >= threshold) go(-1)
      }
      gestureRef.current = null
    }
    setGrabbing(false)
    setSwipeDx(null)
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
  }

  function handleDoubleClick(event: ReactMouseEvent<HTMLDivElement>) {
    if (event.target instanceof HTMLVideoElement || !stageRef.current || !natural) return
    const rect = stageRef.current.getBoundingClientRect()
    if (isFitPage) {
      scaleAt(2, {
        x: event.clientX - rect.left,
        y: event.clientY - rect.top,
      })
    } else {
      resetView()
    }
  }

  function handleMediaLoaded(element: HTMLImageElement | HTMLVideoElement) {
    const width = element instanceof HTMLVideoElement ? element.videoWidth : element.naturalWidth
    const height = element instanceof HTMLVideoElement ? element.videoHeight : element.naturalHeight
    if (width && height) {
      setNatural({ w: width, h: height })
      setHasLoadedOnce(true)
    }
  }

  const panX = offset.x + (swipeDx ?? 0)
  const outerTransform =
    `translate3d(calc(-50% ${panX >= 0 ? "+" : "-"} ${Math.abs(panX)}px), ` +
    `calc(-50% ${offset.y >= 0 ? "+" : "-"} ${Math.abs(offset.y)}px), 0)`

  const enterAnimClass =
    navDirection === 1
      ? "lightbox-enter-next"
      : navDirection === -1
        ? "lightbox-enter-prev"
        : "animate-in fade-in duration-200"

  return {
    setStageElement,
    natural,
    turns,
    renderScale,
    renderW,
    renderH,
    mediaW,
    mediaH,
    canPan,
    isFitPage,
    percent,
    grabbing,
    pctDraft,
    setPctDraft,
    pageDraft,
    setPageDraft,
    hasLoadedOnce,
    outerTransform,
    enterAnimClass,
    scaleAt,
    go,
    toggleFitOriginal,
    rotateClockwise,
    commitPercent,
    commitPage,
    handleEditableKeyDown,
    handlePointerDown,
    handlePointerMove,
    handlePointerUp,
    handleDoubleClick,
    handleMediaLoaded,
  }
}
