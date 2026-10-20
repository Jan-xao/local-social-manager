import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { toast } from "sonner"

import { formatScanSummaryLine } from "@/lib/library-display"
import {
  loadLastDirectoryId,
  loadRecentDirectories,
  rememberDirectory,
  removeRecentDirectory,
  type RecentDirectory,
} from "@/lib/recent-directories"
import type { ScanSummary } from "@/types/media"

interface UseRecentDirectoriesOptions {
  chooseLibraryDirectory: () => Promise<{ path: string; name: string; summary: ScanSummary } | null>
  openDirectory: (nextRootPath: string, nextRootName: string) => Promise<{ path: string; name: string; summary: ScanSummary }>
}

/**
 * 管理最近打开的作品库历史记录、启动自动打开逻辑及历史移除确认态。
 */
export function useRecentDirectories({ chooseLibraryDirectory, openDirectory }: UseRecentDirectoriesOptions) {
  const [recentDirectories, setRecentDirectories] = useState<RecentDirectory[]>([])
  const [currentRecentId, setCurrentRecentId] = useState("")
  // 作品库选择下拉菜单的打开状态（切换成功后主动关闭）
  const [libraryPopoverOpen, setLibraryPopoverOpen] = useState(false)
  // 待从历史记录中移除的作品库条目（不为 null 时弹出确认弹窗）
  const [recordToRemove, setRecordToRemove] = useState<RecentDirectory | null>(null)
  const autoOpenAttemptedRef = useRef(false)

  useEffect(() => {
    if (autoOpenAttemptedRef.current) return
    autoOpenAttemptedRef.current = true

    // 每次启动读取历史记录，并尝试自动打开「上次使用」的作品库
    // Electron 主进程直接读写磁盘，不再需要浏览器那种目录授权校验
    void (async () => {
      try {
        const recent = await loadRecentDirectories()
        setRecentDirectories(recent)
        const lastId = await loadLastDirectoryId()
        const lastDirectory = recent.find((entry) => entry.id === lastId)
        if (!lastDirectory) return

        setCurrentRecentId(lastDirectory.id)
        try {
          const { summary } = await openDirectory(lastDirectory.path, lastDirectory.name)
          toast.success(`已自动打开"${lastDirectory.name}"`, {
            description: formatScanSummaryLine(summary),
          })
        } catch (error) {
          toast.error(error instanceof Error ? `自动打开失败：${error.message}` : "自动打开上次文件夹失败。")
        }
      } catch {
        // 历史记录读取失败时应用仍可正常使用
      }
    })()
  }, [openDirectory])

  const recentDirectoriesRef = useRef(recentDirectories)
  recentDirectoriesRef.current = recentDirectories
  const currentRecentIdRef = useRef(currentRecentId)
  currentRecentIdRef.current = currentRecentId

  const chooseDirectory = useCallback(async () => {
    try {
      // Electron 下由系统目录选择框直接返回真实磁盘路径与文件夹名
      const picked = await chooseLibraryDirectory()
      if (!picked) return
      const recent = await rememberDirectory(picked.path, picked.name)
      setRecentDirectories(recent)
      setCurrentRecentId(picked.path)
      toast.success("✅ 扫描完成", {
        description: `${picked.name} · ${formatScanSummaryLine(picked.summary)}`,
      })
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") return
      toast.error(error instanceof Error ? error.message : "读取目录失败。")
    }
  }, [chooseLibraryDirectory])

  const openRecentDirectory = useCallback(async (id: string) => {
    // 点击的就是当前正在使用的作品库：不做任何操作，用户能看到右侧 ✓ 反馈即可
    if (id === currentRecentIdRef.current) return
    const entry = recentDirectoriesRef.current.find((item) => item.id === id)
    if (!entry) return
    try {
      const { summary } = await openDirectory(entry.path, entry.name)
      const recent = await rememberDirectory(entry.path, entry.name)
      setRecentDirectories(recent)
      setCurrentRecentId(entry.id)
      setLibraryPopoverOpen(false)
      toast.success(`已切换到"${entry.name}"`, {
        description: formatScanSummaryLine(summary),
      })
    } catch (error) {
      toast.error(error instanceof Error ? `打开失败：${error.message}` : "打开最近文件夹失败。")
    }
  }, [openDirectory])

  /** 从历史记录中移除某条作品库（只删本地记录，不碰磁盘） */
  const removeRecentRecord = useCallback(async (id: string) => {
    try {
      const next = await removeRecentDirectory(id)
      setRecentDirectories(next)
      // 如果用户删掉的是当前打开的目录对应的记录，仅更新显示状态（不自动关闭作品库）
      toast.success("已从历史记录中移除。")
    } catch (error) {
      toast.error(error instanceof Error ? `移除失败：${error.message}` : "移除历史记录失败。")
    }
  }, [])

  return useMemo(() => ({
    recentDirectories,
    currentRecentId,
    libraryPopoverOpen,
    setLibraryPopoverOpen,
    recordToRemove,
    setRecordToRemove,
    chooseDirectory,
    openRecentDirectory,
    removeRecentRecord,
  }), [
    chooseDirectory,
    currentRecentId,
    libraryPopoverOpen,
    openRecentDirectory,
    recentDirectories,
    recordToRemove,
    removeRecentRecord,
  ])
}
