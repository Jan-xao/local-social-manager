import {
  useEffect,
  useRef,
  type Dispatch,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
  type SetStateAction,
} from "react"

import type { PdfWatermarkElement, PdfWatermarkSettings } from "@/types/desktop"
import {
  DEFAULT_TEXT_SIZE_PX,
  FONT_FAMILY,
  MIN_LINE_LENGTH_PX,
  MIN_SHAPE_SIDE_PX,
  ROTATION_SENSOR_CONFIG,
  ROTATION_SMOOTHING,
  ROTATION_START_THRESHOLD,
  SCALE_MAX,
  SCALE_MIN,
  TEXT_COLOR,
} from "../constants"
import {
  CORNERS,
  angleFromCanvasPoint,
  angleFromCenter,
  marqueeSelectionIds as computeMarqueeSelectionIds,
  computeMoveSnapping,
  cursorForHit,
  getElementGeometry,
  getGroupFrame,
  hitTestElements,
  measureBaseSize,
  type GeometryContext,
} from "../geometry"
import {
  clampNumber,
  finalizeRotation,
  isBlankDrawingGesture,
  normalizeSelection,
  snapImageOffsets,
  snapRotation,
  wrapRotation,
} from "../math"
import type {
  DragPreview,
  DragStartState,
  DrawingGesture,
  DrawingTool,
  EditorGuides,
  EditorTool,
  Interaction,
  PanelTab,
  RotationPreview,
  TextDraft,
} from "../types"
import { createStrokeElement } from "../utils"

interface UseCanvasPointerOptions {
  open: boolean
  canvasRef: RefObject<HTMLCanvasElement | null>
  draft: PdfWatermarkSettings
  setDraft: Dispatch<SetStateAction<PdfWatermarkSettings>>
  draftRef: RefObject<PdfWatermarkSettings>
  selectedIds: string[]
  setSelectedIds: Dispatch<SetStateAction<string[]>>
  selectedIdsRef: RefObject<string[]>
  canvasWidth: number
  canvasHeight: number
  editMode: "watermark" | "image"
  panelTab: PanelTab
  activePagePath: string
  activeTool: EditorTool
  setActiveTool: (tool: EditorTool) => void
  activeToolRef: RefObject<EditorTool>
  toolColor: string
  toolWidth: number
  setShapeMenuOpen: (open: boolean) => void
  draftDrawing: { tool: DrawingTool; points: Array<{ x: number; y: number }> } | null
  setDraftDrawing: (drawing: { tool: DrawingTool; points: Array<{ x: number; y: number }> } | null) => void
  drawingRef: RefObject<DrawingGesture | null>
  setCursor: (cursor: string) => void
  draggingElements: boolean
  setDraggingElements: (dragging: boolean) => void
  setHoverHandle: (handle: string | null) => void
  setHudAngle: (angle: number | null) => void
  setMarqueeRect: (rect: { x: number; y: number; width: number; height: number } | null) => void
  marqueeRef: RefObject<{
    startX: number
    startY: number
    pointerId: number
    additive: boolean
    baseIds: string[]
    moved: boolean
  } | null>
  interactionRef: RefObject<Interaction | null>
  dragStartRef: RefObject<DragStartState | null>
  dragPreviewRef: RefObject<DragPreview>
  rotationPreviewRef: RefObject<RotationPreview>
  rotationHudRef: RefObject<number | null>
  rotationDisplayRef: RefObject<number | null>
  rotationSnapRef: RefObject<number | null>
  moveSnapRef: RefObject<{ x: number | null; y: number | null }>
  rotationLastPointerAngleRef: RefObject<number | null>
  rotationAccumulatedRef: RefObject<number | null>
  lastCanvasPointerRef: RefObject<{ clientX: number; clientY: number } | null>
  spaceHeldRef: RefObject<boolean>
  panRef: RefObject<{ startX: number; startY: number; scrollLeft: number; scrollTop: number } | null>
  textDraftRef: RefObject<TextDraft | null>
  setTextDraft: (draft: TextDraft | null) => void
  setTextAlignMenuOpen: (open: boolean) => void
  setTextFontMenuOpen: (open: boolean) => void
  suppressTextClickRef: RefObject<boolean>
  getGeometryContext: (targetDraft?: PdfWatermarkSettings) => GeometryContext
  getBackgroundDisplaySize: () => { width: number; height: number } | null
  scheduleFrame: (task: () => void) => void
  draw: () => void
  updateGuides: (next: EditorGuides) => void
  updateElement: (id: string, patch: Partial<PdfWatermarkElement>) => void
  toggleUnitSelection: (unitIds: string[]) => void
  commitTextDraft: () => PdfWatermarkElement | null
  cancelRotationAnimation: () => void
  commitHistoryIfChanged: () => void
  switchPanelTab: (next: PanelTab) => void
}

/**
 * 画布指针与手势交互 Hook：
 * 处理元素选中、框选、移动对齐、单元素/编组缩放、平滑旋转、底图平移及自由绘图手势。
 */
export function useCanvasPointer({
  open,
  canvasRef,
  draft,
  setDraft,
  draftRef,
  selectedIds,
  setSelectedIds,
  selectedIdsRef,
  canvasWidth,
  canvasHeight,
  editMode,
  panelTab,
  activePagePath,
  activeTool,
  setActiveTool,
  activeToolRef,
  toolColor,
  toolWidth,
  setShapeMenuOpen,
  setDraftDrawing,
  drawingRef,
  setCursor,
  draggingElements,
  setDraggingElements,
  setHoverHandle,
  setHudAngle,
  setMarqueeRect,
  marqueeRef,
  interactionRef,
  dragStartRef,
  dragPreviewRef,
  rotationPreviewRef,
  rotationHudRef,
  rotationDisplayRef,
  rotationSnapRef,
  moveSnapRef,
  rotationLastPointerAngleRef,
  rotationAccumulatedRef,
  lastCanvasPointerRef,
  spaceHeldRef,
  panRef,
  textDraftRef,
  setTextDraft,
  setTextAlignMenuOpen,
  setTextFontMenuOpen,
  suppressTextClickRef,
  getGeometryContext,
  getBackgroundDisplaySize,
  scheduleFrame,
  draw,
  updateGuides,
  updateElement,
  toggleUnitSelection,
  commitTextDraft,
  cancelRotationAnimation,
  commitHistoryIfChanged,
  switchPanelTab,
}: UseCanvasPointerOptions) {
  const imageDragRef = useRef<{ startX: number; startY: number; offsetX: number; offsetY: number } | null>(null)

  function toCanvasPoint(event: { currentTarget: HTMLCanvasElement; clientX: number; clientY: number }) {
    const rect = event.currentTarget.getBoundingClientRect()
    return {
      x: ((event.clientX - rect.left) * canvasWidth) / rect.width,
      y: ((event.clientY - rect.top) * canvasHeight) / rect.height,
    }
  }

  function applySnapping(xPercent: number, yPercent: number) {
    const snapped = computeMoveSnapping(xPercent, yPercent, canvasWidth, canvasHeight, moveSnapRef.current)
    moveSnapRef.current = snapped.nextSnap
    return {
      xPercent: snapped.xPercent,
      yPercent: snapped.yPercent,
      guides: snapped.guides,
    }
  }

  function exitDrawingTool() {
    drawingRef.current = null
    setDraftDrawing(null)
    activeToolRef.current = "select"
    setActiveTool("select")
    setShapeMenuOpen(false)
    setCursor("default")
  }

  function activateTool(tool: EditorTool) {
    if (tool !== "select" && (panelTab === "page" || !draft.enabled)) return
    commitTextDraft()
    if (tool !== "select" && panelTab !== "sticker") switchPanelTab("sticker")
    setShapeMenuOpen(false)
    setActiveTool(tool)
    if (tool === "select") {
      setCursor("default")
      return
    }
    setSelectedIds([])
    setHoverHandle(null)
    updateGuides({ v: [], h: [] })
    setCursor(tool === "text" ? "text" : "crosshair")
  }

  function commitDrawing(drawing: { tool: DrawingTool; points: Array<{ x: number; y: number }> }) {
    const { tool, points } = drawing
    if (points.length === 0) return
    const strokePx = Math.max(1, (canvasWidth * toolWidth) / 100)
    let left = 0
    let top = 0
    let width = 1
    let height = 1
    let aspect = 1
    let normalized: Array<{ x: number; y: number }> = []

    if (tool === "pencil") {
      const xs = points.map((point) => point.x)
      const ys = points.map((point) => point.y)
      const pad = strokePx / 2
      const minX = Math.min(...xs) - pad
      const maxX = Math.max(...xs) + pad
      const minY = Math.min(...ys) - pad
      const maxY = Math.max(...ys) + pad
      left = minX
      top = minY
      width = Math.max(1, maxX - minX)
      height = Math.max(1, maxY - minY)
      aspect = height / width
      normalized = points.map((point) => ({ x: (point.x - minX) / width, y: (point.y - minY) / height }))
    } else {
      const start = points[0]
      const end = points[points.length - 1] ?? start
      const dx = end.x - start.x
      const dy = end.y - start.y
      if (tool === "rect" || tool === "ellipse") {
        if (Math.abs(dx) < MIN_SHAPE_SIDE_PX || Math.abs(dy) < MIN_SHAPE_SIDE_PX) {
          setCursor("crosshair")
          return
        }
        left = Math.min(start.x, end.x)
        top = Math.min(start.y, end.y)
        width = Math.abs(dx)
        height = Math.abs(dy)
        aspect = height / width
        normalized = [{ x: 0, y: 0 }, { x: 1, y: 1 }]
      } else {
        if (Math.hypot(dx, dy) < MIN_LINE_LENGTH_PX) {
          setCursor("crosshair")
          return
        }
        const pad = Math.max(strokePx * 5, 10)
        const minX = Math.min(start.x, end.x)
        const maxX = Math.max(start.x, end.x)
        const minY = Math.min(start.y, end.y)
        const maxY = Math.max(start.y, end.y)
        left = minX - pad
        top = minY - pad
        width = Math.max(maxX - minX, 1) + pad * 2
        height = Math.max(maxY - minY, 1) + pad * 2
        aspect = height / width
        normalized = [
          { x: (start.x - left) / width, y: (start.y - top) / height },
          { x: (end.x - left) / width, y: (end.y - top) / height },
        ]
      }
    }

    const sizePercent = Math.min(100, Math.max(1, (width / canvasWidth) * 100))
    const round4 = (value: number) => Math.round(value * 10000) / 10000
    const element = createStrokeElement({
      shapeKind: tool === "pencil" ? undefined : tool,
      pagePath: activePagePath,
      points: normalized,
      aspect,
      widthPercent: round4(sizePercent),
      xPercent: round4(((left + width / 2) / canvasWidth) * 100),
      yPercent: round4(((top + height / 2) / canvasHeight) * 100),
      strokeColor: toolColor,
      strokeWidth: toolWidth,
    })
    setDraft((current) => ({ ...current, elements: [...current.elements, element] }))
    setSelectedIds([])
    setCursor("crosshair")
  }

  function finishDrawingGesture(drawing: DrawingGesture) {
    drawingRef.current = null
    setDraftDrawing(null)
    if (isBlankDrawingGesture(drawing)) {
      exitDrawingTool()
      return
    }
    commitDrawing(drawing)
  }

  function handlePointerDown(event: ReactPointerEvent<HTMLCanvasElement>) {
    lastCanvasPointerRef.current = { clientX: event.clientX, clientY: event.clientY }
    dragPreviewRef.current = null
    rotationPreviewRef.current = null
    rotationHudRef.current = null
    setDraggingElements(false)
    if (event.pointerType === "mouse" && event.button !== 0) return
    if (spaceHeldRef.current) return

    if (editMode === "image") {
      setSelectedIds([])
      const current = draftRef.current
      imageDragRef.current = {
        startX: event.clientX,
        startY: event.clientY,
        offsetX: Number(current.imageOffsetXPercent) || 0,
        offsetY: Number(current.imageOffsetYPercent) || 0,
      }
      event.currentTarget.setPointerCapture(event.pointerId)
      setCursor("grabbing")
      return
    }

    if (activeTool === "text") {
      if (!draft.enabled) return
      if (suppressTextClickRef.current) {
        suppressTextClickRef.current = false
        return
      }
      const point = toCanvasPoint(event)
      if (textDraftRef.current) commitTextDraft()
      setTextAlignMenuOpen(false)
      setTextFontMenuOpen(false)
      setTextDraft({
        x: point.x,
        y: point.y,
        value: "",
        fontFamily: FONT_FAMILY,
        sizePercent: (DEFAULT_TEXT_SIZE_PX / canvasWidth) * 100,
        color: TEXT_COLOR,
        align: "left",
      })
      setSelectedIds([])
      setHoverHandle(null)
      setCursor("text")
      return
    }

    if (activeTool !== "select") {
      if (!draft.enabled) return
      const pending = drawingRef.current
      if (pending && pending.pointerId === event.pointerId) {
        drawingRef.current = null
        setDraftDrawing(null)
        if (!isBlankDrawingGesture(pending)) commitDrawing(pending)
      }
      const point = toCanvasPoint(event)
      drawingRef.current = { tool: activeTool, points: [point], pointerId: event.pointerId }
      setDraftDrawing({ tool: activeTool, points: [point] })
      event.currentTarget.setPointerCapture(event.pointerId)
      setHoverHandle(null)
      setCursor("crosshair")
      return
    }

    if (draft.elements.length === 0) return
    const point = toCanvasPoint(event)
    const additive = panelTab === "sticker" && (event.metaKey || event.ctrlKey || event.shiftKey)
    const geoCtx = getGeometryContext()
    const hit = hitTestElements(point.x, point.y, selectedIds, geoCtx)

    if (!hit) {
      if (panelTab !== "sticker") {
        setSelectedIds([])
        return
      }
      if (!additive) setSelectedIds([])
      marqueeRef.current = {
        startX: point.x,
        startY: point.y,
        pointerId: event.pointerId,
        additive,
        baseIds: additive ? selectedIdsRef.current : [],
        moved: false,
      }
      setMarqueeRect({ x: point.x, y: point.y, width: 0, height: 0 })
      setHoverHandle(null)
      setCursor("crosshair")
      event.currentTarget.setPointerCapture(event.pointerId)
      return
    }

    cancelRotationAnimation()
    rotationSnapRef.current = null
    moveSnapRef.current = { x: null, y: null }
    rotationDisplayRef.current = null
    rotationLastPointerAngleRef.current = null
    rotationAccumulatedRef.current = null

    if (hit.kind === "element") {
      if (additive) {
        toggleUnitSelection(hit.ids)
        return
      }
      const currentSelection = selectedIdsRef.current
      const alreadySelected = hit.ids.every((id) => currentSelection.includes(id))
      const dragIds = alreadySelected ? currentSelection : hit.ids
      setSelectedIds(normalizeSelection(dragIds, draft.elements))
      const frame = getGroupFrame(dragIds, geoCtx)
      const entries = draft.elements
        .filter((element) => dragIds.includes(element.id) && !element.tile)
        .map((element) => ({ id: element.id, xPercent: element.xPercent, yPercent: element.yPercent }))
      if (entries.length === 0) return
      interactionRef.current = "move"
      dragStartRef.current = {
        kind: "move",
        ids: entries.map((entry) => entry.id),
        pointerX: event.clientX,
        pointerY: event.clientY,
        centerXPercent: frame ? (frame.cx / canvasWidth) * 100 : entries[0].xPercent,
        centerYPercent: frame ? (frame.cy / canvasHeight) * 100 : entries[0].yPercent,
        entries,
      }
      event.currentTarget.setPointerCapture(event.pointerId)
      setCursor("grabbing")
      return
    }

    setSelectedIds(normalizeSelection(hit.ids, draft.elements))
    event.currentTarget.setPointerCapture(event.pointerId)

    if (hit.kind === "resize") {
      if (hit.group) {
        const frame = getGroupFrame(hit.ids, geoCtx)
        if (!frame) return
        const corner = CORNERS.find((item) => item.key === hit.corner)
        if (!corner) return
        const anchorX = frame.cx - corner.dx * (frame.width / 2)
        const anchorY = frame.cy - corner.dy * (frame.height / 2)
        const startDistance = Math.max(1, Math.hypot(point.x - anchorX, point.y - anchorY))
        interactionRef.current = "resize"
        dragStartRef.current = {
          kind: "resize",
          group: true,
          ids: hit.ids,
          pointerX: event.clientX,
          pointerY: event.clientY,
          anchorX,
          anchorY,
          startDistance,
          entries: draft.elements
            .filter((element) => hit.ids.includes(element.id) && !element.tile)
            .map((element) => ({
              id: element.id,
              startCx: (canvasWidth * element.xPercent) / 100,
              startCy: (canvasHeight * element.yPercent) / 100,
              sizePercent: element.sizePercent,
            })),
        }
        setCursor(hit.cursor)
        setHoverHandle(`group:resize:${hit.corner}`)
        return
      }
      const element = draft.elements.find((item) => item.id === hit.ids[0])
      if (!element) return
      const baseSize = measureBaseSize(element, geoCtx)
      interactionRef.current = "resize"
      dragStartRef.current = {
        kind: "resize",
        group: false,
        id: element.id,
        ids: [element.id],
        pointerX: event.clientX,
        pointerY: event.clientY,
        direction: hit.direction,
        scaleX: element.scaleX,
        scaleY: element.scaleY,
        baseWidth: baseSize.width,
        baseHeight: baseSize.height,
      }
      setCursor(hit.cursor)
      setHoverHandle(`${element.id}:resize:${hit.corner}`)
      return
    }

    if (hit.group) {
      const frame = getGroupFrame(hit.ids, geoCtx)
      if (!frame) return
      rotationAccumulatedRef.current = 0
      rotationDisplayRef.current = 0
      rotationLastPointerAngleRef.current = angleFromCanvasPoint(
        event.currentTarget,
        frame.cx,
        frame.cy,
        event.clientX,
        event.clientY,
        canvasWidth,
        canvasHeight,
      )
      interactionRef.current = "rotate"
      dragStartRef.current = {
        kind: "rotate",
        group: true,
        ids: hit.ids,
        pointerX: event.clientX,
        pointerY: event.clientY,
        centerX: frame.cx,
        centerY: frame.cy,
        entries: draft.elements
          .filter((element) => hit.ids.includes(element.id) && !element.tile)
          .map((element) => ({
            id: element.id,
            startCx: (canvasWidth * element.xPercent) / 100,
            startCy: (canvasHeight * element.yPercent) / 100,
            rotation: element.rotation,
          })),
      }
      setCursor(hit.cursor)
      setHoverHandle(`group:rotatecorner:${hit.corner}`)
      setHudAngle(0)
      return
    }

    const element = draft.elements.find((item) => item.id === hit.ids[0])
    if (!element) return
    const initialAngle = angleFromCenter(
      event.currentTarget,
      element,
      event.clientX,
      event.clientY,
      canvasWidth,
      canvasHeight,
    )
    rotationDisplayRef.current = element.rotation
    rotationLastPointerAngleRef.current = initialAngle
    rotationAccumulatedRef.current = element.rotation
    interactionRef.current = "rotate"
    dragStartRef.current = {
      kind: "rotate",
      group: false,
      id: element.id,
      ids: [element.id],
      pointerX: event.clientX,
      pointerY: event.clientY,
      rotation: element.rotation,
      angle: initialAngle,
    }
    setCursor(hit.cursor)
    setHoverHandle(`${element.id}:rotatecorner:${hit.corner}`)
    setHudAngle(element.rotation)
  }

  function handleCanvasDoubleClick(event: ReactMouseEvent<HTMLCanvasElement>) {
    if (activeTool !== "select" || !draft.enabled || editMode === "image") return
    if (spaceHeldRef.current) return
    const point = toCanvasPoint(event)
    const hit = hitTestElements(point.x, point.y, selectedIdsRef.current, getGeometryContext(), true)
    if (hit?.kind !== "element" || hit.ids.length !== 1) return
    const element = draftRef.current.elements.find((item) => item.id === hit.ids[0])
    if (!element || element.type !== "text" || element.tile || element.locked) return
    if (textDraftRef.current) commitTextDraft()
    setTextAlignMenuOpen(false)
    setTextFontMenuOpen(false)
    setTextDraft({
      x: 0,
      y: 0,
      value: element.text,
      fontFamily: element.fontFamily || FONT_FAMILY,
      sizePercent: element.sizePercent,
      color: element.color || TEXT_COLOR,
      align: element.align === "left" || element.align === "right" ? element.align : "center",
      elementId: element.id,
    })
    setSelectedIds([])
    setHoverHandle(null)
  }

  function handlePointerMove(event: ReactPointerEvent<HTMLCanvasElement>) {
    lastCanvasPointerRef.current = { clientX: event.clientX, clientY: event.clientY }
    if (spaceHeldRef.current || panRef.current) return

    const drawing = drawingRef.current
    if (drawing) {
      if (event.pointerId !== drawing.pointerId) return
      const point = toCanvasPoint(event)
      if (drawing.tool === "pencil") {
        drawing.points.push(point)
      } else {
        drawing.points = [drawing.points[0], point]
      }
      const snapshot = { tool: drawing.tool, points: drawing.points.slice() }
      scheduleFrame(() => {
        if (drawingRef.current !== drawing) return
        setDraftDrawing(snapshot)
      })
      return
    }

    const imageDrag = imageDragRef.current
    if (imageDrag) {
      const rect = event.currentTarget.getBoundingClientRect()
      const dxPercent = ((event.clientX - imageDrag.startX) / rect.width) * 100
      const dyPercent = ((event.clientY - imageDrag.startY) / rect.height) * 100
      const snapped = snapImageOffsets(
        imageDrag.offsetX + dxPercent,
        imageDrag.offsetY + dyPercent,
        canvasWidth,
        canvasHeight,
        getBackgroundDisplaySize(),
      )
      updateGuides(snapped.guides)
      setDraft((current) => ({
        ...current,
        imageOffsetXPercent: Math.round(snapped.x * 10) / 10,
        imageOffsetYPercent: Math.round(snapped.y * 10) / 10,
      }))
      return
    }

    const marquee = marqueeRef.current
    if (marquee) {
      const point = toCanvasPoint(event)
      const width = point.x - marquee.startX
      const height = point.y - marquee.startY
      if (Math.hypot(width, height) > 3) marquee.moved = true
      setMarqueeRect({
        x: Math.min(marquee.startX, point.x),
        y: Math.min(marquee.startY, point.y),
        width: Math.abs(width),
        height: Math.abs(height),
      })
      return
    }

    const mode = interactionRef.current
    const start = dragStartRef.current
    const geoCtx = getGeometryContext()
    if (!mode || !start) {
      if (activeTool !== "select") {
        setCursor(activeTool === "text" ? "text" : "crosshair")
        setHoverHandle(null)
        return
      }
      if (editMode === "image") {
        setCursor("grab")
        setHoverHandle(null)
        return
      }
      const point = toCanvasPoint(event)
      const hit = hitTestElements(point.x, point.y, selectedIds, geoCtx)
      setCursor(cursorForHit(hit))
      if (hit && hit.kind === "resize") {
        setHoverHandle(`${hit.group ? "group" : hit.ids[0]}:resize:${hit.corner}`)
      } else if (hit && hit.kind === "rotate") {
        setHoverHandle(`${hit.group ? "group" : hit.ids[0]}:rotatecorner:${hit.corner}`)
      } else {
        setHoverHandle(null)
      }
      return
    }

    if (mode === "move" && start.kind === "move") {
      scheduleFrame(() => {
        const dx = ((event.clientX - start.pointerX) / canvasWidth) * 100
        const dy = ((event.clientY - start.pointerY) / canvasHeight) * 100
        const snapped = applySnapping(start.centerXPercent + dx, start.centerYPercent + dy)
        updateGuides(snapped.guides)
        if (!draggingElements && Math.hypot(event.clientX - start.pointerX, event.clientY - start.pointerY) > 3) {
          setDraggingElements(true)
        }
        dragPreviewRef.current = {
          ids: start.ids,
          dxPercent: snapped.xPercent - start.centerXPercent,
          dyPercent: snapped.yPercent - start.centerYPercent,
        }
        draw()
      })
      return
    }

    if (mode === "resize" && start.kind === "resize" && !start.group) {
      scheduleFrame(() => {
        const element = draft.elements.find((item) => item.id === start.id)
        if (!element) return
        const geometry = getElementGeometry(element, geoCtx)
        const cos = Math.cos(geometry.radians)
        const sin = Math.sin(geometry.radians)
        const dxWorld = event.clientX - start.pointerX
        const dyWorld = event.clientY - start.pointerY
        const dxLocal = dxWorld * cos + dyWorld * sin
        const dyLocal = -dxWorld * sin + dyWorld * cos
        const nextScaleX = clampNumber(
          start.scaleX + (2 * start.direction * dxLocal) / Math.max(1, start.baseWidth),
          SCALE_MIN,
          SCALE_MAX,
          start.scaleX,
        )
        const ratio = nextScaleX / start.scaleX
        const nextScaleY = element.lockAspect
          ? clampNumber(start.scaleY * ratio, SCALE_MIN, SCALE_MAX, start.scaleY)
          : clampNumber(
              start.scaleY + (2 * start.direction * dyLocal) / Math.max(1, start.baseHeight),
              SCALE_MIN,
              SCALE_MAX,
              start.scaleY,
            )
        updateElement(start.id, { scaleX: nextScaleX, scaleY: nextScaleY })
        setHudAngle(null)
        updateGuides({ v: [], h: [] })
      })
      return
    }

    if (mode === "resize" && start.kind === "resize" && start.group) {
      scheduleFrame(() => {
        const point = toCanvasPoint(event)
        const distance = Math.max(1, Math.hypot(point.x - start.anchorX, point.y - start.anchorY))
        let scale = distance / start.startDistance
        const lower = Math.max(
          0.05,
          ...start.entries.map((entry) => 1 / Math.max(1, entry.sizePercent)),
        )
        const upper = Math.max(
          lower,
          Math.min(...start.entries.map((entry) => 100 / Math.max(1, entry.sizePercent))),
        )
        scale = Math.min(Math.max(scale, lower), upper)
        setDraft((current) => ({
          ...current,
          elements: current.elements.map((element) => {
            const entry = start.entries.find((item) => item.id === element.id)
            if (!entry) return element
            const nextCx = start.anchorX + (entry.startCx - start.anchorX) * scale
            const nextCy = start.anchorY + (entry.startCy - start.anchorY) * scale
            return {
              ...element,
              xPercent: Math.round(((nextCx / canvasWidth) * 100) * 10) / 10,
              yPercent: Math.round(((nextCy / canvasHeight) * 100) * 10) / 10,
              sizePercent: Math.round(entry.sizePercent * scale * 10) / 10,
            }
          }),
        }))
        setHudAngle(null)
        updateGuides({ v: [], h: [] })
      })
      return
    }

    if (mode !== "rotate" || start.kind !== "rotate") return

    if (start.group) {
      if (Math.hypot(event.clientX - start.pointerX, event.clientY - start.pointerY) < ROTATION_START_THRESHOLD) {
        return
      }
      const pointerAngle = angleFromCanvasPoint(
        event.currentTarget,
        start.centerX,
        start.centerY,
        event.clientX,
        event.clientY,
        canvasWidth,
        canvasHeight,
      )
      const lastPointerAngle = rotationLastPointerAngleRef.current ?? pointerAngle
      let deltaDegrees = pointerAngle - lastPointerAngle
      deltaDegrees = ((((deltaDegrees + 180) % 360) + 360) % 360) - 180
      rotationLastPointerAngleRef.current = pointerAngle
      const rawAngle =
        (rotationAccumulatedRef.current ?? 0) + deltaDegrees * ROTATION_SENSOR_CONFIG.sensitivity
      const wrappedAngle = wrapRotation(rawAngle)
      rotationAccumulatedRef.current = wrappedAngle

      scheduleFrame(() => {
        const snapped = event.shiftKey
          ? { angle: wrappedAngle, snap: null }
          : snapRotation(wrappedAngle, rotationSnapRef.current)
        rotationSnapRef.current = snapped.snap
        const applyDelta = snapped.angle
        rotationPreviewRef.current = {
          kind: "group",
          centerX: start.centerX,
          centerY: start.centerY,
          delta: applyDelta,
          entries: start.entries,
        }
        rotationHudRef.current = Math.round(applyDelta)
        if (!draggingElements) setDraggingElements(true)
        updateGuides({ v: [], h: [] })
        draw()
      })
      return
    }

    const element = draft.elements.find((item) => item.id === start.id)
    if (!element) return
    if (Math.hypot(event.clientX - start.pointerX, event.clientY - start.pointerY) < ROTATION_START_THRESHOLD) return
    const pointerAngle = angleFromCenter(
      event.currentTarget,
      element,
      event.clientX,
      event.clientY,
      canvasWidth,
      canvasHeight,
    )
    const lastPointerAngle = rotationLastPointerAngleRef.current ?? start.angle
    let deltaDegrees = pointerAngle - lastPointerAngle
    deltaDegrees = ((((deltaDegrees + 180) % 360) + 360) % 360) - 180
    rotationLastPointerAngleRef.current = pointerAngle
    const rawAngle =
      (rotationAccumulatedRef.current ?? start.rotation) + deltaDegrees * ROTATION_SENSOR_CONFIG.sensitivity
    const wrappedAngle = wrapRotation(rawAngle)
    rotationAccumulatedRef.current = wrappedAngle

    scheduleFrame(() => {
      const snapped = event.shiftKey
        ? { angle: wrappedAngle, snap: null }
        : snapRotation(wrappedAngle, rotationSnapRef.current)
      rotationSnapRef.current = snapped.snap
      const previous = rotationDisplayRef.current ?? start.rotation
      let smoothDelta = snapped.angle - previous
      smoothDelta = ((((smoothDelta + 180) % 360) + 360) % 360) - 180
      const next = wrapRotation(previous + smoothDelta * ROTATION_SMOOTHING)
      rotationDisplayRef.current = next
      rotationPreviewRef.current = { kind: "single", id: start.id, rotation: next }
      rotationHudRef.current = Math.round(next)
      if (!draggingElements) setDraggingElements(true)
      updateGuides({ v: [], h: [] })
      draw()
    })
  }

  function handlePointerUp(event: ReactPointerEvent<HTMLCanvasElement>) {
    const drawing = drawingRef.current
    if (drawing) {
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId)
      }
      finishDrawingGesture(drawing)
      return
    }

    if (imageDragRef.current) {
      imageDragRef.current = null
      updateGuides({ v: [], h: [] })
      setCursor(editMode === "image" ? "grab" : "default")
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId)
      }
      return
    }

    const marquee = marqueeRef.current
    if (marquee) {
      marqueeRef.current = null
      setMarqueeRect(null)
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId)
      }
      if (marquee.moved) {
        const point = toCanvasPoint(event)
        const rect = {
          left: Math.min(marquee.startX, point.x),
          right: Math.max(marquee.startX, point.x),
          top: Math.min(marquee.startY, point.y),
          bottom: Math.max(marquee.startY, point.y),
        }
        const hits = computeMarqueeSelectionIds(rect, getGeometryContext())
        const next = marquee.additive ? [...marquee.baseIds, ...hits] : hits
        setSelectedIds(normalizeSelection(next, draftRef.current.elements))
      } else if (!marquee.additive) {
        setSelectedIds([])
      }
      setCursor("default")
      return
    }

    const mode = interactionRef.current
    const start = dragStartRef.current
    if (!mode || !start) {
      dragPreviewRef.current = null
      rotationPreviewRef.current = null
      rotationHudRef.current = null
      setDraggingElements(false)
      if (event.currentTarget.hasPointerCapture(event.pointerId)) {
        event.currentTarget.releasePointerCapture(event.pointerId)
      }
      return
    }

    const preview = dragPreviewRef.current
    dragPreviewRef.current = null
    if (mode === "move" && start.kind === "move" && preview) {
      const { ids, dxPercent, dyPercent } = preview
      if (Math.abs(dxPercent) > 0.01 || Math.abs(dyPercent) > 0.01) {
        setDraft((current) => ({
          ...current,
          elements: current.elements.map((element) =>
            ids.includes(element.id)
              ? {
                  ...element,
                  xPercent: Math.round((element.xPercent + dxPercent) * 10) / 10,
                  yPercent: Math.round((element.yPercent + dyPercent) * 10) / 10,
                }
              : element,
          ),
        }))
      }
    }

    const rotatePreview = rotationPreviewRef.current
    rotationPreviewRef.current = null
    rotationHudRef.current = null
    if (mode === "rotate" && start.kind === "rotate" && rotatePreview) {
      if (rotatePreview.kind === "single") {
        const finalRotation = finalizeRotation(rotatePreview.rotation)
        setDraft((current) => ({
          ...current,
          elements: current.elements.map((element) =>
            element.id === rotatePreview.id ? { ...element, rotation: finalRotation } : element,
          ),
        }))
      } else {
        const radians = (rotatePreview.delta * Math.PI) / 180
        const cos = Math.cos(radians)
        const sin = Math.sin(radians)
        setDraft((current) => ({
          ...current,
          elements: current.elements.map((element) => {
            const entry = rotatePreview.entries.find((item) => item.id === element.id)
            if (!entry) return element
            const dx = entry.startCx - rotatePreview.centerX
            const dy = entry.startCy - rotatePreview.centerY
            const nextCx = rotatePreview.centerX + dx * cos - dy * sin
            const nextCy = rotatePreview.centerY + dx * sin + dy * cos
            return {
              ...element,
              xPercent: Math.round(((nextCx / canvasWidth) * 100) * 10) / 10,
              yPercent: Math.round(((nextCy / canvasHeight) * 100) * 10) / 10,
              rotation: Math.round(wrapRotation(entry.rotation + rotatePreview.delta) * 10) / 10,
            }
          }),
        }))
      }
    }

    interactionRef.current = null
    dragStartRef.current = null
    setDraggingElements(false)
    setCursor("default")
    updateGuides({ v: [], h: [] })
    setHudAngle(null)
    rotationDisplayRef.current = null
    rotationSnapRef.current = null
    moveSnapRef.current = { x: null, y: null }
    rotationLastPointerAngleRef.current = null
    rotationAccumulatedRef.current = null
    setHoverHandle(null)
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }
    commitHistoryIfChanged()
  }

  function handlePointerLeave() {
    if (!interactionRef.current && !marqueeRef.current && !drawingRef.current) {
      setCursor(activeTool === "select" ? "default" : activeTool === "text" ? "text" : "crosshair")
      setHoverHandle(null)
    }
  }

  // —— 窗口级绘制兜底（指针拖出弹窗外松手也能正常结算） ——
  const drawingFallbackRef = useRef<{
    move: (event: PointerEvent) => void
    end: (event: PointerEvent) => void
  }>({
    move: () => undefined,
    end: () => undefined,
  })
  drawingFallbackRef.current = {
    move: (event: PointerEvent) => {
      const drawing = drawingRef.current
      const canvas = canvasRef.current
      if (!drawing || !canvas || event.pointerId !== drawing.pointerId) return
      const rect = canvas.getBoundingClientRect()
      if (rect.width <= 0 || rect.height <= 0) return
      const pointer = {
        x: ((event.clientX - rect.left) * canvasWidth) / rect.width,
        y: ((event.clientY - rect.top) * canvasHeight) / rect.height,
      }
      if (drawing.tool === "pencil") {
        drawing.points.push(pointer)
      } else {
        drawing.points = [drawing.points[0], pointer]
      }
      const snapshot = { tool: drawing.tool, points: drawing.points.slice() }
      scheduleFrame(() => {
        if (drawingRef.current !== drawing) return
        setDraftDrawing(snapshot)
      })
    },
    end: (event: PointerEvent) => {
      const drawing = drawingRef.current
      if (!drawing || event.pointerId !== drawing.pointerId) return
      finishDrawingGesture(drawing)
    },
  }

  useEffect(() => {
    if (!open) return
    const handleMove = (event: PointerEvent) => drawingFallbackRef.current.move(event)
    const handleEnd = (event: PointerEvent) => {
      if (event.type === "pointerup" && event.button !== 0) return
      drawingFallbackRef.current.end(event)
    }
    window.addEventListener("pointermove", handleMove, true)
    window.addEventListener("pointerup", handleEnd, true)
    window.addEventListener("pointercancel", handleEnd, true)
    return () => {
      window.removeEventListener("pointermove", handleMove, true)
      window.removeEventListener("pointerup", handleEnd, true)
      window.removeEventListener("pointercancel", handleEnd, true)
    }
  }, [open])

  return {
    activateTool,
    exitDrawingTool,
    handlePointerDown,
    handleCanvasDoubleClick,
    handlePointerMove,
    handlePointerUp,
    handlePointerLeave,
  }
}
