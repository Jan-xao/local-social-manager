import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from "react"

import {
  desktopApi,
  getLibraryStructureInfo,
  migrateLibraryStructure,
  scanWorkLibrary,
} from "@/lib/file-system"
import { computeScanSummary } from "@/lib/library-display"
import {
  buildWorkSearchIndex,
  computeWorkCounts,
  filterAndSortWorks,
  filterBaseWorks,
} from "@/lib/work-query"
import type { LibraryStructureInfo } from "@/types/desktop"
import type { DateActivity, ScanSummary, SelectableMediaType, SortMode, ViewMode, WorkCounts, WorkItem } from "@/types/media"

export function useMediaLibrary() {
  // 作品库根目录的真实磁盘绝对路径与显示名（Electron 下由系统选择框直接给出，无需用户手动填写）
  const [rootPath, setRootPath] = useState<string | null>(null)
  const [rootName, setRootName] = useState("")
  // 作品库目录结构：用于判断是否展示「整理目录」入口（旧结构才展示）
  const [structure, setStructure] = useState<LibraryStructureInfo | null>(null)
  const [works, setWorks] = useState<WorkItem[]>([])
  // 内容类型筛选使用两个互斥集合维护：
  // includeTypes 中的所有类型作品必须“都包含”（AND）；excludeTypes 中的类型作品必须“都不包含”
  const [includeTypes, setIncludeTypes] = useState<SelectableMediaType[]>([])
  const [excludeTypes, setExcludeTypes] = useState<SelectableMediaType[]>([])
  const [selectedDateKeys, setSelectedDateKeys] = useState<string[]>([])
  const [viewMode, setViewMode] = useState<ViewMode>("grid")
  const [query, setQuery] = useState("")
  const [sortMode, setSortMode] = useState<SortMode>("date-desc")
  const [isScanning, setIsScanning] = useState(false)
  const scanRequestIdRef = useRef(0)
  const rootPathRef = useRef<string | null>(null)
  rootPathRef.current = rootPath

  // 延迟搜索词：输入框保持即时跟手，大规模检索与排序在低优先级渲染中完成
  const deferredQuery = useDeferredValue(query)

  // 仅在作品集合变化时构建一次小写检索索引，避免每次按键重复分配字符串
  const searchIndex = useMemo(() => buildWorkSearchIndex(works), [works])

  /**
   * 基准集合：只应用关键词、日期等“非内容类型”筛选条件。
   * 右侧的图片/视频 facet 数量始终基于该集合计算，
   * 这样切换包含/排除时数量不会跟着变化，避免筛选过程中数字跳动造成理解困难。
   */
  const baseWorks = useMemo(
    () => filterBaseWorks(works, searchIndex, selectedDateKeys, deferredQuery),
    [works, searchIndex, selectedDateKeys, deferredQuery],
  )

  // 内容类型 facet 计数：单遍统计，不受 includeTypes / excludeTypes 影响
  const counts = useMemo<WorkCounts>(() => computeWorkCounts(baseWorks), [baseWorks])

  const dateActivity = useMemo<DateActivity[]>(() => {
    const map = new Map<string, DateActivity>()
    for (const work of works) {
      if (!work.dateKey) continue
      const current = map.get(work.dateKey) ?? { dateKey: work.dateKey, workCount: 0, fileCount: 0 }
      current.workCount += 1
      current.fileCount += work.files.length
      map.set(work.dateKey, current)
    }
    return [...map.values()].sort((a, b) => a.dateKey.localeCompare(b.dateKey))
  }, [works])

  /** 扫描完成后的数据简报：统计作品数、媒体数、活跃天数、最长连更 */
  const scanSummary = useMemo<ScanSummary>(() => computeScanSummary(works), [works])

  const filteredWorks = useMemo(
    () => filterAndSortWorks(baseWorks, includeTypes, excludeTypes, sortMode),
    [baseWorks, includeTypes, excludeTypes, sortMode],
  )

  const scan = useCallback(async (targetRootPath: string) => {
    const requestId = ++scanRequestIdRef.current
    setIsScanning(true)
    try {
      // Electron 主进程直接读写磁盘，不再有浏览器那种「授权句柄」概念，无需再校验权限
      const scanned = await scanWorkLibrary(targetRootPath)
      if (requestId !== scanRequestIdRef.current) {
        return computeScanSummary(scanned)
      }
      setWorks(scanned)
      // 同步目录结构：空库新建首个作品后会变成 organized，旧库迁移后同理
      try {
        const nextStructure = await getLibraryStructureInfo(targetRootPath)
        if (requestId === scanRequestIdRef.current) {
          setStructure(nextStructure)
        }
      } catch {
        if (requestId === scanRequestIdRef.current) {
          setStructure(null)
        }
      }
      return computeScanSummary(scanned)
    } finally {
      if (requestId === scanRequestIdRef.current) {
        setIsScanning(false)
      }
    }
  }, [])

  const openDirectory = useCallback(async (nextRootPath: string, nextRootName: string) => {
    setRootPath(nextRootPath)
    setRootName(nextRootName)
    setSelectedDateKeys([])
    const summary = await scan(nextRootPath)
    return { path: nextRootPath, name: nextRootName, summary }
  }, [scan])

  /** 弹出系统目录选择框并打开所选作品库；用户取消时返回 null */
  const chooseDirectory = useCallback(async () => {
    // desktopApi() 会在浏览器预览模式下抛出可读提示，而不是 undefined 报错
    const picked = await desktopApi().pickDirectory()
    if (!picked) return null
    return openDirectory(picked.path, picked.name)
  }, [openDirectory])

  const rescan = useCallback(async () => {
    const currentRootPath = rootPathRef.current
    if (!currentRootPath) {
      const empty: ScanSummary = {
        totalWorks: 0, totalImages: 0, totalVideos: 0, totalFiles: 0,
        activeDays: 0, longestStreak: 0, earliestDate: "", latestDate: "",
      }
      return empty
    }
    return scan(currentRootPath)
  }, [scan])

  /**
   * 一键整理目录：把根目录下的日期文件夹移入 works/，然后重新扫描。
   * 重新扫描后 work.id 会带上 works/ 前缀，调用方需要重新定位选中项。
   */
  const migrateStructure = useCallback(async () => {
    const currentRootPath = rootPathRef.current
    if (!currentRootPath) return null
    const result = await migrateLibraryStructure(currentRootPath)
    const summary = await scan(currentRootPath)
    return { result, summary }
  }, [scan])

  useEffect(() => {
    if (!rootPath || typeof window.desktop?.watchLibrary !== "function") return
    void window.desktop.watchLibrary(rootPath).catch((error) => {
      console.warn("[watcher] 启动目录监听失败：", error)
    })
    return () => {
      void window.desktop?.unwatchLibrary?.().catch(() => undefined)
    }
  }, [rootPath])

  const clearTypeFilters = useCallback(() => {
    setIncludeTypes([])
    setExcludeTypes([])
  }, [])

  return useMemo(() => ({
    rootPath,
    rootName,
    structure,
    works,
    filteredWorks,
    counts,
    dateActivity,
    scanSummary,
    selectedDateKeys,
    setSelectedDateKeys,
    includeTypes,
    setIncludeTypes,
    excludeTypes,
    setExcludeTypes,
    clearTypeFilters,
    viewMode,
    setViewMode,
    query,
    setQuery,
    sortMode,
    setSortMode,
    isScanning,
    chooseDirectory,
    openDirectory,
    rescan,
    migrateStructure,
  }), [
    chooseDirectory,
    clearTypeFilters,
    counts,
    dateActivity,
    excludeTypes,
    filteredWorks,
    includeTypes,
    isScanning,
    migrateStructure,
    openDirectory,
    query,
    rescan,
    rootName,
    rootPath,
    scanSummary,
    selectedDateKeys,
    sortMode,
    structure,
    viewMode,
    works,
  ])
}
