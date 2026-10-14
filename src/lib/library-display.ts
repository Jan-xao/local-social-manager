import type { ScanSummary, WorkItem } from "@/types/media"

/**
 * 把绝对路径缩写为 ~ 开头的相对路径：
 * - POSIX：/Users/xxx 开头时替换为 ~
 * - Windows：C:\Users\xxx 或 C:/Users/xxx 开头时替换为 ~
 * - 非用户目录的绝对路径保持原样
 */
export function abbreviatePath(path: string) {
  const trimmed = path.trim()
  if (!trimmed) return ""
  // macOS / Linux：/Users/xxx 或 /home/xxx 前缀
  const posixMatch = trimmed.match(/^(\/(Users|home)\/[^/\\]+)([/\\]|$)/)
  if (posixMatch) return `~${trimmed.slice(posixMatch[1].length) || ""}`
  // Windows：C:\Users\xxx 或 C:/Users/xxx 前缀
  const winMatch = trimmed.match(/^([a-z]:[\\/]Users[\\/][^\\/]+)([\\/]|$)/i)
  if (winMatch) return `~${trimmed.slice(winMatch[1].length) || ""}`
  return trimmed
}

/**
 * 文件夹首字母占位块的颜色调色板：
 * 参考 Trae / VSCode 最近项目列表，使用柔和的浅色系背景 + 同色系稍深文字，
 * 避免过饱和刺眼，同时在浅色 / 深色主题下都有足够对比度。
 */
export const folderAvatarPalette: Array<{ bg: string; fg: string }> = [
  { bg: "bg-rose-400 dark:bg-rose-500", fg: "text-white" },
  { bg: "bg-orange-400 dark:bg-orange-500", fg: "text-white" },
  { bg: "bg-amber-500 dark:bg-amber-600", fg: "text-white" },
  { bg: "bg-lime-500 dark:bg-lime-600", fg: "text-white" },
  { bg: "bg-emerald-500 dark:bg-emerald-600", fg: "text-white" },
  { bg: "bg-teal-500 dark:bg-teal-600", fg: "text-white" },
  { bg: "bg-cyan-500 dark:bg-cyan-600", fg: "text-white" },
  { bg: "bg-sky-500 dark:bg-sky-600", fg: "text-white" },
  { bg: "bg-blue-500 dark:bg-blue-600", fg: "text-white" },
  { bg: "bg-indigo-500 dark:bg-indigo-600", fg: "text-white" },
  { bg: "bg-violet-500 dark:bg-violet-600", fg: "text-white" },
  { bg: "bg-purple-500 dark:bg-purple-600", fg: "text-white" },
  { bg: "bg-fuchsia-500 dark:bg-fuchsia-600", fg: "text-white" },
  { bg: "bg-pink-400 dark:bg-pink-500", fg: "text-white" },
]

/**
 * 简单稳定哈希：对文件夹名每个字符累加并取模，保证同一个文件夹每次取到的颜色都一样（不会因刷新跳动）。
 */
export function pickFolderAvatarColor(name: string) {
  let hash = 0
  for (let i = 0; i < name.length; i++) hash = (hash * 31 + name.charCodeAt(i)) >>> 0
  return folderAvatarPalette[hash % folderAvatarPalette.length]
}

/** 格式化 ScanSummary 为 toast description 字符串，多行展示核心创作数据 */
export function formatScanSummaryLine(summary: {
  totalWorks: number
  totalImages: number
  totalVideos: number
  activeDays: number
  longestStreak: number
}) {
  const parts: string[] = []
  parts.push(`📦 ${summary.totalWorks} 个作品`)
  if (summary.totalImages) parts.push(`🖼️ ${summary.totalImages} 图`)
  if (summary.totalVideos) parts.push(`🎬 ${summary.totalVideos} 视频`)
  if (summary.activeDays) parts.push(`📆 ${summary.activeDays} 天活跃`)
  if (summary.longestStreak > 1) parts.push(`🔥 连更 ${summary.longestStreak} 天`)
  return parts.join(" · ")
}

/** 给定 works 数组，计算 ScanSummary（纯函数，供扫描完成与状态派生共用） */
export function computeScanSummary(works: WorkItem[]): ScanSummary {
  let totalImages = 0
  let totalVideos = 0
  let totalFiles = 0
  const dateSet = new Set<string>()
  for (const work of works) {
    totalImages += work.imageFiles.length
    totalVideos += work.videoFiles.length
    totalFiles += work.files.length
    if (work.dateKey) dateSet.add(work.dateKey)
  }

  const sortedKeys = [...dateSet].sort()
  // 最长连更：按日期排序后，统计最长连续（相邻日期差为 1 天）的区间长度
  let longestStreak = 0
  let currentStreak = 0
  let prevTs: number | null = null
  const DAY_MS = 24 * 60 * 60 * 1000
  for (const key of sortedKeys) {
    const ts = new Date(key).getTime()
    if (prevTs !== null && ts - prevTs === DAY_MS) {
      currentStreak += 1
    } else {
      currentStreak = 1
    }
    if (currentStreak > longestStreak) longestStreak = currentStreak
    prevTs = ts
  }

  return {
    totalWorks: works.length,
    totalImages,
    totalVideos,
    totalFiles,
    activeDays: sortedKeys.length,
    longestStreak,
    earliestDate: sortedKeys[0] ?? "",
    latestDate: sortedKeys[sortedKeys.length - 1] ?? "",
  }
}
