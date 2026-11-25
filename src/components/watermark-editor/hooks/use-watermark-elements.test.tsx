import { act, renderHook } from "@testing-library/react"
import { useRef, useState } from "react"
import { describe, expect, it } from "vitest"

import type { PdfWatermarkElement, PdfWatermarkSettings } from "@/types/desktop"
import type { GeometryContext } from "../geometry"
import type { DragStartState, EditorGuides, Interaction, PanelTab, RailView, RotationPreview } from "../types"
import {
  flipElementsInList,
  groupElementsInList,
  ungroupElementsInList,
  useWatermarkElements,
} from "./use-watermark-elements"

function makeElement(overrides: Partial<PdfWatermarkElement> = {}): PdfWatermarkElement {
  return {
    id: overrides.id ?? "el-1",
    scope: "pages",
    pagePaths: ["/page1.jpg"],
    type: "text",
    text: "测试贴纸",
    fontFamily: "sans-serif",
    color: "#111111",
    imagePath: "",
    opacity: 100,
    sizePercent: 5,
    scaleX: 1,
    scaleY: 1,
    xPercent: 50,
    yPercent: 50,
    rotation: 0,
    tile: false,
    tileGap: 20,
    lockAspect: true,
    ...overrides,
  }
}

function makeSettings(elements: PdfWatermarkElement[]): PdfWatermarkSettings {
  return {
    enabled: true,
    elements,
    pageWidthInch: 7.5,
    pageHeightInch: 10,
    imageScale: 1,
    imageOffsetXPercent: 0,
    imageOffsetYPercent: 0,
    exportQuality: 100,
  }
}

describe("useWatermarkElements 纯函数与 Hook 状态", () => {
  it("flipElementsInList / groupElementsInList / ungroupElementsInList 行为正确", () => {
    const a = makeElement({ id: "a", flipX: false })
    const b = makeElement({ id: "b", flipY: false })
    const tiled = makeElement({ id: "tiled", tile: true })

    const flippedX = flipElementsInList([a, b], "x", ["a"])
    expect(flippedX[0].flipX).toBe(true)
    expect(flippedX[1].flipX).toBeUndefined()

    // 只有至少 2 个非平铺页面元素才允许编组
    expect(groupElementsInList([a, tiled], ["a", "tiled"], "g1")).toEqual([a, tiled])

    const grouped = groupElementsInList([a, b], ["a", "b"], "g1")
    expect(grouped.map((el) => el.groupId)).toEqual(["g1", "g1"])

    // 重复用不同 id 对同一单组编组不应覆盖原组 id
    const regroupSame = groupElementsInList(grouped, ["a", "b"], "g2")
    expect(regroupSame.map((el) => el.groupId)).toEqual(["g1", "g1"])

    const ungrouped = ungroupElementsInList(grouped, ["a"])
    expect(ungrouped.map((el) => el.groupId)).toEqual([undefined, undefined])
  })

  it("Hook 支持新增元素、更新、编组解组与删除", () => {
    const mockGeoCtx: GeometryContext = {
      canvasWidth: 800,
      canvasHeight: 1000,
      elements: [],
      watermarkImages: new Map(),
      imageVersion: 0,
      measureCache: new WeakMap(),
      measureContext: null,
      interaction: null,
      dragPreview: null,
      rotationPreview: null,
      panelTab: "sticker",
      activePagePath: "/page1.jpg",
    }

    const { result } = renderHook(() => {
      const [draft, setDraft] = useState(() => makeSettings([makeElement({ id: "e1" }), makeElement({ id: "e2" })]))
      const [selectedIds, setSelectedIds] = useState<string[]>(["e1", "e2"])
      const [panelTab, setPanelTab] = useState<PanelTab>("sticker")
      const [railView, setRailView] = useState<RailView>("layers")
      const draftRef = useRef(draft)
      draftRef.current = draft
      const selectedIdsRef = useRef(selectedIds)
      selectedIdsRef.current = selectedIds
      const panelScopeRef = useRef<"all" | "pages">("pages")
      const interactionRef = useRef<Interaction | null>(null)
      const dragStartRef = useRef<DragStartState | null>(null)
      const marqueeRef = useRef(null)
      const rotationPreviewRef = useRef<RotationPreview>(null)
      const rotationHudRef = useRef<number | null>(null)
      const drawRef = useRef(() => undefined)
      const updateGuides = (_next: EditorGuides) => undefined

      const hook = useWatermarkElements({
        draft,
        setDraft,
        draftRef,
        selectedIds,
        setSelectedIds,
        selectedIdsRef,
        panelTab,
        setPanelTab,
        panelScopeRef,
        activePagePath: "/page1.jpg",
        canvasWidth: 800,
        canvasHeight: 1000,
        editMode: "watermark",
        hasTextDraft: false,
        railView,
        setRailView,
        switchPanelTab: setPanelTab,
        interactionRef,
        dragStartRef,
        marqueeRef,
        setMarqueeRect: () => undefined,
        setHoverHandle: () => undefined,
        updateGuides,
        setHudAngle: () => undefined,
        rotationPreviewRef,
        rotationHudRef,
        getGeometryContext: () => mockGeoCtx,
        drawRef,
      })

      return { draft, selectedIds, railView, hook }
    })

    expect(result.current.hook.canGroup).toBe(true)

    act(() => result.current.hook.groupSelection())
    expect(result.current.draft.elements[0].groupId).toBeTruthy()
    expect(result.current.draft.elements[0].groupId).toBe(result.current.draft.elements[1].groupId)
    expect(result.current.hook.canUngroup).toBe(true)

    act(() => result.current.hook.ungroupSelection())
    expect(result.current.draft.elements.every((el) => el.groupId === undefined)).toBe(true)

    act(() => result.current.hook.addTextSticker())
    expect(result.current.draft.elements.length).toBe(3)
    expect(result.current.selectedIds.length).toBe(1)

    const addedId = result.current.selectedIds[0]
    act(() => result.current.hook.updateElement(addedId, { text: "新内容" }))
    expect(result.current.draft.elements.find((el) => el.id === addedId)?.text).toBe("新内容")

    // 同一个 rail icon 再点一次应折叠收起面板
    act(() => result.current.hook.switchRailView("layers"))
    expect(result.current.railView).toBeNull()

    act(() => result.current.hook.removeElements([addedId]))
    expect(result.current.draft.elements.length).toBe(2)
  })
})
