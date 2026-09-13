export type MediaType = "image" | "video" | "text"

/** 支持的图片扩展名（与原实现一致） */
const imageExtensions = new Set(["jpg", "jpeg", "png", "webp", "gif", "bmp", "avif"])
/** 支持的视频扩展名（与原实现一致） */
const videoExtensions = new Set(["mp4", "webm", "mov", "m4v", "avi", "mkv"])
/** 取小写扩展名（不含点） */
function extensionOf(name: string) {
  const index = name.lastIndexOf(".")
  return index < 0 ? "" : name.slice(index + 1).toLowerCase()
}

/** 按文件名判断媒体类型；非图片/视频/TXT 返回 null */
export function mediaTypeOf(name: string): MediaType | null {
  const extension = extensionOf(name)
  if (imageExtensions.has(extension)) return "image"
  if (videoExtensions.has(extension)) return "video"
  if (extension === "txt") return "text"
  return null
}

function isValidDate(year: number, month: number, day: number) {
  const date = new Date(year, month - 1, day)
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day
}

function toDateKey(year: number, month: number, day: number) {
  if (!isValidDate(year, month, day)) return null
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`
}

/**
 * 支持常见日期目录名：
 * 2026-09-09 / 2026.9.9 / 2026_9_9 / 2026年9月9日 / 20260909 / 9.9 / 9-9 / 9月9日。
 * 没有年份时按当前年份解析。
 */
export function parseDateFolderName(name: string, fallbackYear = new Date().getFullYear()) {
  const value = name.trim()

  const compact = value.match(/^(\d{4})(\d{2})(\d{2})$/)
  if (compact) return toDateKey(Number(compact[1]), Number(compact[2]), Number(compact[3]))

  const full = value.match(/^(\d{4})\s*(?:[-._/]|年)\s*(\d{1,2})\s*(?:[-._/]|月)\s*(\d{1,2})\s*日?$/)
  if (full) return toDateKey(Number(full[1]), Number(full[2]), Number(full[3]))

  const short = value.match(/^(\d{1,2})\s*(?:[-._/]|月)\s*(\d{1,2})\s*日?$/)
  if (short) return toDateKey(fallbackYear, Number(short[1]), Number(short[2]))

  return null
}

/**
 * —— 作品文件夹的「磁盘名 / 显示标题」约定 ——
 * 磁盘上的作品文件夹统一命名为：作品标题__YYYYMMDD-HHmmss（如「日常__20260914-153012」）。
 * 时间戳后缀仅用于保证磁盘目录名唯一，因此同一个标题可以反复创建；
 * 扫描时会去掉后缀，用户始终只看到纯标题，但在访达里能看到创建时间。
 * 双下划线「__」是刻意选择的分隔符：几乎不会与用户手动命名的文件夹撞格式。
 * 历史老文件夹没有此后缀时原样显示标题。
 */
const timestampedFolderPattern = /^(?<title>.*?)__(?<stamp>\d{8}-\d{6})(?:_(?<seq>\d+))?$/

/** 从磁盘文件夹名解析界面显示标题：命中「标题__时间戳」约定就去掉后缀，否则原样返回 */
export function displayTitleOfFolderName(directoryName: string) {
  const matched = timestampedFolderPattern.exec(directoryName)
  // 标题捕获组为空（如文件夹恰好叫「__20260914-120000」）时不当作约定格式，原样显示
  return matched?.groups?.title || directoryName
}
