import type { RecentDirectoryRecord } from "@/types/desktop"

/**
 * 「最近打开的作品库」记录。
 *
 * 网页版原先用 IndexedDB 保存目录句柄（浏览器拿不到真实磁盘路径，还要额外维护一份
 * 「根目录 id → 本机绝对路径」映射，并要求用户手动填写）。
 * 桌面版由主进程直接持久化到 userData/recent-directories.json，记录里就带真实绝对路径，
 * 因此这里只剩下一层薄薄的转发，不再需要 IndexedDB / localStorage。
 */
export type RecentDirectory = RecentDirectoryRecord

/** 读取最近打开目录列表（按最近使用时间倒序） */
export function loadRecentDirectories(): Promise<RecentDirectory[]> {
  return window.desktop.recent.load()
}

/** 记住一个刚打开/新建的目录（以绝对路径去重），并同时更新「最后使用」标记 */
export function rememberDirectory(rootPath: string, name: string): Promise<RecentDirectory[]> {
  return window.desktop.recent.remember({ path: rootPath, name })
}

/**
 * 从历史记录中移除指定条目（只删记录，不删磁盘文件）。
 * 若移除后历史为空，主进程会一并清掉「上次打开的 id」，下次启动就不会尝试自动打开。
 */
export function removeRecentDirectory(id: string): Promise<RecentDirectory[]> {
  return window.desktop.recent.remove(id)
}

/** 读取「最后使用」的目录 id（即绝对路径）；不存在时返回空字符串 */
export function loadLastDirectoryId(): Promise<string> {
  return window.desktop.recent.getLastId()
}
