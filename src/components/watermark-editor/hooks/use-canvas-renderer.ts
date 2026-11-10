import { useCallback, useEffect, useLayoutEffect, useRef, type RefObject } from "react"

import type { PdfWatermarkElement, PdfWatermarkSettings } from "@/types/desktop"
import { drawPage } from "../canvas-renderer"
import { getSelectionFrame as computeSelectionFrame, type GeometryContext } from "../geometry"
import type {
  DragPreview,
  DrawingTool,
  EditorGuides,
  Interaction,
  PanelTab,
  RotationPreview,
  SelectionFrame,
} from "../types"

interface UseCanvasRendererOptions {
  open: boolean
  canvasReady: boolean
  setCanvasReady: (ready: boolean) => void
  canvasRef: RefObject<HTMLCanvasElement | null>
  thumbCanvasesRef: RefObject<Map<number, HTMLCanvasElement>>
  draft: PdfWatermarkSettings
  draftRef: RefObject<PdfWatermarkSettings>
  canvasWidth: number
  canvasHeight: number
  zoom: number
  zoomRef: RefObject<number>
  editMode: "watermark" | "image"
  panelTab: PanelTab
  activePagePath: string
  pagePaths: string[]
  pagePathsKey: string
  pageImagesRef: RefObject<Map<string, HTMLImageElement>>
  watermarkImagesRef: RefObject<Map<string, HTMLImageElement>>
  imageVersion: number
  imageStatus: Record<string, "loading" | "ok" | "error">
  interactionRef: RefObject<Interaction | null>
  dragPreviewRef: RefObject<DragPreview>
  rotationPreviewRef: RefObject<RotationPreview>
  rotationHudRef: RefObject<number | null>
  selectedIds: string[]
  selectedIdsRef: RefObject<string[]>
  hudAngle: number | null
  hoverHandle: string | null
  marqueeRect: { x: number; y: number; width: number; height: number } | null
  guides: EditorGuides
  guidesRef: RefObject<EditorGuides>
  draftDrawing: { tool: DrawingTool; points: Array<{ x: number; y: number }> } | null
  toolWidth: number
  toolColor: string
  textDraftElementId: string | undefined
}

/**
 * 画布渲染与 rAF 节流 Hook：
 * - 分离主编辑画布重绘（显式状态依赖 + 即时响应）与左侧缩略图重绘（80ms 防抖增量更新）；
 * - 统一管理文本测量上下文与几何上下文构造。
 */
export function useCanvasRenderer({
  open,
  canvasReady,
  setCanvasReady,
  canvasRef,
  thumbCanvasesRef,
  draft,
  draftRef,
  canvasWidth,
  canvasHeight,
  zoom,
  zoomRef,
  editMode,
  panelTab,
  activePagePath,
  pagePaths,
  pagePathsKey,
  pageImagesRef,
  watermarkImagesRef,
  imageVersion,
  imageStatus,
  interactionRef,
  dragPreviewRef,
  rotationPreviewRef,
  rotationHudRef,
  selectedIds,
  selectedIdsRef,
  hudAngle,
  hoverHandle,
  marqueeRect,
  guides,
  guidesRef,
  draftDrawing,
  toolWidth,
  toolColor,
  textDraftElementId,
}: UseCanvasRendererOptions) {
  const measureBaseSizeCacheRef = useRef<
    WeakMap<PdfWatermarkElement, { canvasWidth: number; imageVersion: number; width: number; height: number }>
  >(new WeakMap())
  const measureContextRef = useRef<CanvasRenderingContext2D | null>(null)
  const rafRef = useRef<number | null>(null)
  const pendingTaskRef = useRef<(() => void) | null>(null)
  const drawRef = useRef<() => void>(() => undefined)

  function getMeasureContext() {
    if (!measureContextRef.current) {
      measureContextRef.current = document.createElement("canvas").getContext("2d")
    }
    return measureContextRef.current
  }

  function getGeometryContext(targetDraft: PdfWatermarkSettings = draftRef.current): GeometryContext {
    return {
      canvasWidth,
      canvasHeight,
      elements: targetDraft.elements,
      watermarkImages: watermarkImagesRef.current,
      imageVersion,
      measureCache: measureBaseSizeCacheRef.current,
      measureContext: getMeasureContext(),
      interaction: interactionRef.current,
      dragPreview: dragPreviewRef.current,
      rotationPreview: rotationPreviewRef.current,
      panelTab,
      activePagePath,
    }
  }
  const getGeometryContextRef = useRef(getGeometryContext)
  getGeometryContextRef.current = getGeometryContext

  function getSelectionFrame(): SelectionFrame {
    return computeSelectionFrame(selectedIdsRef.current, getGeometryContext())
  }

  function scheduleFrame(task: () => void) {
    pendingTaskRef.current = task
    if (rafRef.current !== null) return
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = null
      const next = pendingTaskRef.current
      pendingTaskRef.current = null
      next?.()
    })
  }

  const setMainCanvas = (node: HTMLCanvasElement | null) => {
    canvasRef.current = node
    if (node) setCanvasReady(true)
  }

  const setThumbCanvas = (index: number, node: HTMLCanvasElement | null) => {
    if (node) {
      thumbCanvasesRef.current.set(index, node)
      const path = pagePaths[index]
      if (path !== undefined && open) {
        const currentDraft = draftRef.current
        drawPage({
          canvas: node,
          imagePath: path,
          active: false,
          draft: currentDraft,
          canvasWidth,
          canvasHeight,
          editMode,
          pageImages: pageImagesRef.current,
          watermarkImages: watermarkImagesRef.current,
          imageStatus,
          geometryCtx: getGeometryContextRef.current(currentDraft),
          selectedIds: selectedIdsRef.current,
          hudValue: null,
          hoverHandle: null,
          marqueeRect: null,
          guides: { v: [], h: [] },
          draftDrawing,
          toolWidth,
          toolColor,
          textDraftElementId,
        })
      }
    } else {
      thumbCanvasesRef.current.delete(index)
    }
  }

  const drawMainCanvas = useCallback(() => {
    const activeCanvas = canvasRef.current
    if (!activeCanvas) return
    const geoCtx = getGeometryContextRef.current(draft)
    const hudValue = rotationHudRef.current ?? hudAngle
    drawPage({
      canvas: activeCanvas,
      imagePath: activePagePath,
      active: true,
      displayWidth: canvasWidth * zoom,
      draft,
      canvasWidth,
      canvasHeight,
      editMode,
      pageImages: pageImagesRef.current,
      watermarkImages: watermarkImagesRef.current,
      imageStatus,
      geometryCtx: geoCtx,
      selectedIds,
      hudValue,
      hoverHandle,
      marqueeRect,
      guides,
      draftDrawing,
      toolWidth,
      toolColor,
      textDraftElementId,
    })
  }, [
    activePagePath,
    canvasHeight,
    canvasRef,
    canvasWidth,
    draft,
    draftDrawing,
    editMode,
    guides,
    hoverHandle,
    hudAngle,
    imageStatus,
    marqueeRect,
    pageImagesRef,
    rotationHudRef,
    selectedIds,
    textDraftElementId,
    toolColor,
    toolWidth,
    watermarkImagesRef,
    zoom,
  ])

  const drawThumbnails = useCallback(() => {
    const geoCtx = getGeometryContextRef.current(draft)
    const paths = pagePathsKey ? pagePathsKey.split("|") : [""]
    for (const [index, thumbCanvas] of thumbCanvasesRef.current.entries()) {
      const path = paths[index]
      if (path === undefined) continue
      drawPage({
        canvas: thumbCanvas,
        imagePath: path,
        active: false,
        draft,
        canvasWidth,
        canvasHeight,
        editMode,
        pageImages: pageImagesRef.current,
        watermarkImages: watermarkImagesRef.current,
        imageStatus,
        geometryCtx: geoCtx,
        selectedIds: selectedIdsRef.current,
        hudValue: null,
        hoverHandle: null,
        marqueeRect: null,
        guides: { v: [], h: [] },
        draftDrawing,
        toolWidth,
        toolColor,
        textDraftElementId,
      })
    }
  }, [
    canvasHeight,
    canvasWidth,
    draft,
    draftDrawing,
    editMode,
    imageStatus,
    pageImagesRef,
    pagePathsKey,
    selectedIdsRef,
    textDraftElementId,
    toolColor,
    toolWidth,
    thumbCanvasesRef,
    watermarkImagesRef,
  ])

  function draw() {
    const activeCanvas = canvasRef.current
    if (!activeCanvas) return
    const currentDraft = draftRef.current
    const geoCtx = getGeometryContextRef.current(currentDraft)
    const hudValue = rotationHudRef.current ?? hudAngle
    drawPage({
      canvas: activeCanvas,
      imagePath: activePagePath,
      active: true,
      displayWidth: canvasWidth * zoomRef.current,
      draft: currentDraft,
      canvasWidth,
      canvasHeight,
      editMode,
      pageImages: pageImagesRef.current,
      watermarkImages: watermarkImagesRef.current,
      imageStatus,
      geometryCtx: geoCtx,
      selectedIds: selectedIdsRef.current,
      hudValue,
      hoverHandle,
      marqueeRect,
      guides: guidesRef.current,
      draftDrawing,
      toolWidth,
      toolColor,
      textDraftElementId,
    })
  }
  drawRef.current = draw

  useLayoutEffect(() => {
    if (!open || !canvasReady) return
    drawMainCanvas()
  }, [open, canvasReady, imageVersion, panelTab, drawMainCanvas])

  useEffect(() => {
    if (!open || !canvasReady) return
    const timer = window.setTimeout(() => drawThumbnails(), 80)
    return () => window.clearTimeout(timer)
  }, [open, canvasReady, imageVersion, panelTab, activePagePath, drawThumbnails])

  useEffect(() => {
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current)
    }
  }, [])

  return {
    getGeometryContext,
    getGeometryContextRef,
    getSelectionFrame,
    scheduleFrame,
    setMainCanvas,
    setThumbCanvas,
    draw,
    drawRef,
  }
}
