import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type DragEvent as ReactDragEvent,
  type PointerEvent as ReactPointerEvent,
  type RefObject,
  type SetStateAction,
} from "react"
import { toast } from "sonner"

import type { PdfWatermarkElement, PdfWatermarkSettings } from "@/types/desktop"
import { FONT_FAMILY, IMAGE_STYLE_DEFAULTS, TEXT_COLOR, TEXT_STYLE_DEFAULTS } from "../constants"
import { getElementGeometry, getGroupFrame, measureBaseSize, type GeometryContext } from "../geometry"
import {
  clampNumber,
  elementVisibleOnPage,
  isPageElement,
  normalizeSelection,
  wrapRotation,
} from "../math"
import type {
  DragStartState,
  EditorGuides,
  GroupScaleBase,
  Interaction,
  PanelTab,
  RailView,
  RotationPreview,
  TextStylePatch,
  TextStylePreset,
} from "../types"
import {
  buildLayerRows,
  moveLayerItem,
  moveLayerRow,
  selectionBounds,
  type LayerDropPosition,
  type LayerRow,
  type MoveLayerEndpoint,
} from "../layer-order"
import {
  createGroupId,
  createId,
  createTextElement,
  loadTextStylePresets,
  saveTextStylePresets,
} from "../utils"

/** 纯函数：批量翻转元素 */
export function flipElementsInList(
  elements: PdfWatermarkElement[],
  axis: "x" | "y",
  ids: string[],
): PdfWatermarkElement[] {
  const selected = new Set(ids)
  if (!elements.some((element) => selected.has(element.id))) return elements
  return elements.map((element) => {
    if (!selected.has(element.id)) return element
    return axis === "x"
      ? { ...element, flipX: !element.flipX }
      : { ...element, flipY: !element.flipY }
  })
}

/** 纯函数：把选中的页面贴图元素编成一组 */
export function groupElementsInList(
  elements: PdfWatermarkElement[],
  ids: string[],
  nextGroupId = createGroupId(),
): PdfWatermarkElement[] {
  const selectedSet = new Set(ids)
  const candidates = elements.filter(
    (element) => selectedSet.has(element.id) && isPageElement(element) && !element.tile,
  )
  if (candidates.length < 2) return elements
  const firstGroupId = candidates[0]?.groupId
  if (firstGroupId && candidates.every((element) => element.groupId === firstGroupId)) return elements
  const memberIds = new Set(candidates.map((element) => element.id))
  return elements.map((element) =>
    memberIds.has(element.id) ? { ...element, groupId: nextGroupId } : element,
  )
}

/** 纯函数：解除选中元素所属编组 */
export function ungroupElementsInList(
  elements: PdfWatermarkElement[],
  ids: string[],
): PdfWatermarkElement[] {
  const selectedSet = new Set(ids)
  const groupIds = new Set(
    elements
      .filter((element) => selectedSet.has(element.id) && isPageElement(element) && element.groupId)
      .map((element) => element.groupId as string),
  )
  if (groupIds.size === 0) return elements
  return elements.map((element) =>
    element.groupId && groupIds.has(element.groupId) ? { ...element, groupId: undefined } : element,
  )
}

interface UseWatermarkElementsOptions {
  draft: PdfWatermarkSettings
  setDraft: Dispatch<SetStateAction<PdfWatermarkSettings>>
  draftRef: RefObject<PdfWatermarkSettings>
  selectedIds: string[]
  setSelectedIds: Dispatch<SetStateAction<string[]>>
  selectedIdsRef: RefObject<string[]>
  panelTab: PanelTab
  setPanelTab: (tab: PanelTab) => void
  panelScopeRef: RefObject<"all" | "pages">
  activePagePath: string
  canvasWidth: number
  canvasHeight: number
  editMode: "watermark" | "image"
  hasTextDraft: boolean
  railView: RailView
  setRailView: (next: RailView) => void
  switchPanelTab: (next: PanelTab) => void
  interactionRef: RefObject<Interaction | null>
  dragStartRef: RefObject<DragStartState | null>
  marqueeRef: RefObject<{
    startX: number
    startY: number
    pointerId: number
    additive: boolean
    baseIds: string[]
    moved: boolean
  } | null>
  setMarqueeRect: (rect: { x: number; y: number; width: number; height: number } | null) => void
  setHoverHandle: (handle: string | null) => void
  updateGuides: (next: EditorGuides) => void
  setHudAngle: (angle: number | null) => void
  rotationPreviewRef: RefObject<RotationPreview>
  rotationHudRef: RefObject<number | null>
  getGeometryContext: (targetDraft?: PdfWatermarkSettings) => GeometryContext
  drawRef: RefObject<() => void>
}

/**
 * 水印/贴图元素管理 Hook：
 * 统一封装元素 CRUD、选中、复制/翻转/微调/编组/解组、图层排序、文本预设及角度平滑动画。
 */
export function useWatermarkElements({
  draft,
  setDraft,
  draftRef,
  selectedIds,
  setSelectedIds,
  selectedIdsRef,
  panelTab,
  setPanelTab,
  panelScopeRef,
  activePagePath,
  canvasWidth,
  canvasHeight,
  editMode,
  hasTextDraft,
  railView,
  setRailView,
  switchPanelTab,
  interactionRef,
  dragStartRef,
  marqueeRef,
  setMarqueeRect,
  setHoverHandle,
  updateGuides,
  setHudAngle,
  rotationPreviewRef,
  rotationHudRef,
  getGeometryContext,
  drawRef,
}: UseWatermarkElementsOptions) {
  const [layerDetailId, setLayerDetailId] = useState<string | null>(null)
  const [layerDetailGroupId, setLayerDetailGroupId] = useState<string | null>(null)
  const [renamingElementId, setRenamingElementId] = useState<string | null>(null)
  const [renameValue, setRenameValue] = useState("")
  const renameCancelRef = useRef(false)
  const renameModeRef = useRef<"name" | "text">("name")
  const [groupScaleValue, setGroupScaleValue] = useState(1)
  const groupScaleBaseRef = useRef<GroupScaleBase>(null)
  const [dragRowKey, setDragRowKey] = useState<string | null>(null)
  const [dropIndicator, setDropIndicator] = useState<{ key: string; position: LayerDropPosition } | null>(null)
  const [collapsedGroupIds, setCollapsedGroupIds] = useState<Set<string>>(() => new Set())
  const [textStylePresets, setTextStylePresets] = useState<TextStylePreset[]>(loadTextStylePresets)
  const [presetName, setPresetName] = useState("")

  const rotationRafRef = useRef<number | null>(null)
  const angleStepDelayRef = useRef<number | null>(null)
  const angleStepIntervalRef = useRef<number | null>(null)
  const angleStepStateRef = useRef<{ ids: string[]; direction: 1 | -1 } | null>(null)

  const cancelRotationAnimation = useCallback(() => {
    if (rotationRafRef.current !== null) {
      cancelAnimationFrame(rotationRafRef.current)
      rotationRafRef.current = null
    }
    if (rotationPreviewRef.current) {
      rotationPreviewRef.current = null
      rotationHudRef.current = null
      drawRef.current()
    }
  }, [drawRef, rotationHudRef, rotationPreviewRef])

  const stopAngleStepLoop = useCallback(() => {
    if (angleStepDelayRef.current !== null) {
      window.clearTimeout(angleStepDelayRef.current)
      angleStepDelayRef.current = null
    }
    if (angleStepIntervalRef.current !== null) {
      window.clearInterval(angleStepIntervalRef.current)
      angleStepIntervalRef.current = null
    }
    angleStepStateRef.current = null
  }, [])

  useEffect(() => {
    return () => {
      cancelRotationAnimation()
      stopAngleStepLoop()
    }
  }, [cancelRotationAnimation, stopAngleStepLoop])

  useEffect(() => {
    if (layerDetailId && !draft.elements.some((element) => element.id === layerDetailId)) {
      setLayerDetailId(null)
    }
    if (layerDetailGroupId && !draft.elements.some((element) => element.groupId === layerDetailGroupId)) {
      setLayerDetailGroupId(null)
    }
  }, [draft.elements, layerDetailId, layerDetailGroupId])

  function updateElement(id: string, patch: Partial<PdfWatermarkElement>) {
    setDraft((current) => ({
      ...current,
      elements: current.elements.map((element) => {
        if (element.id !== id) return element
        // 修改文字内容时同步清除旧别名，避免图层名称停留在历史文字上
        if (element.type === "text" && "text" in patch && !("name" in patch)) {
          return { ...element, ...patch, name: undefined }
        }
        return { ...element, ...patch }
      }),
    }))
  }

  function updateSelection(patch: Partial<PdfWatermarkElement>) {
    const ids = new Set(selectedIdsRef.current)
    if (ids.size === 0) return
    setDraft((current) => ({
      ...current,
      elements: current.elements.map((element) => (ids.has(element.id) ? { ...element, ...patch } : element)),
    }))
  }

  function removeElements(ids: string[]) {
    const current = draftRef.current
    const removeSet = new Set(ids)
    const elements = current.elements.filter((element) => !removeSet.has(element.id))
    if (elements.length === current.elements.length) return
    setDraft({ ...current, elements })
    setSelectedIds((selected) => selected.filter((id) => !removeSet.has(id)))
    interactionRef.current = null
    dragStartRef.current = null
    marqueeRef.current = null
    setMarqueeRect(null)
    updateGuides({ v: [], h: [] })
    setHudAngle(null)
  }

  function applyAngleStep(ids: string[], direction: 1 | -1) {
    if (ids.length === 0) return
    const targetIds = new Set(ids)
    setDraft((current) => ({
      ...current,
      elements: current.elements.map((element) =>
        targetIds.has(element.id)
          ? { ...element, rotation: wrapRotation((Number(element.rotation) || 0) + direction) }
          : element,
      ),
    }))
  }

  function startAngleStepLoop(
    event: ReactPointerEvent<HTMLButtonElement>,
    direction: 1 | -1,
    ids = selectedIdsRef.current,
  ) {
    if (event.button !== 0 || ids.length === 0) return
    cancelRotationAnimation()
    stopAngleStepLoop()
    angleStepStateRef.current = { ids: [...ids], direction }
    applyAngleStep(ids, direction)
    angleStepDelayRef.current = window.setTimeout(() => {
      angleStepIntervalRef.current = window.setInterval(() => {
        const state = angleStepStateRef.current
        if (!state || state.ids.length === 0) {
          stopAngleStepLoop()
          return
        }
        applyAngleStep(state.ids, state.direction)
      }, 65)
    }, 320)
  }

  function settleRotation(id: string, from: number, to: number) {
    if (rotationRafRef.current !== null) {
      cancelAnimationFrame(rotationRafRef.current)
      rotationRafRef.current = null
    }
    let delta = ((to - from + 540) % 360) - 180
    if (delta === -180 && to > from) delta = 180
    if (Math.abs(delta) < 0.5) {
      rotationPreviewRef.current = null
      rotationHudRef.current = null
      updateElement(id, { rotation: to })
      return
    }
    const started = performance.now()
    const duration = 180
    const tick = (now: number) => {
      const progress = Math.min(1, (now - started) / duration)
      const eased = 1 - Math.pow(1 - progress, 3)
      const currentAngle = from + delta * eased
      rotationPreviewRef.current = { kind: "single", id, rotation: currentAngle }
      rotationHudRef.current = Math.round(wrapRotation(currentAngle))
      drawRef.current()
      if (progress < 1) {
        rotationRafRef.current = requestAnimationFrame(tick)
      } else {
        rotationRafRef.current = null
        rotationPreviewRef.current = null
        rotationHudRef.current = null
        updateElement(id, { rotation: to })
      }
    }
    rotationRafRef.current = requestAnimationFrame(tick)
  }

  function clearSelection() {
    if (selectedIdsRef.current.length === 0) return
    setSelectedIds([])
    setHoverHandle(null)
    updateGuides({ v: [], h: [] })
    setHudAngle(null)
  }

  function toggleUnitSelection(unitIds: string[]) {
    const unitSet = new Set(unitIds)
    const allSelected = unitIds.every((id) => selectedSet.has(id))
    const nextIds = allSelected
      ? selectedIds.filter((id) => !unitSet.has(id))
      : normalizeSelection([...selectedIds, ...unitIds], draft.elements)
    setSelectedIds(nextIds)
    interactionRef.current = null
    dragStartRef.current = null
  }

  function selectLayer(unitIds: string[], additive = false) {
    if (additive) {
      toggleUnitSelection(unitIds)
      return
    }
    setSelectedIds(normalizeSelection(unitIds, draft.elements))
    interactionRef.current = null
    dragStartRef.current = null
  }

  function addTextElement() {
    const element = createTextElement("all", "")
    setDraft((current) => ({ ...current, elements: [...current.elements, element] }))
    setSelectedIds([element.id])
    interactionRef.current = null
  }

  function addTextSticker() {
    const element = createTextElement("pages", activePagePath)
    setDraft((current) => ({ ...current, elements: [...current.elements, element] }))
    setSelectedIds([element.id])
    interactionRef.current = null
    if (panelTab !== "sticker") setPanelTab("sticker")
  }

  function nudgeSelection(key: string, fast: boolean) {
    const current = draftRef.current
    const activeIds = new Set(
      selectedIdsRef.current.filter((id) => {
        const element = current.elements.find((item) => item.id === id)
        return element ? element.scope === "pages" && !element.tile && !element.locked : false
      }),
    )
    if (activeIds.size === 0) return
    const stepPx = fast ? 10 : 1
    const dx = key === "ArrowLeft" ? -stepPx : key === "ArrowRight" ? stepPx : 0
    const dy = key === "ArrowUp" ? -stepPx : key === "ArrowDown" ? stepPx : 0
    const dxPercent = (dx / canvasWidth) * 100
    const dyPercent = (dy / canvasHeight) * 100
    setDraft({
      ...current,
      elements: current.elements.map((element) =>
        activeIds.has(element.id)
          ? { ...element, xPercent: element.xPercent + dxPercent, yPercent: element.yPercent + dyPercent }
          : element,
      ),
    })
  }

  function duplicateElements(ids: string[]) {
    const current = draftRef.current
    const targets = current.elements.filter((element) => ids.includes(element.id))
    if (targets.length === 0) return
    const groupIdMap = new Map<string, string>()
    for (const source of targets) {
      if (source.groupId && !groupIdMap.has(source.groupId)) {
        groupIdMap.set(source.groupId, createGroupId())
      }
    }
    const copies = targets.map((source) => ({
      ...structuredClone(source),
      id: createId(),
      xPercent: source.tile ? source.xPercent : Math.min(96, source.xPercent + 3),
      yPercent: source.tile ? source.yPercent : Math.min(96, source.yPercent + 3),
      tileOffsets: undefined,
      pagePaths: source.scope === "pages" ? [activePagePath] : source.pagePaths,
      groupId: source.groupId ? groupIdMap.get(source.groupId) : undefined,
    }))
    setDraft({ ...current, elements: [...current.elements, ...copies] })
    setSelectedIds(copies.map((element) => element.id))
    interactionRef.current = null
    dragStartRef.current = null
    setHoverHandle(null)
  }

  function duplicateSelected() {
    if (selectedIdsRef.current.length === 0) return
    duplicateElements(selectedIdsRef.current)
  }

  function flipElements(axis: "x" | "y", ids: string[]) {
    const current = draftRef.current
    const nextElements = flipElementsInList(current.elements, axis, ids)
    if (nextElements !== current.elements) {
      setDraft({ ...current, elements: nextElements })
    }
  }

  function selectLayersCommand(mode: "sameType" | "group" | "all" | "clear", ids: string[]) {
    const currentElements = draftRef.current.elements
    if (mode === "clear") {
      clearSelection()
      return
    }
    const viewScope = panelTab === "sticker" ? "pages" : "all"
    const visibleElements = currentElements.filter(
      (element) =>
        (element.scope === "pages" ? "pages" : "all") === viewScope &&
        elementVisibleOnPage(element, activePagePath),
    )
    let targetIds: string[] = []
    if (mode === "all") {
      targetIds = visibleElements.map((element) => element.id)
    } else if (mode === "sameType") {
      const types = new Set(
        currentElements.filter((element) => ids.includes(element.id)).map((element) => element.type),
      )
      targetIds = visibleElements.filter((element) => types.has(element.type)).map((element) => element.id)
    } else if (mode === "group") {
      const groupIds = new Set(
        currentElements
          .filter((element) => ids.includes(element.id) && element.groupId)
          .map((element) => element.groupId as string),
      )
      if (groupIds.size === 0) return
      targetIds = visibleElements
        .filter((element) => element.groupId && groupIds.has(element.groupId))
        .map((element) => element.id)
    }
    if (targetIds.length === 0) return
    setSelectedIds(normalizeSelection(targetIds, currentElements))
    interactionRef.current = null
    dragStartRef.current = null
    setHoverHandle(null)
  }

  function moveSelection(mode: "up" | "down" | "top" | "bottom", ids = selectedIdsRef.current) {
    setDraft((current) => {
      const scope = panelScopeRef.current
      const inScope = (element: PdfWatermarkElement) =>
        (element.scope === "pages" ? "pages" : "all") === scope
      const selected = new Set(ids)
      const panel = current.elements.filter(inScope)
      const movingPanel = panel.filter((element) => selected.has(element.id))
      if (movingPanel.length === 0) return current
      const moving = current.elements.filter((element) => selected.has(element.id))
      const rest = current.elements.filter((element) => !selected.has(element.id))
      const remainingPanel = panel.filter((element) => !selected.has(element.id))
      if (remainingPanel.length === 0) return current

      if (mode === "top" || mode === "bottom") {
        const anchor = mode === "top" ? remainingPanel[remainingPanel.length - 1] : remainingPanel[0]
        const anchorIndex = rest.indexOf(anchor)
        if (anchorIndex < 0) return current
        rest.splice(mode === "top" ? anchorIndex + 1 : anchorIndex, 0, ...moving)
        return { ...current, elements: rest }
      }

      if (mode === "up") {
        const topPanelIndex = panel.lastIndexOf(movingPanel[movingPanel.length - 1])
        const above = panel[topPanelIndex + 1]
        if (!above || selected.has(above.id)) return current
        const anchorIndex = rest.indexOf(above)
        if (anchorIndex < 0) return current
        rest.splice(anchorIndex + 1, 0, ...moving)
        return { ...current, elements: rest }
      }

      const bottomPanelIndex = panel.indexOf(movingPanel[0])
      const below = panel[bottomPanelIndex - 1]
      if (!below || selected.has(below.id)) return current
      const anchorIndex = rest.indexOf(below)
      if (anchorIndex < 0) return current
      rest.splice(anchorIndex, 0, ...moving)
      return { ...current, elements: rest }
    })
  }

  function groupSelection(ids = selectedIdsRef.current) {
    const current = draftRef.current
    const nextElements = groupElementsInList(current.elements, ids)
    if (nextElements !== current.elements) {
      setDraft({ ...current, elements: nextElements })
    }
  }

  function ungroupSelection(ids = selectedIdsRef.current) {
    const current = draftRef.current
    const nextElements = ungroupElementsInList(current.elements, ids)
    if (nextElements !== current.elements) {
      setDraft({ ...current, elements: nextElements })
    }
  }

  // —— 派生选中状态 ——
  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds])
  const selectedElements = useMemo(
    () => draft.elements.filter((element) => selectedSet.has(element.id)),
    [draft.elements, selectedSet],
  )
  const selectionIsPageElements = selectedElements.length > 0 && selectedElements.every(isPageElement)
  const panelElements = useMemo(
    () =>
      draft.elements.filter(
        (element) => (element.scope === "pages" ? "pages" : "all") === (panelTab === "sticker" ? "pages" : "all"),
      ),
    [draft.elements, panelTab],
  )
  const selectedElement = selectedIds.length === 1 ? selectedElements[0] ?? null : null
  const selectedTextElement =
    !hasTextDraft && draft.enabled && editMode !== "image" && selectedElement && selectedElement.type === "text" && !selectedElement.tile
      ? selectedElement
      : null
  const selectionHasGroup = selectedElements.some((element) => Boolean(element.groupId))
  const selectionInSingleGroup =
    selectedElements.length >= 2 &&
    selectedElements.every((element) => element.groupId && element.groupId === selectedElements[0]?.groupId)
  const canGroup =
    selectionIsPageElements &&
    selectedElements.filter((element) => !element.tile).length >= 2 &&
    !selectionInSingleGroup
  const canUngroup = selectionIsPageElements && selectionHasGroup
  const selectedStyleElement =
    !hasTextDraft && draft.enabled && editMode !== "image" && selectedElement && selectedElement.type !== "text" && !selectedElement.tile
      ? selectedElement
      : null
  const selectedGroupElements =
    !hasTextDraft && draft.enabled && editMode !== "image" && selectionInSingleGroup ? selectedElements : null
  const selectedMultiElements =
    !hasTextDraft && draft.enabled && editMode !== "image" && selectedElements.length >= 2 && !selectionInSingleGroup
      ? selectedElements
      : null
  const selectionToolbarTarget: {
    key: string
    element?: PdfWatermarkElement
    groupIds?: string[]
  } | null = selectedElement && !selectedElement.tile
    ? { key: selectedElement.id, element: selectedElement }
    : selectedGroupElements
      ? {
          key: `group:${selectedGroupElements[0]?.groupId ?? ""}`,
          groupIds: selectedGroupElements.map((element) => element.id),
        }
      : selectedMultiElements
        ? {
            key: `multi:${selectedMultiElements.map((element) => element.id).join(",")}`,
            groupIds: selectedMultiElements.map((element) => element.id),
          }
        : null

  const { lowest: selectionLowestIndex, highest: selectionHighestIndex } = useMemo(
    () => selectionBounds(panelElements, selectedIds), [panelElements, selectedIds],
  )
  const panelBottomId = panelElements[0]?.id
  const panelTopId = panelElements[panelElements.length - 1]?.id

  function applyTextPreset(style: TextStylePatch) {
    if (!selectedElement || selectedElement.type !== "text") return
    updateElement(selectedElement.id, { ...style })
  }

  function saveTextStylePreset() {
    if (!selectedElement || selectedElement.type !== "text") return
    const name = presetName.trim() || `自定义 ${textStylePresets.length + 1}`
    const style: TextStylePatch = {
      fontFamily: selectedElement.fontFamily || FONT_FAMILY,
      fontWeight: selectedElement.fontWeight ?? 600,
      italic: Boolean(selectedElement.italic),
      underline: Boolean(selectedElement.underline),
      strike: Boolean(selectedElement.strike),
      color: selectedElement.color || TEXT_COLOR,
    }
    const next = [...textStylePresets, { id: `preset_${Date.now()}`, name, style }].slice(-30)
    setTextStylePresets(next)
    saveTextStylePresets(next)
    setPresetName("")
    toast.success(`已保存文字样式「${name}」`)
  }

  function removeTextStylePreset(id: string) {
    const next = textStylePresets.filter((preset) => preset.id !== id)
    setTextStylePresets(next)
    saveTextStylePresets(next)
  }

  function resetStyle() {
    if (!selectedElement) return
    const defaults =
      selectedElement.type === "text"
        ? TEXT_STYLE_DEFAULTS
        : selectedElement.type === "image"
          ? IMAGE_STYLE_DEFAULTS
          : { sizePercent: selectedElement.sizePercent, opacity: 100, scaleX: 1, scaleY: 1 }
    updateElement(selectedElement.id, defaults)
    updateGuides({ v: [], h: [] })
    setHudAngle(null)
    setHoverHandle(null)
  }

  function rotateTo(angle: number, element = selectedElement) {
    if (!element) return
    settleRotation(element.id, element.rotation, angle)
  }

  function rotateByQuarter(clockwise: boolean, element = selectedElement) {
    if (!element) return
    const target = wrapRotation(element.rotation + (clockwise ? 90 : -90))
    settleRotation(element.id, element.rotation, target)
  }

  function centerElement(axis: "x" | "y") {
    if (!selectedElement) return
    updateElement(selectedElement.id, axis === "x" ? { xPercent: 50 } : { yPercent: 50 })
  }

  // —— 图层面板（水印视图与右侧图层面板共用） ——
  const layerRows = useMemo(() => buildLayerRows([...panelElements].reverse()), [panelElements])

  function parseDragEndpoint(key: string): MoveLayerEndpoint {
    return key.startsWith("g:") ? { kind: "group", id: key.slice(2) } : { kind: "element", id: key }
  }

  function resolveDropPosition(
    event: ReactDragEvent<HTMLElement>,
    sourceKey: string,
    allowInside: boolean,
  ): LayerDropPosition {
    const rect = event.currentTarget.getBoundingClientRect()
    const offset = event.clientY - rect.top
    // 拖动单个图层且目标允许内部投放（组合行或普通图层行）时，中间 50% 区域识别为 inside
    if (allowInside && !sourceKey.startsWith("g:")) {
      const ratio = rect.height > 0 ? offset / rect.height : 0.5
      if (ratio < 0.25) return "before"
      if (ratio > 0.75) return "after"
      return "inside"
    }
    return offset < rect.height / 2 ? "before" : "after"
  }

  function handleRowDragStart(event: ReactDragEvent<HTMLElement>, rowKey: string) {
    event.dataTransfer.effectAllowed = "move"
    event.dataTransfer.setData("text/plain", rowKey)
    setDragRowKey(rowKey)
  }

  function handleRowDragOver(event: ReactDragEvent<HTMLDivElement>, rowKey: string, allowInside = false) {
    if (!dragRowKey || dragRowKey === rowKey) return
    event.preventDefault()
    event.dataTransfer.dropEffect = "move"
    const position = resolveDropPosition(event, dragRowKey, allowInside)
    setDropIndicator((previous) =>
      previous?.key === rowKey && previous.position === position ? previous : { key: rowKey, position },
    )
  }

  function dropLayerRow(
    event: ReactDragEvent<HTMLDivElement>,
    rowKey: string,
    rows: LayerRow[],
    visible: (element: PdfWatermarkElement) => boolean,
  ) {
    event.preventDefault()
    const sourceKey = dragRowKey || event.dataTransfer.getData("text/plain")
    const rect = event.currentTarget.getBoundingClientRect()
    const position = event.clientY - rect.top < rect.height / 2 ? "before" : "after"
    setDragRowKey(null)
    setDropIndicator(null)
    if (!sourceKey || sourceKey === rowKey) return
    const sourceRow = rows.find((row) => row.key === sourceKey)
    const targetRow = rows.find((row) => row.key === rowKey)
    if (!sourceRow || !targetRow) return
    setDraft(current => {
      const elements = moveLayerRow(current.elements, visible, sourceRow, targetRow, position)
      return elements === current.elements ? current : { ...current, elements }
    })
  }

  function handleRowDrop(event: ReactDragEvent<HTMLDivElement>, rowKey: string) {
    dropLayerRow(event, rowKey, layerRows, element => isPageElement(element) === (panelTab === "sticker"))
  }

  function resetRowDrag() {
    setDragRowKey(null)
    setDropIndicator(null)
  }

  function toggleGroupCollapsed(groupId: string) {
    setCollapsedGroupIds((previous) => {
      const next = new Set(previous)
      if (next.has(groupId)) next.delete(groupId)
      else next.add(groupId)
      return next
    })
  }

  const railLayers = useMemo(
    () =>
      draft.elements
        .filter((element) => isPageElement(element) && elementVisibleOnPage(element, activePagePath))
        .reverse(),
    [activePagePath, draft.elements],
  )

  const railLayerRows = useMemo(() => buildLayerRows(railLayers), [railLayers])

  function handleRailRowDrop(event: ReactDragEvent<HTMLDivElement>, rowKey: string, allowInside = false) {
    event.preventDefault()
    const sourceKey = dragRowKey || event.dataTransfer.getData("text/plain")
    const position = resolveDropPosition(event, sourceKey, allowInside)
    setDragRowKey(null)
    setDropIndicator(null)
    if (!sourceKey || sourceKey === rowKey) return
    const source = parseDragEndpoint(sourceKey)
    const target = parseDragEndpoint(rowKey)
    const visible = (element: PdfWatermarkElement) => isPageElement(element) && elementVisibleOnPage(element, activePagePath)
    const generatedGroupId = source.kind === "element" && target.kind === "element" && position === "inside" ? createGroupId() : undefined
    setDraft((current) => {
      const elements = moveLayerItem(current.elements, visible, source, { ...target, position }, generatedGroupId)
      return elements === current.elements ? current : { ...current, elements }
    })
    if (source.kind === "element" && target.kind === "group" && position === "inside") {
      setCollapsedGroupIds((previous) => {
        if (!previous.has(target.id)) return previous
        const next = new Set(previous)
        next.delete(target.id)
        return next
      })
    }
  }

  const layerDetailElement = layerDetailId
    ? draft.elements.find((element) => element.id === layerDetailId) ?? null
    : null
  const layerDetailGroup = useMemo(() => {
    if (!layerDetailGroupId) return null
    const elements = draft.elements.filter((element) => element.groupId === layerDetailGroupId)
    return elements.length > 0 ? { id: layerDetailGroupId, elements } : null
  }, [layerDetailGroupId, draft.elements])

  function openLayerDetail(element: PdfWatermarkElement) {
    setLayerDetailGroupId(null)
    setLayerDetailId(element.id)
    setRailView("layers")
    setSelectedIds([element.id])
  }

  function beginRename(element: PdfWatermarkElement, editAsText = false) {
    renameCancelRef.current = false
    const mode = editAsText && element.type === "text" ? "text" : "name"
    renameModeRef.current = mode
    setRenamingElementId(element.id)
    if (mode === "text") {
      setRenameValue(element.text)
    } else {
      setRenameValue(element.name?.trim() || (element.type === "text" ? element.text.trim() : ""))
    }
  }

  function commitRename(id: string) {
    if (renameCancelRef.current) {
      renameCancelRef.current = false
      setRenamingElementId(null)
      return
    }
    const target = draftRef.current.elements.find((element) => element.id === id)
    const trimmed = renameValue.trim()
    if (renameModeRef.current === "text" && target?.type === "text") {
      // 水印面板双击直接修改水印文字内容，确保列表、输入框与画布预览始终一致
      if (trimmed) {
        updateElement(id, { text: trimmed, name: undefined })
      }
      setRenamingElementId(null)
      return
    }
    // 若重命名结果与当前文字内容相同，则不固化为静态别名，保持随文字内容自动同步
    const nextName =
      !trimmed || (target?.type === "text" && trimmed === target.text.trim()) ? undefined : trimmed
    updateElement(id, { name: nextName })
    setRenamingElementId(null)
  }

  function openGroupDetail(groupId: string) {
    const members = draft.elements.filter((element) => element.groupId === groupId && !element.tile)
    const frame = getGroupFrame(members.map((item) => item.id), getGeometryContext())
    groupScaleBaseRef.current = frame
      ? {
          anchorX: frame.cx,
          anchorY: frame.cy,
          entries: members.map((item) => ({
            id: item.id,
            cx: (canvasWidth * item.xPercent) / 100,
            cy: (canvasHeight * item.yPercent) / 100,
            sizePercent: item.sizePercent,
          })),
        }
      : null
    setGroupScaleValue(1)
    setLayerDetailId(null)
    setLayerDetailGroupId(groupId)
    setRailView("layers")
    setSelectedIds(members.map((item) => item.id))
  }

  function applyGroupScale(next: number) {
    const base = groupScaleBaseRef.current
    if (!base || base.entries.length === 0) return
    const factor = clampNumber(next, 0.1, 3, 1)
    setGroupScaleValue(factor)
    const map = new Map(base.entries.map((entry) => [entry.id, entry]))
    const round2 = (value: number) => Math.round(value * 100) / 100
    setDraft((current) => ({
      ...current,
      elements: current.elements.map((element) => {
        const entry = map.get(element.id)
        if (!entry) return element
        const nextSize = Math.round(clampNumber(entry.sizePercent * factor, 2, 100, entry.sizePercent) * 10) / 10
        const realFactor = nextSize / Math.max(0.1, entry.sizePercent)
        const nextCx = base.anchorX + (entry.cx - base.anchorX) * realFactor
        const nextCy = base.anchorY + (entry.cy - base.anchorY) * realFactor
        return {
          ...element,
          sizePercent: nextSize,
          xPercent: round2((nextCx / canvasWidth) * 100),
          yPercent: round2((nextCy / canvasHeight) * 100),
        }
      }),
    }))
  }

  function applyGroupOpacity(value: number) {
    if (!layerDetailGroup) return
    const memberIds = new Set(layerDetailGroup.elements.map((item) => item.id))
    const clamped = Math.round(clampNumber(value, 0, 100, 100))
    setDraft((current) => ({
      ...current,
      elements: current.elements.map((element) => (memberIds.has(element.id) ? { ...element, opacity: clamped } : element)),
    }))
  }

  function toggleGroupLock(group: { elements: PdfWatermarkElement[] }) {
    const memberIds = new Set(group.elements.map((item) => item.id))
    const allLocked = group.elements.every((element) => Boolean(element.locked))
    const nextLocked = !allLocked
    setDraft((current) => ({
      ...current,
      elements: current.elements.map((element) =>
        memberIds.has(element.id) ? { ...element, locked: nextLocked } : element,
      ),
    }))
  }

  function toggleLayerLock(element: PdfWatermarkElement) {
    updateElement(element.id, { locked: !element.locked })
  }

  function alignSelection(mode: "left" | "hcenter" | "right" | "top" | "vcenter" | "bottom") {
    const ids = selectedIdsRef.current
    if (ids.length < 2) return
    const geoCtx = getGeometryContext()
    const frame = getGroupFrame(ids, geoCtx)
    if (!frame) return
    const left = frame.cx - frame.width / 2
    const right = frame.cx + frame.width / 2
    const top = frame.cy - frame.height / 2
    const bottom = frame.cy + frame.height / 2
    setDraft((current) => ({
      ...current,
      elements: current.elements.map((element) => {
        if (!ids.includes(element.id) || element.tile || element.locked) return element
        const geometry = getElementGeometry(element, geoCtx)
        let cx = geometry.cx
        let cy = geometry.cy
        if (mode === "left") cx = left + geometry.boxWidth / 2
        else if (mode === "right") cx = right - geometry.boxWidth / 2
        else if (mode === "hcenter") cx = frame.cx
        else if (mode === "top") cy = top + geometry.boxHeight / 2
        else if (mode === "bottom") cy = bottom - geometry.boxHeight / 2
        else cy = frame.cy
        return {
          ...element,
          xPercent: Math.round((cx / canvasWidth) * 1000) / 10,
          yPercent: Math.round((cy / canvasHeight) * 1000) / 10,
        }
      }),
    }))
  }

  function alignLayerElement(
    element: PdfWatermarkElement,
    mode: "left" | "hcenter" | "right" | "top" | "vcenter" | "bottom",
  ) {
    if (element.tile) return
    const geometry = getElementGeometry(element, getGeometryContext())
    let xPercent = element.xPercent
    let yPercent = element.yPercent
    if (mode === "left") xPercent = ((geometry.boxWidth / 2) / canvasWidth) * 100
    if (mode === "hcenter") xPercent = 50
    if (mode === "right") xPercent = 100 - ((geometry.boxWidth / 2) / canvasWidth) * 100
    if (mode === "top") yPercent = ((geometry.boxHeight / 2) / canvasHeight) * 100
    if (mode === "vcenter") yPercent = 50
    if (mode === "bottom") yPercent = 100 - ((geometry.boxHeight / 2) / canvasHeight) * 100
    updateElement(element.id, {
      xPercent: Math.round(clampNumber(xPercent, -100, 200, element.xPercent) * 10) / 10,
      yPercent: Math.round(clampNumber(yPercent, -100, 200, element.yPercent) * 10) / 10,
    })
  }

  function resizeLayerElement(element: PdfWatermarkElement, axis: "width" | "height", value: number) {
    if (!Number.isFinite(value) || value <= 0) return
    const base = measureBaseSize(element, getGeometryContext())
    if (base.width <= 0 || base.height <= 0) return
    if (element.type === "text" && axis === "width") {
      const nextSize = clampNumber((value / base.width) * element.sizePercent, 1, 100, element.sizePercent)
      updateElement(element.id, { sizePercent: Math.round(nextSize * 10) / 10 })
      return
    }
    const scale = clampNumber(value / (axis === "width" ? base.width : base.height), 0.2, 5, 1)
    updateElement(element.id, axis === "width" ? { scaleX: scale } : { scaleY: scale })
  }

  function switchRailView(next: Exclude<RailView, null>) {
    if (railView === next) {
      setRailView(null)
      setLayerDetailId(null)
      setLayerDetailGroupId(null)
      return
    }
    setRailView(next)
    setLayerDetailId(null)
    setLayerDetailGroupId(null)
    if (next === "watermark") switchPanelTab("watermark")
    if (next === "page") switchPanelTab("page")
    if (next === "layers" && panelTab !== "sticker") switchPanelTab("sticker")
  }

  function closeRailPanel() {
    setRailView(null)
    setLayerDetailId(null)
    setLayerDetailGroupId(null)
  }

  return {
    layerDetailId,
    setLayerDetailId,
    layerDetailGroupId,
    setLayerDetailGroupId,
    renamingElementId,
    setRenamingElementId,
    renameValue,
    setRenameValue,
    renameCancelRef,
    groupScaleValue,
    dragRowKey,
    dropIndicator,
    setDropIndicator,
    collapsedGroupIds,
    textStylePresets,
    presetName,
    setPresetName,
    cancelRotationAnimation,
    stopAngleStepLoop,
    updateElement,
    updateSelection,
    removeElements,
    applyAngleStep,
    startAngleStepLoop,
    settleRotation,
    clearSelection,
    toggleUnitSelection,
    selectLayer,
    addTextElement,
    addTextSticker,
    nudgeSelection,
    duplicateElements,
    duplicateSelected,
    flipElements,
    selectLayersCommand,
    moveSelection,
    groupSelection,
    ungroupSelection,
    selectedElements,
    selectedSet,
    selectionIsPageElements,
    panelElements,
    selectedElement,
    selectedTextElement,
    selectionHasGroup,
    selectionInSingleGroup,
    canGroup,
    canUngroup,
    selectedStyleElement,
    selectedGroupElements,
    selectedMultiElements,
    selectionToolbarTarget,
    selectionLowestIndex,
    selectionHighestIndex,
    panelBottomId,
    panelTopId,
    applyTextPreset,
    saveTextStylePreset,
    removeTextStylePreset,
    resetStyle,
    rotateTo,
    rotateByQuarter,
    centerElement,
    layerRows,
    handleRowDragStart,
    handleRowDragOver,
    handleRowDrop,
    resetRowDrag,
    toggleGroupCollapsed,
    railLayers,
    railLayerRows,
    handleRailRowDrop,
    layerDetailElement,
    layerDetailGroup,
    openLayerDetail,
    beginRename,
    commitRename,
    openGroupDetail,
    applyGroupScale,
    applyGroupOpacity,
    toggleGroupLock,
    toggleLayerLock,
    alignSelection,
    alignLayerElement,
    resizeLayerElement,
    switchRailView,
    closeRailPanel,
  }
}
