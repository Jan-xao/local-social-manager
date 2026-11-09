import type { PdfWatermarkElement } from "@/types/desktop"

export type LayerRow =
  | { kind: "element"; key: string; element: PdfWatermarkElement }
  | { kind: "group"; key: string; groupId: string; elements: PdfWatermarkElement[] }

/** 旧草稿中 ID 重复时沿用首次出现的位置。未命中的选择项不参与边界计算。 */
export function selectionBounds(elements: PdfWatermarkElement[], ids: readonly string[]) {
  const missing = new Set(ids)
  let lowest = -1
  let highest = -1
  for (let index = 0; index < elements.length && missing.size; index++) {
    if (!missing.delete(elements[index].id)) continue
    if (lowest === -1) lowest = index
    highest = index
  }
  return { lowest, highest }
}

/** 输入顺序即面板自上而下的显示顺序，组行占据首个成员的位置。 */
export function buildLayerRows(visualOrder: PdfWatermarkElement[]) {
  const rows: LayerRow[] = []
  const groups = new Map<string, PdfWatermarkElement[]>()
  for (const element of visualOrder) {
    const groupId = element.groupId
    if (!groupId) {
      rows.push({ kind: "element", key: element.id, element })
      continue
    }
    const members = groups.get(groupId)
    if (members) members.push(element)
    else {
      const elements = [element]
      groups.set(groupId, elements)
      rows.push({ kind: "group", key: `g:${groupId}`, groupId, elements })
    }
  }
  return rows
}

/** 只重排当前面板占用的草稿槽位，其他页面和作用域保持原位。 */
export function moveLayerRow(
  elements: PdfWatermarkElement[],
  visible: (element: PdfWatermarkElement) => boolean,
  source: LayerRow,
  target: LayerRow,
  position: "before" | "after",
) {
  const rowIds = (row: LayerRow) => new Set(row.kind === "group" ? row.elements.map(e => e.id) : [row.element.id])
  const sourceIds = rowIds(source)
  const targetIds = rowIds(target)
  if ([...targetIds].some(id => sourceIds.has(id))) return elements
  const visualOrder = elements.filter(visible).reverse()
  const moving = visualOrder.filter(e => sourceIds.has(e.id))
  const rest = visualOrder.filter(e => !sourceIds.has(e.id))
  const matches = (element: PdfWatermarkElement) => targetIds.has(element.id)
  const anchor = position === "before" ? rest.findIndex(matches) : rest.findLastIndex(matches)
  if (!moving.length || anchor < 0) return elements
  const index = position === "before" ? anchor : anchor + 1
  const ordered = [...rest.slice(0, index), ...moving, ...rest.slice(index)].reverse()
  let cursor = 0
  return elements.map(element => visible(element) ? ordered[cursor++] : element)
}

export type LayerDropPosition = "before" | "after" | "inside"

export interface MoveLayerEndpoint {
  kind: "element" | "group"
  id: string
}

/** 清理只剩 1 个成员的孤立编组，避免拖出成员后残留无效的 Group (1) */
function cleanupSingletonGroups(elements: PdfWatermarkElement[]): PdfWatermarkElement[] {
  const counts = new Map<string, number>()
  for (const element of elements) {
    if (element.groupId) {
      counts.set(element.groupId, (counts.get(element.groupId) ?? 0) + 1)
    }
  }
  let changed = false
  const next = elements.map((element) => {
    if (element.groupId && (counts.get(element.groupId) ?? 0) < 2) {
      changed = true
      return { ...element, groupId: undefined }
    }
    return element
  })
  return changed ? next : elements
}

/**
 * 任意拖拽排序与跨组移动：
 * - 单个图层可拖到组外/组内任意位置（自动更新或清除 groupId）；
 * - 单个图层可拖入组合行内部（inside），放在该组最下面；
 * - 单个图层可拖到普通图层内部（inside），自动与目标图层合并为新分组，被拖动的在最下面；
 * - 整个组合可在顶层任意排序（不嵌套进其他组）。
 */
export function moveLayerItem(
  elements: PdfWatermarkElement[],
  visible: (element: PdfWatermarkElement) => boolean,
  source: MoveLayerEndpoint,
  target: MoveLayerEndpoint & { position: LayerDropPosition },
  newGroupId?: string,
): PdfWatermarkElement[] {
  const visualOrder = elements.filter(visible).reverse()
  if (visualOrder.length === 0) return elements

  if (source.kind === "group") {
    const moving = visualOrder.filter((element) => element.groupId === source.id)
    if (moving.length === 0) return elements
    const rest = visualOrder.filter((element) => element.groupId !== source.id)

    let anchor = -1
    let placeAfter = target.position === "after"
    if (target.kind === "group") {
      if (target.id === source.id) return elements
      const matches = (element: PdfWatermarkElement) => element.groupId === target.id
      anchor = placeAfter ? rest.findLastIndex(matches) : rest.findIndex(matches)
    } else {
      const targetElement = rest.find((element) => element.id === target.id)
      if (!targetElement) return elements
      if (targetElement.groupId) {
        if (targetElement.groupId === source.id) return elements
        const matches = (element: PdfWatermarkElement) => element.groupId === targetElement.groupId
        anchor = placeAfter ? rest.findLastIndex(matches) : rest.findIndex(matches)
      } else {
        anchor = rest.findIndex((element) => element.id === target.id)
      }
    }

    if (anchor < 0) return elements
    const index = placeAfter ? anchor + 1 : anchor
    const ordered = [...rest.slice(0, index), ...moving, ...rest.slice(index)].reverse()
    let cursor = 0
    return elements.map((element) => (visible(element) ? ordered[cursor++] : element))
  }

  // source.kind === "element"
  if (target.kind === "element" && target.id === source.id) return elements
  const sourceElement = visualOrder.find((element) => element.id === source.id)
  if (!sourceElement) return elements

  const rest = visualOrder.filter((element) => element.id !== source.id)
  let insertIndex = -1
  let nextGroupId: string | undefined
  let targetGroupUpgrade: { targetId: string; groupId: string } | null = null

  if (target.kind === "group") {
    const firstIdx = rest.findIndex((element) => element.groupId === target.id)
    const lastIdx = rest.findLastIndex((element) => element.groupId === target.id)
    if (firstIdx < 0 || lastIdx < 0) return elements
    if (target.position === "inside") {
      nextGroupId = target.id
      // 拖入组合内部时放在该组最下面
      insertIndex = lastIdx + 1
    } else if (target.position === "before") {
      nextGroupId = undefined
      insertIndex = firstIdx
    } else {
      nextGroupId = undefined
      insertIndex = lastIdx + 1
    }
  } else {
    const targetIdx = rest.findIndex((element) => element.id === target.id)
    if (targetIdx < 0) return elements
    const targetElement = rest[targetIdx]
    if (target.position === "inside") {
      const resolvedGroupId = targetElement.groupId ?? newGroupId
      if (!resolvedGroupId) return elements
      nextGroupId = resolvedGroupId
      if (!targetElement.groupId) {
        targetGroupUpgrade = { targetId: targetElement.id, groupId: resolvedGroupId }
      }
      // 被拖动的放在目标（或目标所在组）最下面
      if (targetElement.groupId) {
        const lastGroupIdx = rest.findLastIndex((element) => element.groupId === targetElement.groupId)
        insertIndex = lastGroupIdx >= 0 ? lastGroupIdx + 1 : targetIdx + 1
      } else {
        insertIndex = targetIdx + 1
      }
    } else {
      nextGroupId = targetElement.groupId
      insertIndex = target.position === "before" ? targetIdx : targetIdx + 1
    }
  }

  if (insertIndex < 0) return elements
  const updatedRest = targetGroupUpgrade
    ? rest.map((element) =>
        element.id === targetGroupUpgrade.targetId ? { ...element, groupId: targetGroupUpgrade.groupId } : element,
      )
    : rest
  const movedElement: PdfWatermarkElement =
    sourceElement.groupId === nextGroupId ? sourceElement : { ...sourceElement, groupId: nextGroupId }
  const ordered = [...updatedRest.slice(0, insertIndex), movedElement, ...updatedRest.slice(insertIndex)].reverse()
  let cursor = 0
  const updated = elements.map((element) => (visible(element) ? ordered[cursor++] : element))
  return cleanupSingletonGroups(updated)
}
