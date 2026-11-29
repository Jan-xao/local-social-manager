/**
 * 导出 / 预览几何一致性回归测试。
 *
 * 背景：导出端曾使用 CSS 的 object-fit + transform 摆放底图，预览端使用 Canvas 数值公式，
 * 两者在取整与缩放口径上会产生偏差，导致导出结果比预览更大或出现裁切。
 * Canvas 和 PDF 共用几何实现。以下保留旧版裁切的具体回归样例。
 *
 * 运行：npm run build:electron && npm test
 */
import test from "node:test"
import assert from "node:assert/strict"
import { createRequire } from "node:module"

const require = createRequire(import.meta.url)
// 使用编译产物：electron/geometry.cts 编译后输出 CommonJS
const { computeImageBox } = require("../dist-electron/geometry.cjs")

/** 接近比较（浮点误差容忍） */
function assertClose(actual, expected, message) {
  assert.ok(Math.abs(actual - expected) < 1e-9, `${message}：期望 ${expected}，实际 ${actual}`)
}

test("3:4 页面 + 正方形图片：完整显示并垂直居中", () => {
  const box = computeImageBox({
    pageWidth: 420,
    pageHeight: 560,
    imageWidth: 400,
    imageHeight: 400,
    scale: 1,
    offsetXPercent: 0,
    offsetYPercent: 0,
  })
  // 宽度撑满、高度按比例（400/560），上下留白各 12.5%
  assertClose(box.widthPercent, 100, "宽度应撑满页面")
  assertClose(box.heightPercent, (420 / 560) * 100, "高度按图片比例")
  assertClose(box.leftPercent, 0, "水平居中")
  assertClose(box.topPercent, 12.5, "垂直居中")
  // 关键回归点：底部留白必须与顶部一致，避免导出时底部被裁切
  assertClose(100 - box.topPercent - box.heightPercent, box.topPercent, "上下留白应对称")
})

test("偏移按页面百分比生效：X 10% / Y -10%", () => {
  const box = computeImageBox({
    pageWidth: 420,
    pageHeight: 560,
    imageWidth: 400,
    imageHeight: 400,
    scale: 1,
    offsetXPercent: 10,
    offsetYPercent: -10,
  })
  assertClose(box.leftPercent, 10, "水平偏移 10%")
  assertClose(box.topPercent, 2.5, "垂直偏移 -10% 后应上移")
})

test("缩放 200%：尺寸翻倍且以页面中心放大", () => {
  const box = computeImageBox({
    pageWidth: 420,
    pageHeight: 560,
    imageWidth: 400,
    imageHeight: 400,
    scale: 2,
    offsetXPercent: 0,
    offsetYPercent: 0,
  })
  assertClose(box.widthPercent, 200, "宽度翻倍")
  assertClose(box.heightPercent, (840 / 560) * 100, "高度翻倍")
  assertClose(box.leftPercent, -50, "居中放大后左边为负")
  assertClose(box.topPercent, 12.5 - 37.5, "垂直居中放大后顶部上移")
})

test("底图中心在多种缩放与偏移配置下保持对齐", () => {
  const cases = [
    { pageWidth: 420, pageHeight: 560, imageWidth: 1080, imageHeight: 1440, scale: 1, offsetXPercent: 0, offsetYPercent: 0 },
    { pageWidth: 420, pageHeight: 560, imageWidth: 1080, imageHeight: 1350, scale: 1.25, offsetXPercent: -8, offsetYPercent: 6 },
    { pageWidth: 420, pageHeight: 420, imageWidth: 900, imageHeight: 1600, scale: 1, offsetXPercent: 0, offsetYPercent: 0 },
    { pageWidth: 420, pageHeight: 672, imageWidth: 1200, imageHeight: 800, scale: 3, offsetXPercent: 33.3, offsetYPercent: -12.5 },
  ]
  for (const input of cases) {
    const exported = computeImageBox(input)
    // 图片中心必须等于「页面中心 + 偏移」，这是预览与导出共同的对齐基准
    const centerX = exported.leftPercent + exported.widthPercent / 2
    const centerY = exported.topPercent + exported.heightPercent / 2
    assertClose(centerX, 50 + input.offsetXPercent, "水平中心位置")
    assertClose(centerY, 50 + input.offsetYPercent, "垂直中心位置")
    // 无垂直偏移时，上下留白必须对称（导出底部不裁切的回归保护）
    if (input.offsetYPercent === 0) {
      assertClose(
        100 - exported.topPercent - exported.heightPercent,
        exported.topPercent,
        "上下留白应一致",
      )
    }
  }
})
