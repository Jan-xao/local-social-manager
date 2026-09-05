export type MediaType = "image" | "video" | "text"
export type TypeFilter = "all" | "image" | "video"
export type SelectableMediaType = Exclude<TypeFilter, "all">
export type ViewMode = "grid" | "list"
export type SortMode = "date-desc" | "modified-desc" | "title"

export interface MediaItem {
  id: string
  name: string
  /** 相对作品库根目录的路径（如「9.9/日常__20260914-153012/1.png」），同时作为界面 id 使用 */
  path: string
  /** 磁盘绝对路径：预览走 media:// 协议，读写/删除交给主进程 */
  absolutePath: string
  type: MediaType
  size: number
  modified: number
  text: string
}

/**
 * 用户在详情页新挑选、尚未落盘的媒体文件。
 * 与原实现（File 对象）不同，这里直接携带磁盘绝对路径：
 * 既可以直接用 media:// 预览，也能在主进程里直接复制落盘，无需把文件内容搬进内存。
 */
export interface NewMediaFile {
  name: string
  absolutePath: string
  type: Exclude<MediaType, "text">
  size: number
  modified: number
}

export interface WorkItem {
  id: string
  title: string
  /** 相对作品库根目录的路径（形如「日期目录/作品文件夹」），同时作为界面 id 使用 */
  path: string
  /** 作品文件夹的磁盘绝对路径 */
  absolutePath: string
  dateLabel: string
  dateKey: string | null
  /** 作品文件夹在磁盘上的真实名字（带「__时间戳」后缀），所有磁盘操作都用它，界面展示则用 title */
  directoryName: string
  files: MediaItem[]
  imageFiles: MediaItem[]
  videoFiles: MediaItem[]
  textFiles: MediaItem[]
  primaryText: string
  size: number
  modified: number
}

export interface WorkCounts {
  all: number
  image: number
  video: number
}

export interface DateActivity {
  dateKey: string
  workCount: number
  fileCount: number
}

/** 扫描完成后的创作数据简报 */
export interface ScanSummary {
  totalWorks: number
  totalImages: number
  totalVideos: number
  totalFiles: number
  activeDays: number
  longestStreak: number
  earliestDate: string
  latestDate: string
}
