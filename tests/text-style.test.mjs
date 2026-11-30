/**
 * 文字样式导出回归测试。
 *
 * 背景：字体、字号、粗细、斜体、下划线/删除线和颜色都会写进 PDF 的内联样式，
 * 一旦序列化出错（非法颜色、未夹取的字重、未转义的字体引号）就会导致导出与预览不一致。
 * 这里直接测试纯函数 buildTextInlineStyle，覆盖默认值与各种组合。
 *
 * 运行：npm run build:electron && npm test
 */
import test from "node:test"
import assert from "node:assert/strict"
import { createRequire } from "node:module"

const require = createRequire(import.meta.url)
const { buildTextInlineStyle } = require("../dist-electron/text-style.cjs")

test("默认样式：系统字体、600 字重、黑色、无装饰", () => {
  const style = buildTextInlineStyle({})
  assert.match(style, /font-weight:600/)
  assert.match(style, /font-style:normal/)
  assert.match(style, /color:#111111/)
  assert.ok(style.includes("font-family:"), "应输出字体族")
  // 默认字体栈里的引号会被转义，这里只校验关键字体名存在
  assert.ok(style.includes("PingFang SC"), "空字体应回落到默认字体栈")
  assert.ok(!style.includes("text-decoration-line"), "未开启装饰时不应输出 text-decoration-line")
})

test("自定义样式：字重、斜体、下划线 + 删除线、颜色与字体族全部生效", () => {
  const style = buildTextInlineStyle({
    fontFamily: '"Songti SC", "SimSun", serif',
    fontWeight: 800,
    italic: true,
    underline: true,
    strike: true,
    color: "#dc2626",
  })
  assert.match(style, /font-weight:800/)
  assert.match(style, /font-style:italic/)
  assert.match(style, /color:#dc2626/)
  assert.match(style, /text-decoration-line:underline line-through/)
  assert.match(style, /text-decoration-thickness:0\.06em/)
  assert.match(style, /text-underline-offset:0\.12em/)
  // 字体族里的引号必须转义，避免破坏 style 属性
  assert.ok(style.includes("&quot;Songti SC&quot;"), "字体引号应做 HTML 转义")
})

test("非法颜色与越界字重会被安全兜底", () => {
  const style = buildTextInlineStyle({ color: "red; background:url(x)", fontWeight: 1234 })
  assert.match(style, /color:#111111/, "非法颜色应回落默认色")
  assert.match(style, /font-weight:900/, "字重应夹取到 900")
  assert.ok(!style.includes("url("), "非法颜色不得注入其它 CSS")
})

test("字重会取整到 100 的倍数，避免非标准档位", () => {
  assert.match(buildTextInlineStyle({ fontWeight: 450 }), /font-weight:500/)
  assert.match(buildTextInlineStyle({ fontWeight: 20 }), /font-weight:100/)
})

test("只开启下划线时不输出删除线", () => {
  const style = buildTextInlineStyle({ underline: true })
  assert.match(style, /text-decoration-line:underline(;|$)/)
  assert.ok(!style.includes("line-through"), "不应出现删除线")
})
