import test from "node:test"
import assert from "node:assert/strict"
import { buildLayerRows, moveLayerItem, moveLayerRow, selectionBounds } from "../src/components/watermark-editor/layer-order.ts"

// 枚举四个可见层的所有二分编组/独立层配置，并在每个槽位交错插入另一页图层。
test("面板拖动保持成员相对顺序，其他页面固定，两种插入方向与视觉顺序一致", () => {
  const members = row => row.kind === "group" ? row.elements : [row.element]
  for (let pattern = 0; pattern < 3 ** 4; pattern++) {
    const elements = []
    for (let i = 0; i < 4; i++) {
      const group = Math.floor(pattern / 3 ** i) % 3
      elements.push({ id: String(i), visible: true, groupId: group ? String(group) : undefined },
        { id: "hidden-" + i, visible: false, groupId: "1" })
    }
    const visible = e => e.visible
    const visual = elements.filter(visible).reverse()
    const rows = buildLayerRows(visual)
    assert.deepEqual(rows.flatMap(members).map(e => e.id).sort(), ["0","1","2","3"])
    const key = e => e.groupId ? "g:" + e.groupId : e.id
    assert.deepEqual(rows.map(r => r.key), [...new Set(visual.map(key))])
    for (const source of rows) for (const target of rows) for (const where of ["before", "after"]) {
      const result = moveLayerRow(elements, visible, source, target, where)
      if (source === target) { assert.equal(result, elements); continue }
      const after = result.filter(visible).reverse()
      const moved = members(source), anchor = members(target)
      assert.deepEqual(after.filter(e => !moved.includes(e)), visual.filter(e => !moved.includes(e)))
      const index = after.indexOf(moved[0])
      assert.deepEqual(after.slice(index, index + moved.length), moved)
      if (where === "before") assert.equal(after[index + moved.length], anchor[0])
      else assert.equal(after[index - 1], anchor.at(-1))
      for (let i = 1; i < elements.length; i += 2) assert.equal(result[i], elements[i])
    }
  }
})

test("图层边界与每个请求 ID 的首次位置一致，兼容重复或缺失 ID", () => {
  const elements = ["a","a","b","c","b"].map(id => ({ id }))
  for (const a of ["a","b","c","stale"]) for (const b of ["a","b","c","stale"]) {
    const ids = [a,b], indices = ids.map(id => elements.findIndex(e => e.id === id)).filter(i => i >= 0)
    assert.deepEqual(selectionBounds(elements, ids), {
      lowest: indices.length ? Math.min(...indices) : -1, highest: indices.length ? Math.max(...indices) : -1,
    })
  }
})

test("moveLayerItem 支持组外拖入组内、组内拖出组外（含单成员组清理）、组内与整组排序", () => {
  const visible = () => true
  const base = [
    { id: "a", groupId: "g1" },
    { id: "b", groupId: "g1" },
    { id: "c" },
    { id: "d" },
  ]
  // 1. 组外 c 拖入组合 g1 内部（visualOrder 为 d, c, b, a），c 放到 g1 最下面
  const intoGroup = moveLayerItem(base, visible, { kind: "element", id: "c" }, { kind: "group", id: "g1", position: "inside" })
  assert.equal(intoGroup.find((item) => item.id === "c")?.groupId, "g1")
  assert.deepEqual(
    intoGroup.filter((item) => item.groupId === "g1").map((item) => item.id),
    ["c", "a", "b"],
  )

  // 1b. 普通图层 d 拖到普通图层 c 内部，两者合并为新组 g2，且被拖动的 d 在最下面（visualOrder 为 c, d -> 数组为 d, c）
  const mergeIntoNewGroup = moveLayerItem(
    base,
    visible,
    { kind: "element", id: "d" },
    { kind: "element", id: "c", position: "inside" },
    "g2",
  )
  assert.equal(mergeIntoNewGroup.find((item) => item.id === "c")?.groupId, "g2")
  assert.equal(mergeIntoNewGroup.find((item) => item.id === "d")?.groupId, "g2")
  assert.deepEqual(
    mergeIntoNewGroup.filter((item) => item.groupId === "g2").map((item) => item.id),
    ["d", "c"],
  )

  // 2. 组内 b 拖到组外 d 之前，原组 g1 仅剩 a 时自动清理孤立组
  const outToTop = moveLayerItem(base, visible, { kind: "element", id: "b" }, { kind: "element", id: "d", position: "before" })
  assert.equal(outToTop.find((item) => item.id === "b")?.groupId, undefined)
  assert.equal(outToTop.find((item) => item.id === "a")?.groupId, undefined)

  // 3. 组内成员交换顺序（b 移到 a 之后）
  const reorderedInside = moveLayerItem(base, visible, { kind: "element", id: "b" }, { kind: "element", id: "a", position: "after" })
  assert.deepEqual(
    reorderedInside.map((item) => item.id),
    ["b", "a", "c", "d"],
  )
  assert.equal(reorderedInside.find((item) => item.id === "b")?.groupId, "g1")

  // 4. 整组 g1 拖到顶层 d 之前（visualOrder 最顶部，反转回数组末尾）
  const groupMoved = moveLayerItem(base, visible, { kind: "group", id: "g1" }, { kind: "element", id: "d", position: "before" })
  assert.deepEqual(
    groupMoved.map((item) => item.id),
    ["c", "d", "a", "b"],
  )
})
