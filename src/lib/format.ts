import type { MediaType } from "@/types/media"

export function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`

  const units = ["KB", "MB", "GB", "TB"]
  let unitIndex = -1
  let value = bytes

  do {
    value /= 1024
    unitIndex += 1
  } while (value >= 1024 && unitIndex < units.length - 1)

  const digits = value >= 100 ? 0 : value >= 10 ? 1 : 2
  return `${value.toFixed(digits)} ${units[unitIndex]}`
}

export function formatDate(timestamp: number) {
  return new Date(timestamp).toLocaleString("zh-CN", { hour12: false })
}

export function mediaTypeLabel(type: MediaType) {
  if (type === "image") return "图片"
  if (type === "video") return "视频"
  return "TXT"
}

export function parentPath(path: string) {
  const index = path.lastIndexOf("/")
  return index === -1 ? "根目录" : path.slice(0, index)
}
