/**
 * 底图几何计算（纯函数，无任何运行时依赖）。
 *
 * Canvas 与 PDF 共用 contain、中心缩放和百分比偏移。
 */
export interface ImageBoxInput {
  /** 页面宽度（与预览画布同一套坐标单位） */
  pageWidth: number
  /** 页面高度 */
  pageHeight: number
  /** 图片原始宽度 */
  imageWidth: number
  /** 图片原始高度 */
  imageHeight: number
  /** 相对 contain 的缩放倍率（1 = 完整显示） */
  scale: number
  /** 水平偏移（页面宽度百分比，正值向右） */
  offsetXPercent: number
  /** 垂直偏移（页面高度百分比，正值向下） */
  offsetYPercent: number
}

/** 使用页面的逻辑单位计算底图矩形。 */
export function computeImageRect(input: ImageBoxInput) {
  // 完整显示（contain）时的缩放系数，再叠加用户设置的倍率
  const fit = Math.min(input.pageWidth / input.imageWidth, input.pageHeight / input.imageHeight) * input.scale
  const width = input.imageWidth * fit
  const height = input.imageHeight * fit
  // 图片中心 = 页面中心 + 百分比偏移
  const centerX = input.pageWidth / 2 + (input.offsetXPercent / 100) * input.pageWidth
  const centerY = input.pageHeight / 2 + (input.offsetYPercent / 100) * input.pageHeight
  return { width, height, left: centerX - width / 2, top: centerY - height / 2 }
}

export function computeImageBox(input: ImageBoxInput) {
  const rect = computeImageRect(input)
  return {
    widthPercent: (rect.width / input.pageWidth) * 100,
    heightPercent: (rect.height / input.pageHeight) * 100,
    leftPercent: (rect.left / input.pageWidth) * 100,
    topPercent: (rect.top / input.pageHeight) * 100,
  }
}
