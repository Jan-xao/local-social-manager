/**
 * 行内文字编辑器规则回归测试。
 *
 * 背景：文字输入既要在失焦时自动保存，又要保证编辑态下回车只换行不提交，
 * 同时点击编辑器自身的工具条不能误触发保存。这里直接测试纯逻辑：
 * 1) 失焦保存判定（外部点击保存 / 内部操作不保存）；
 * 2) 输入内容规范化与空内容判定（含换行保留）；
 * 3) 点击位置 + 文本块尺寸 → 元素中心百分比。
 *
 * 运行：node --test tests（Node 22.18+ 支持直接导入 .ts）
 */
import test from "node:test"
import assert from "node:assert/strict"

import {
  normalizeTextDraftValue,
  hasSavableText,
  countTextLines,
  shouldSaveOnTextBlur,
  computeTextPlacement,
} from "../src/lib/text-editing.ts"

test("点击页面其他区域失焦：应触发自动保存", () => {
  assert.equal(
    shouldSaveOnTextBlur({ pointerDownInsideEditor: false, focusStaysInEditor: false }),
    true,
    "点击画布/右侧面板应保存",
  )
})

test("点击编辑器内部（工具条、字体下拉、取色器）：不触发保存", () => {
  assert.equal(
    shouldSaveOnTextBlur({ pointerDownInsideEditor: true, focusStaysInEditor: false }),
    false,
    "编辑器内部指针操作不应保存",
  )
  assert.equal(
    shouldSaveOnTextBlur({ pointerDownInsideEditor: false, focusStaysInEditor: true }),
    false,
    "焦点仍落在编辑器内部时不应保存",
  )
})

test("连续输入 / 快速切换焦点：判定结果稳定且互斥", () => {
  const cases = [
    { pointerDownInsideEditor: false, focusStaysInEditor: false, expected: true },
    { pointerDownInsideEditor: false, focusStaysInEditor: true, expected: false },
    { pointerDownInsideEditor: true, focusStaysInEditor: false, expected: false },
    { pointerDownInsideEditor: true, focusStaysInEditor: true, expected: false },
  ]
  for (const item of cases) {
    assert.equal(
      shouldSaveOnTextBlur(item),
      item.expected,
      `内部点击=${item.pointerDownInsideEditor} / 焦点在内=${item.focusStaysInEditor}`,
    )
  }
})

test("回车换行：换行符被完整保留，行数正确增长", () => {
  const text = "第一行\n第二行"
  assert.equal(normalizeTextDraftValue(text), text, "换行不应被去掉")
  assert.equal(countTextLines(text), 2, "两行文本应数出 2 行")
  assert.equal(countTextLines("第一行\n第二行\n第三行"), 3)
  assert.equal(countTextLines("单行"), 1)
  assert.equal(countTextLines(""), 1, "空内容按 1 行处理，保证输入框高度")
  // Windows 换行同样只算一行分隔
  assert.equal(countTextLines("a\r\nb"), 2)
})

test("行尾空格被清理，但行内空格与换行保留", () => {
  assert.equal(normalizeTextDraftValue("你好世界   "), "你好世界")
  assert.equal(normalizeTextDraftValue("a b\t"), "a b")
  assert.equal(normalizeTextDraftValue("第一行  \n第二行"), "第一行  \n第二行", "只清理整段末尾")
})

test("空内容 / 纯空白不生成元素", () => {
  assert.equal(hasSavableText(""), false)
  assert.equal(hasSavableText("   "), false)
  assert.equal(hasSavableText("\n\n"), false, "只有换行也视为空")
  assert.equal(hasSavableText(" 你好 "), true)
  assert.equal(hasSavableText("第一行\n第二行"), true)
})

test("落笔位置：单行文本左上角与点击点一致", () => {
  const placement = computeTextPlacement({
    clickX: 100,
    clickY: 120,
    textWidth: 80,
    textHeight: 28,
    pageWidth: 420,
    pageHeight: 560,
  })
  // 中心 = (140, 134) → 百分比 33.3333% / 23.9286%
  assert.equal(placement.xPercent, 33.3333)
  assert.equal(placement.yPercent, 23.9286)
})

test("多行文本：高度翻倍后中心点随之下移", () => {
  const single = computeTextPlacement({
    clickX: 0,
    clickY: 0,
    textWidth: 60,
    textHeight: 28.8,
    pageWidth: 420,
    pageHeight: 560,
  })
  const double = computeTextPlacement({
    clickX: 0,
    clickY: 0,
    textWidth: 60,
    textHeight: 57.6,
    pageWidth: 420,
    pageHeight: 560,
  })
  assert.ok(double.yPercent > single.yPercent, "两行文本中心应更靠下")
  // 点击点（左上角）反推：中心 - 一半高度 = 原始点击位置
  const pageY = 560
  const backToTop = (double.yPercent / 100) * pageY - 57.6 / 2
  assert.ok(Math.abs(backToTop) < 0.01, "反推的左上角应回到点击点")
})
