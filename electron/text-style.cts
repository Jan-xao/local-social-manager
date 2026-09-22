/**
 * 文字样式 → 内联 CSS（纯函数，供 PDF 导出与单元测试复用）。
 *
 * 独立成模块的原因：
 * 1) pdf.cts 依赖 electron，无法在普通 Node 测试环境直接引用；
 * 2) 字体样式是导出正确性的关键，抽成纯函数后可以做回归测试。
 */

/** 默认字体栈：与渲染层画布、导出模板的 font-family 保持一致 */
export const DEFAULT_TEXT_FONT_FAMILY =
  'system-ui, -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif'

/** 默认文字颜色 */
export const DEFAULT_TEXT_COLOR = "#111111"

/** 文字样式输入：与 PdfWatermarkElement 的字体字段保持一致 */
export interface TextStyleInput {
  fontFamily?: string
  fontWeight?: number
  italic?: boolean
  underline?: boolean
  strike?: boolean
  color?: string
  /** 文字水平对齐：缺省居中，与画布渲染保持一致 */
  align?: "left" | "center" | "right"
  /** 文字大小写：upper 时整体转大写 */
  textCase?: "none" | "upper"
  /** 行距增量：0 表示默认 1.2，数值为在 1.2 基础上增加的百分比 */
  lineHeight?: number
  /** 字母间距：占字号的百分比 */
  letterSpacing?: number
}

/** 数值夹取：防止脏数据生成非法 CSS */
function clamp(value: number, min: number, max: number) {
  if (!Number.isFinite(value)) return min
  return Math.min(max, Math.max(min, value))
}

/** HTML 属性转义：字体族里可能带引号，直接拼进 style 会破坏属性 */
export function escapeStyleValue(value: string) {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;")
}

/**
 * 生成文字元素的内联样式字符串（不含分号结尾）。
 * - 字体族：缺省回落到系统默认字体栈；
 * - 字重：夹取到 100–900 并取整到 100 的倍数；
 * - 颜色：只接受标准 #rrggbb，非法值回落默认色；
 * - 下划线/删除线：用 text-decoration-line 组合表达。
 */
export function buildTextInlineStyle(element: TextStyleInput): string {
  const fontFamily =
    typeof element.fontFamily === "string" && element.fontFamily.trim()
      ? element.fontFamily
      : DEFAULT_TEXT_FONT_FAMILY
  const fontWeight = Math.round(clamp(Number(element.fontWeight ?? 600), 100, 900) / 100) * 100
  const color =
    typeof element.color === "string" && /^#[0-9a-fA-F]{6}$/.test(element.color)
      ? element.color
      : DEFAULT_TEXT_COLOR
  const decorations = [element.underline ? "underline" : "", element.strike ? "line-through" : ""].filter(Boolean)
  // 对齐方式：只接受三种合法取值，缺省居中（与画布一致）
  const align =
    element.align === "left" || element.align === "right" ? element.align : "center"
  // 行距：默认 1.2，叠加用户输入的百分比增量
  const lineHeight = 1.2 + clamp(Number(element.lineHeight ?? 0), 0, 200) / 100
  // 字母间距：占字号百分比，换算成 em
  const letterSpacing = clamp(Number(element.letterSpacing ?? 0), 0, 100) / 100

  return [
    `font-family:${escapeStyleValue(fontFamily)}`,
    `font-weight:${fontWeight}`,
    `font-style:${element.italic ? "italic" : "normal"}`,
    `color:${color}`,
    `text-align:${align}`,
    `line-height:${lineHeight.toFixed(3)}`,
    `letter-spacing:${letterSpacing.toFixed(3)}em`,
    `text-transform:${element.textCase === "upper" ? "uppercase" : "none"}`,
    decorations.length > 0 ? `text-decoration-line:${decorations.join(" ")}` : "",
    // Chromium 打印对这两个属性支持良好，用于控制线条粗细与下划线间距
    decorations.length > 0 ? "text-decoration-thickness:0.06em" : "",
    decorations.length > 0 ? "text-underline-offset:0.12em" : "",
  ]
    .filter(Boolean)
    .join(";")
}
