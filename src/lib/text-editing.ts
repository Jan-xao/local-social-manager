/**
 * 行内文字编辑器的纯逻辑（与 React / DOM 解耦，便于单元测试）。
 *
 * 这里只放「判定规则」与「坐标换算」：
 * 1) 输入内容规范化、是否值得保存；
 * 2) 失焦时是否应触发保存（区分编辑器内部操作与外部点击）；
 * 3) 点击位置 + 文本块尺寸 → 元素中心点百分比。
 * 编辑器组件与测试共用同一份实现，避免规则漂移。
 */

/** 行内文字的对齐方式：与 PdfWatermarkElement.align 保持一致 */
export type TextAlign = "left" | "center" | "right"

/**
 * 规范化输入内容：
 * 只去掉整段末尾的空格/制表符（用户可能误触空格），保留中间的换行与空格。
 */
export function normalizeTextDraftValue(raw: string): string {
  return raw.replace(/[ \t]+$/g, "")
}

/** 是否存在可保存的内容：纯空白（含只有换行）视为空 */
export function hasSavableText(raw: string): boolean {
  return normalizeTextDraftValue(raw).trim().length > 0
}

/**
 * 文本行数：用于输入框高度与落笔元素高度估算。
 * 兼容 Windows 换行（\r\n），保证换行后输入框和最终元素行数一致。
 */
export function countTextLines(raw: string): number {
  const normalized = raw.replace(/\r\n/g, "\n")
  return Math.max(1, normalized.split("\n").length)
}

/**
 * 失焦时是否应触发保存。
 * - 指针在编辑器内部按下（点工具条、字体下拉、取色器等）不保存，避免边调样式边落笔；
 * - 焦点转移到编辑器内部元素时不保存；
 * - 其余情况（点击画布、其它面板、Tab 移出）都视为完成输入，触发保存。
 */
export function shouldSaveOnTextBlur(options: {
  /** 本次失焦前的 pointerdown 是否发生在编辑器内部 */
  pointerDownInsideEditor: boolean
  /** 失焦后焦点是否仍位于编辑器内部（relatedTarget 判定） */
  focusStaysInEditor: boolean
}): boolean {
  return !options.pointerDownInsideEditor && !options.focusStaysInEditor
}

/**
 * 根据点击位置与文本块尺寸计算元素中心点百分比（保留 4 位小数）。
 * 输入框左上角对齐点击点，所以中心 = 左上角 + 文本块一半。
 * 与画布渲染的「元素中心 + 文本块居中」规则一致。
 */
export function computeTextPlacement(options: {
  /** 点击点在画布中的逻辑坐标（文本块左上角） */
  clickX: number
  clickY: number
  /** 文本块宽高（画布逻辑像素） */
  textWidth: number
  textHeight: number
  /** 画布逻辑宽高 */
  pageWidth: number
  pageHeight: number
}): { xPercent: number; yPercent: number } {
  const round4 = (value: number) => Math.round(value * 10000) / 10000
  return {
    xPercent: round4(((options.clickX + options.textWidth / 2) / options.pageWidth) * 100),
    yPercent: round4(((options.clickY + options.textHeight / 2) / options.pageHeight) * 100),
  }
}
