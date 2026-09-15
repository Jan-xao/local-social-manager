/**
 * 本地作品库目录变更监听（带 800ms 防抖与内部噪音过滤）。
 *
 * 过滤掉应用自身高频写入的 data/records、.DS_Store 与 *.tmp 文件，
 * 当用户在访达/资源管理器外部增删改作品时自动通知渲染层静默刷新。
 */

import * as fs from "node:fs"
import * as path from "node:path"
import { logWarn } from "./logger.cjs"

const WATCH_DEBOUNCE_MS = 800

function isIgnoredWatchTarget(relativeName: string): boolean {
  if (!relativeName) return false
  const normalized = relativeName.replaceAll("\\", "/")
  const base = path.posix.basename(normalized)
  if (base === ".DS_Store" || base.endsWith(".tmp") || base.includes(".tmp-")) {
    return true
  }
  if (
    normalized === "data/records" ||
    normalized.startsWith("data/records/") ||
    normalized.includes("/data/records/")
  ) {
    return true
  }
  return false
}

export class LibraryWatcherManager {
  private watchers: fs.FSWatcher[] = []
  private currentRoot: string | null = null
  private debounceTimer: NodeJS.Timeout | null = null

  watch(rootPath: string, onChange: () => void) {
    const resolved = path.resolve(rootPath)
    if (this.currentRoot === resolved && this.watchers.length > 0) {
      return
    }
    this.unwatch()
    this.currentRoot = resolved

    const scheduleChange = (filename: string | Buffer | null) => {
      const rel = typeof filename === "string" ? filename : filename ? filename.toString("utf8") : ""
      if (isIgnoredWatchTarget(rel)) return
      if (this.debounceTimer) clearTimeout(this.debounceTimer)
      this.debounceTimer = setTimeout(() => {
        this.debounceTimer = null
        onChange()
      }, WATCH_DEBOUNCE_MS)
    }

    try {
      const watcher = fs.watch(resolved, { recursive: true }, (_eventType, filename) => {
        scheduleChange(filename)
      })
      watcher.on("error", (error) => {
        logWarn("watcher", "递归目录监听异常", error)
      })
      this.watchers.push(watcher)
      return
    } catch (error) {
      logWarn("watcher", "递归目录监听不可用，降级为单层监听", error)
    }

    // 平台不支持 recursive: true 时的轻量降级
    const fallbackDirs = [resolved, path.join(resolved, "works")]
    for (const dir of fallbackDirs) {
      try {
        if (!fs.existsSync(dir)) continue
        const watcher = fs.watch(dir, (_eventType, filename) => {
          scheduleChange(filename)
        })
        watcher.on("error", (err) => {
          logWarn("watcher", "目录监听异常", err)
        })
        this.watchers.push(watcher)
      } catch (err) {
        logWarn("watcher", `无法监听目录 ${dir}`, err)
      }
    }
  }

  unwatch() {
    if (this.debounceTimer) {
      clearTimeout(this.debounceTimer)
      this.debounceTimer = null
    }
    for (const watcher of this.watchers) {
      try {
        watcher.close()
      } catch {
        // 忽略重复关闭异常
      }
    }
    this.watchers = []
    this.currentRoot = null
  }
}
