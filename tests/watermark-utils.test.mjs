/**
 * 水印编辑器纯数学与排版规则单元测试。
 *
 * 运行：node --test tests
 */
import test from "node:test"
import assert from "node:assert/strict"

import {
  clampNumber,
  wrapRotation,
  snapRotation,
  finalizeRotation,
  normalizeSelection,
  computeTileGrid,
  computeTileCenters,
  isBlankDrawingGesture,
  formatEstimate,
  snapImageOffsets,
} from "../src/components/watermark-editor/math.ts"

test("clampNumber：合法数字夹取，非法值回退默认值", () => {
  assert.equal(clampNumber(150, 0, 100, 50), 100)
  assert.equal(clampNumber(-10, 0, 100, 50), 0)
  assert.equal(clampNumber("42", 0, 100, 50), 42)
  assert.equal(clampNumber("abc", 0, 100, 50), 50)
  assert.equal(clampNumber(Number.NaN, 0, 100, 50), 50)
})

test("wrapRotation 与 finalizeRotation：±180° 连续环绕且取整", () => {
  assert.equal(wrapRotation(181), -179)
  assert.equal(wrapRotation(-181), 179)
  assert.equal(wrapRotation(540), 180)
  assert.equal(finalizeRotation(181.4), -179)
  assert.equal(finalizeRotation(-181.6), 178)
})

test("snapRotation：进入吸附阈值贴齐参考角，未超滞回区不脱离", () => {
  assert.deepEqual(snapRotation(43, null), { angle: 45, snap: 45 })
  assert.deepEqual(snapRotation(50, 45), { angle: 45, snap: 45 }) // 5° <= 8° 滞回区
  assert.deepEqual(snapRotation(54, 45), { angle: 54, snap: null }) // 9° > 8° 脱离
  assert.deepEqual(snapRotation(12, null), { angle: 12, snap: null })
})

test("normalizeSelection：剔除无效 id 并自动展开整组元素", () => {
  const elements = [
    { id: "a", groupId: "g1" },
    { id: "b", groupId: "g1" },
    { id: "c" },
  ]
  assert.deepEqual(normalizeSelection(["a", "missing"], elements), ["a", "b"])
  assert.deepEqual(normalizeSelection(["c", "b"], elements), ["c", "b", "a"])
})

test("computeTileGrid 与 computeTileCenters：常规格子排版对称且上限受控", () => {
  const grid = computeTileGrid({ tileGap: 10 }, { boxWidth: 100, boxHeight: 100 }, 420, 560)
  assert.equal(grid.gap, 42)
  assert.equal(grid.columns, 2)
  assert.equal(grid.rows, 3)

  const { centers, overflow } = computeTileCenters({ tileGap: 10 }, { boxWidth: 100, boxHeight: 100 }, 420, 560)
  assert.equal(overflow, false)
  assert.equal(centers.length, 6)

  const extreme = computeTileCenters({ tileGap: 0 }, { boxWidth: 1, boxHeight: 1 }, 420, 560)
  assert.equal(extreme.overflow, true)
  assert.equal(extreme.centers.length, 2000)
})

test("isBlankDrawingGesture：区分误点击与有效手势", () => {
  assert.equal(isBlankDrawingGesture({ tool: "pencil", points: [{ x: 10, y: 10 }, { x: 11, y: 11 }] }), true)
  assert.equal(isBlankDrawingGesture({ tool: "pencil", points: [{ x: 10, y: 10 }, { x: 20, y: 10 }] }), false)
  assert.equal(isBlankDrawingGesture({ tool: "rect", points: [{ x: 10, y: 10 }, { x: 14, y: 30 }] }), true)
  assert.equal(isBlankDrawingGesture({ tool: "rect", points: [{ x: 10, y: 10 }, { x: 30, y: 30 }] }), false)
  assert.equal(isBlankDrawingGesture({ tool: "line", points: [{ x: 10, y: 10 }, { x: 13, y: 14 }] }), true)
  assert.equal(isBlankDrawingGesture({ tool: "arrow", points: [{ x: 10, y: 10 }, { x: 20, y: 10 }] }), false)
})

test("formatEstimate 与 snapImageOffsets：体积格式化与底图居中吸附", () => {
  assert.equal(formatEstimate(2.5 * 1024 * 1024), "2.50 MB")
  assert.equal(formatEstimate(1.5 * 1024 * 1024 * 1024), "1.50 GB")

  const snapped = snapImageOffsets(1, -1, 420, 560, { width: 420, height: 560 })
  assert.equal(snapped.x, 0)
  assert.equal(snapped.y, 0)
  assert.deepEqual(snapped.guides, { v: [210], h: [280] })

  const clamped = snapImageOffsets(120, -120, 420, 560, { width: 420, height: 560 })
  assert.equal(clamped.x, 100)
  assert.equal(clamped.y, -100)
})
