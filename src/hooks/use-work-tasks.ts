import { createElement, useCallback, useMemo, useRef, useState } from "react"
import { FolderOpen } from "lucide-react"
import { toast } from "sonner"

import {
  cancelPdfExport as cancelPdfExportIpc,
  cancelZipPackaging as cancelZipPackagingIpc,
  canExportWorkToPdf,
  createWorkFromDraft,
  deleteWorkFolder,
  exportWorkToPdf,
  exportWorksToPdf,
  packageWorksToZip,
  recordLibraryEvent,
  saveWorkDraft,
  type DraftMediaFile,
} from "@/lib/file-system"
import { formatBytes } from "@/lib/format"
import { formatScanSummaryLine } from "@/lib/library-display"
import type { LibraryMigrationResult, LibraryStructureInfo, PdfWatermarkSettings } from "@/types/desktop"
import type { MediaItem, ScanSummary, WorkItem } from "@/types/media"

interface UseWorkTasksOptions {
  rootPath: string | null
  structure: LibraryStructureInfo | null
  works: WorkItem[]
  rescan: () => Promise<ScanSummary>
  migrateStructure: () => Promise<{ result: LibraryMigrationResult; summary: ScanSummary } | null>
  selectedWorks: WorkItem[]
  exitSelectMode: () => void
}

/**
 * 统一管理作品详情编辑/新建、单条与批量删除、Zip 打包、PDF 导出及旧库目录整理任务。
 */
export function useWorkTasks({
  rootPath,
  structure,
  works,
  rescan,
  migrateStructure,
  selectedWorks,
  exitSelectMode,
}: UseWorkTasksOptions) {
  const [selectedWorkId, setSelectedWorkId] = useState<string | null>(null)
  const [workOpen, setWorkOpen] = useState(false)
  const [creatingNew, setCreatingNew] = useState(false)
  const [workToDelete, setWorkToDelete] = useState<WorkItem | null>(null)
  const [deleting, setDeleting] = useState(false)

  // 打包进行中的进度（processed/total 为源文件字节）；null 表示空闲
  const [packaging, setPackaging] = useState<{ processed: number; total: number } | null>(null)
  // 待批量删除的作品快照；null 表示确认弹窗关闭
  const [batchDelete, setBatchDelete] = useState<WorkItem[] | null>(null)
  // 批量删除进行中（禁用弹窗按钮，防止重复提交）
  const [batchDeleting, setBatchDeleting] = useState(false)
  // PDF 导出设置弹窗的目标：null 表示弹窗关闭；works 为本次要导出的作品（单个或批量）
  const [pdfTarget, setPdfTarget] = useState<{ works: WorkItem[]; label: string } | null>(null)
  // 批量导出进度：null 表示空闲；processed/total 为已完成 / 总作品数
  const [pdfExporting, setPdfExporting] = useState<{ processed: number; total: number; title: string } | null>(null)
  // 目录整理确认弹窗开关与整理进行中状态
  const [migrateOpen, setMigrateOpen] = useState(false)
  const [migrating, setMigrating] = useState(false)
  const zipCanceledByUserRef = useRef(false)
  const pdfCanceledByUserRef = useRef(false)

  const selectedWork = useMemo(() => {
    if (creatingNew && rootPath) {
      const today = new Date().toLocaleDateString("sv-SE")
      return {
        id: "__new__",
        title: "",
        path: "",
        dateLabel: today,
        dateKey: today,
        absolutePath: rootPath,
        directoryName: "",
        files: [],
        imageFiles: [],
        videoFiles: [],
        textFiles: [],
        primaryText: "",
        size: 0,
        modified: 0,
      } satisfies WorkItem
    }
    return works.find((work) => work.id === selectedWorkId) ?? null
  }, [creatingNew, rootPath, works, selectedWorkId])

  // 打包进度百分比（只在整数变化时才更新状态，避免高频重渲染）
  const packagingPct =
    packaging && packaging.total > 0 ? Math.min(100, Math.floor((packaging.processed / packaging.total) * 100)) : 0

  // 旧结构，或新结构下仍有未迁移的日期文件夹时，展示「整理目录」按钮
  const legacyStructure =
    structure && (structure.structure === "legacy" || structure.dateFolderCount > 0)
      ? structure
      : null

  async function rescanLibrary() {
    try {
      const summary = await rescan()
      toast.success("重新扫描完成", {
        description: formatScanSummaryLine(summary),
      })
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "重新扫描失败。")
    }
  }

  const openWork = useCallback((work: WorkItem) => {
    setCreatingNew(false)
    setSelectedWorkId(work.id)
    setWorkOpen(true)
  }, [])

  function openNewWork() {
    setCreatingNew(true)
    setSelectedWorkId(null)
    setWorkOpen(true)
  }

  /** 在系统的访达 / 资源管理器中打开作品所在的文件夹 */
  const openWorkFolder = useCallback((work: WorkItem) => {
    void window.desktop.revealInFolder(work.absolutePath).catch((error) => {
      toast.error(error instanceof Error ? `打开文件夹失败：${error.message}` : "打开文件夹失败。")
    })
  }, [])

  /** 打开单个作品的 PDF 导出设置弹窗（卡片/列表入口都走这里） */
  const requestExportPdf = useCallback((work: WorkItem) => {
    if (!canExportWorkToPdf(work)) {
      toast.error("该作品含视频或没有图片，无法导出 PDF。")
      return
    }
    setPdfTarget({ works: [work], label: `作品《${work.title}》 · ${work.imageFiles.length} 张图片` })
  }, [])

  /** 批量打包下载：把指定作品流式写入 zip，进度展示在操作条按钮上 */
  async function batchDownload(targetWorks: WorkItem[]) {
    if (packaging || pdfExporting) return
    if (targetWorks.length === 0) {
      toast.error("请先选择要打包的作品。")
      return
    }
    zipCanceledByUserRef.current = false
    setPackaging({ processed: 0, total: targetWorks.reduce((total, work) => total + work.size, 0) })
    let lastPct = -1
    try {
      const result = await packageWorksToZip(targetWorks, (processed, total) => {
        const pct = total > 0 ? Math.floor((processed / total) * 100) : 0
        if (pct !== lastPct) {
          lastPct = pct
          setPackaging({ processed, total })
        }
      })
      toast.success(`已打包 ${targetWorks.length} 个作品`, {
        description: `${result.fileName} · ${result.fileCount} 个文件 · ${formatBytes(result.totalBytes)}`,
      })
      // 记录关键操作：打包下载（失败不影响主流程）
      void recordLibraryEvent(rootPath, "work.package", {
        count: targetWorks.length,
        fileCount: result.fileCount,
        totalBytes: result.totalBytes,
      })
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") {
        if (zipCanceledByUserRef.current) toast.info("已取消打包。")
        return
      }
      toast.error(error instanceof Error ? `打包失败：${error.message}` : "打包失败：未知错误。", { duration: 8000 })
    } finally {
      zipCanceledByUserRef.current = false
      setPackaging(null)
    }
  }

  function cancelPackaging() {
    if (!packaging) return
    zipCanceledByUserRef.current = true
    void cancelZipPackagingIpc().catch(() => undefined)
  }

  /** 批量导出 PDF：自动跳过含视频 / 没有图片的作品，然后打开设置弹窗 */
  function requestBatchExportPdf() {
    if (packaging || pdfExporting || batchDeleting) return
    if (selectedWorks.length === 0) {
      toast.error("请先选择要导出的作品。")
      return
    }
    const eligible = selectedWorks.filter(canExportWorkToPdf)
    if (eligible.length === 0) {
      toast.error("所选作品都无法导出 PDF（需包含图片且不含视频）。")
      return
    }
    // 明确告诉用户跳过了多少个不可导出的作品
    const skipped = selectedWorks.length - eligible.length
    if (skipped > 0) toast.info(`已自动跳过 ${skipped} 个含视频或无图片的作品。`)
    setPdfTarget({ works: eligible, label: `批量导出 ${eligible.length} 个作品` })
  }

  /** 设置弹窗点击「开始导出」：关闭弹窗后按单个 / 批量两种方式执行 */
  async function confirmPdfExport(settings: PdfWatermarkSettings) {
    const target = pdfTarget
    if (!target) return
    // 先收起设置弹窗，由系统保存框接管后续交互
    setPdfTarget(null)

    // —— 单个作品：弹出保存对话框，生成一个 PDF ——
    if (target.works.length === 1) {
      try {
        const result = await exportWorkToPdf(target.works[0], settings)
        toast.success("已导出 PDF", {
          // 附带本次使用的压缩档位，便于核对设置是否生效
          description: `${result.fileName} · ${result.pageCount} 页 · ${formatBytes(result.totalBytes)} · 压缩档位 ${
            settings.exportQuality >= 100 ? "100（无损）" : settings.exportQuality
          }`,
          // 提示停留更久，方便用户点击文件夹图标定位导出结果
          duration: 8000,
          action: {
            // 只展示一个文件夹图标，不加文字按钮
            label: createElement(
              "span",
              { className: "flex items-center", title: "在文件夹中显示" },
              createElement(FolderOpen, { className: "size-4" }),
              createElement("span", { className: "sr-only" }, "在文件夹中显示"),
            ),
            onClick: () => {
              // 在访达 / 资源管理器中选中刚导出的 PDF 文件
              void window.desktop.revealInFolder(result.filePath)
            },
          },
        })
        // 记录关键操作：单个作品 PDF 导出
        void recordLibraryEvent(rootPath, "pdf.export", {
          count: 1,
          fileName: result.fileName,
          pages: result.pageCount,
          totalBytes: result.totalBytes,
        })
      } catch (error) {
        // 用户取消保存框：静默返回
        if (error instanceof DOMException && error.name === "AbortError") return
        toast.error(error instanceof Error ? `导出失败：${error.message}` : "导出失败：未知错误。", { duration: 8000 })
      }
      return
    }

    // —— 批量：选择输出目录，每个作品生成一个独立 PDF ——
    pdfCanceledByUserRef.current = false
    setPdfExporting({ processed: 0, total: target.works.length, title: target.works[0]?.title ?? "" })
    try {
      const result = await exportWorksToPdf(target.works, settings, (processed, total, title) => {
        setPdfExporting({ processed, total, title })
      })
      const failed = result.failed ?? []
      const failedSummary = failed
        .slice(0, 3)
        .map((item) => `《${item.title}》：${item.reason}`)
        .join("；")
      const openDirAction = {
        // 与单个导出一致，只展示文件夹图标
        label: createElement(
          "span",
          { className: "flex items-center", title: "在文件夹中显示" },
          createElement(FolderOpen, { className: "size-4" }),
          createElement("span", { className: "sr-only" }, "在文件夹中显示"),
        ),
        onClick: () => {
          void window.desktop.revealInFolder(result.directory)
        },
      }
      if (failed.length > 0 && result.fileCount === 0) {
        toast.error(`批量导出失败（${failed.length} 个作品）`, {
          description: failedSummary,
          duration: 8000,
        })
      } else if (failed.length > 0) {
        toast.warning(`已导出 ${result.fileCount} 个 PDF，${failed.length} 个失败`, {
          description: `${result.directory} · 失败：${failedSummary}`,
          duration: 8000,
          action: openDirAction,
        })
      } else {
        toast.success(`已导出 ${result.fileCount} 个 PDF`, {
          description: `${result.directory} · 共 ${result.pageCount} 页`,
          // 批量导出目标是目录，点击图标在访达中定位该目录
          duration: 8000,
          action: openDirAction,
        })
      }
      // 记录关键操作：批量 PDF 导出
      void recordLibraryEvent(rootPath, "pdf.export", {
        count: result.fileCount,
        failedCount: failed.length,
        pages: result.pageCount,
        directory: result.directory,
      })
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") {
        if (pdfCanceledByUserRef.current) toast.info("已取消批量 PDF 导出。")
        return
      }
      toast.error(error instanceof Error ? `导出失败：${error.message}` : "导出失败：未知错误。", { duration: 8000 })
    } finally {
      pdfCanceledByUserRef.current = false
      setPdfExporting(null)
    }
  }

  function cancelPdfExport() {
    if (!pdfExporting) return
    pdfCanceledByUserRef.current = true
    void cancelPdfExportIpc().catch(() => undefined)
  }

  /** 点击悬浮条“删除”：拍快照并弹出确认框 */
  function requestBatchDelete() {
    if (packaging || batchDeleting || pdfExporting) return
    if (selectedWorks.length === 0) {
      toast.error("请先选择要删除的作品。")
      return
    }
    // 拍快照，弹窗内容不受后续勾选变化影响
    setBatchDelete(selectedWorks)
  }

  /** 确认批量删除：逐个删除文件夹，单个失败不影响其他作品，最后统一重新扫描 */
  async function confirmBatchDelete() {
    const snapshot = batchDelete
    if (!snapshot || snapshot.length === 0) return
    setBatchDeleting(true)
    let success = 0
    const failed: string[] = []
    try {
      for (const work of snapshot) {
        try {
          await deleteWorkFolder(work)
          success += 1
        } catch {
          // 记录失败项标题（优先用作品名，没有则退回文件夹名），继续删除其余作品
          failed.push(work.title || work.directoryName)
        }
      }
      // 删除后重新扫描，让列表与磁盘保持一致
      await rescan()
      setBatchDelete(null)
      exitSelectMode()
      // 记录关键操作：批量删除
      void recordLibraryEvent(rootPath, "work.delete", {
        count: success,
        failed: failed.length,
      })
      if (failed.length === 0) {
        toast.success(`已删除 ${success} 个作品。`)
      } else {
        // 部分失败：成功的删除已生效，展示前 5 个失败项方便用户排查（权限/占用等）
        toast.error(`已删除 ${success} 个，${failed.length} 个删除失败`, {
          description: failed.slice(0, 5).join("、"),
          duration: 8000,
        })
      }
    } finally {
      setBatchDeleting(false)
    }
  }

  async function saveDraft(
    work: WorkItem,
    dateKey: string,
    title: string,
    orderedMedia: DraftMediaFile[],
    textUpdates: Array<{ item: MediaItem; text: string }>,
    draftText: string,
  ) {
    try {
      // 两个保存函数都返回作品落盘后的真实位置（新建时文件夹为“标题__时间戳”，
      // 改名/移动后也可能变化）；不能再用标题拼路径，因为同标题作品现在可以有多个
      let savedLocation: { parentName: string; directoryName: string }
      if (work.id === "__new__") {
        if (!rootPath) throw new Error("尚未选择作品库。")
        savedLocation = await createWorkFromDraft(rootPath, dateKey, title, orderedMedia, draftText)
      } else {
        if (!rootPath) throw new Error("尚未选择作品库。")
        savedLocation = await saveWorkDraft(work, rootPath, dateKey, title, orderedMedia, textUpdates)
      }
      await rescan()
      // 用真实父目录名 + 文件夹名精准定位（列表 id 即“日期文件夹/作品文件夹”）
      setSelectedWorkId(`${savedLocation.parentName}/${savedLocation.directoryName}`)
      setCreatingNew(false)
      toast.success("保存成功，本地文件已按当前顺序更新。")
      // 记录关键操作：新建 / 保存作品
      void recordLibraryEvent(rootPath, work.id === "__new__" ? "work.create" : "work.save", {
        title,
        dateKey,
      })
    } catch (error) {
      toast.error(error instanceof Error ? `保存失败：${error.message}` : "保存失败：未知错误。", { duration: 8000 })
      throw error
    }
  }

  async function deleteWork() {
    if (!workToDelete) return
    setDeleting(true)
    try {
      await deleteWorkFolder(workToDelete)
      if (selectedWorkId === workToDelete.id) {
        setWorkOpen(false)
        setSelectedWorkId(null)
      }
      await rescan()
      setWorkToDelete(null)
      toast.success("作品已删除。")
      // 记录关键操作：删除单个作品
      void recordLibraryEvent(rootPath, "work.delete", {
        count: 1,
        title: workToDelete.title || workToDelete.directoryName,
      })
    } catch (error) {
      toast.error(error instanceof Error ? `删除失败：${error.message}` : "删除失败：未知错误。", { duration: 8000 })
    } finally {
      setDeleting(false)
    }
  }

  /** 一键整理目录：旧库日期文件夹移入 works/，并创建 data/records/ */
  async function migrateLibraryLayout() {
    if (migrating || !rootPath) return
    setMigrating(true)
    try {
      const result = await migrateStructure()
      if (!result) return
      setMigrateOpen(false)
      // 整理后 work.id 会带上 works/ 前缀：关闭详情并清空选中，避免继续指向旧 id
      setWorkOpen(false)
      setSelectedWorkId(null)
      setCreatingNew(false)
      exitSelectMode()
      // 记录关键操作：目录整理
      void recordLibraryEvent(rootPath, "library.migrate", {
        moved: result.result.moved,
        failed: result.result.failed.length,
      })
      if (result.result.failed.length > 0) {
        toast.error(`已整理 ${result.result.moved} 个日期文件夹，${result.result.failed.length} 个未移动`, {
          description: result.result.failed.slice(0, 5).join("、"),
          duration: 8000,
        })
      } else {
        toast.success(`目录已整理：${result.result.moved} 个日期文件夹已移入 works/`)
      }
    } catch (error) {
      toast.error(error instanceof Error ? `整理失败：${error.message}` : "整理失败：未知错误。", { duration: 8000 })
    } finally {
      setMigrating(false)
    }
  }

  const latestActionsRef = useRef({
    rescanLibrary,
    openWork,
    openNewWork,
    openWorkFolder,
    requestExportPdf,
    batchDownload,
    cancelPackaging,
    requestBatchExportPdf,
    confirmPdfExport,
    cancelPdfExport,
    requestBatchDelete,
    confirmBatchDelete,
    saveDraft,
    deleteWork,
    migrateLibraryLayout,
  })
  latestActionsRef.current = {
    rescanLibrary,
    openWork,
    openNewWork,
    openWorkFolder,
    requestExportPdf,
    batchDownload,
    cancelPackaging,
    requestBatchExportPdf,
    confirmPdfExport,
    cancelPdfExport,
    requestBatchDelete,
    confirmBatchDelete,
    saveDraft,
    deleteWork,
    migrateLibraryLayout,
  }

  const stableRescanLibrary = useCallback(() => latestActionsRef.current.rescanLibrary(), [])
  const stableOpenNewWork = useCallback(() => latestActionsRef.current.openNewWork(), [])
  const stableHandleWorkOpenChange = useCallback((value: boolean) => {
    setWorkOpen(value)
    if (!value) setCreatingNew(false)
  }, [])
  const stableBatchDownload = useCallback((targetWorks: WorkItem[]) => latestActionsRef.current.batchDownload(targetWorks), [])
  const stableCancelPackaging = useCallback(() => latestActionsRef.current.cancelPackaging(), [])
  const stableRequestBatchExportPdf = useCallback(() => latestActionsRef.current.requestBatchExportPdf(), [])
  const stableConfirmPdfExport = useCallback((settings: PdfWatermarkSettings) => latestActionsRef.current.confirmPdfExport(settings), [])
  const stableCancelPdfExport = useCallback(() => latestActionsRef.current.cancelPdfExport(), [])
  const stableRequestBatchDelete = useCallback(() => latestActionsRef.current.requestBatchDelete(), [])
  const stableConfirmBatchDelete = useCallback(() => latestActionsRef.current.confirmBatchDelete(), [])
  const stableSaveDraft = useCallback(
    (
      work: WorkItem,
      dateKey: string,
      title: string,
      orderedMedia: DraftMediaFile[],
      textUpdates: Array<{ item: MediaItem; text: string }>,
      draftText: string,
    ) => latestActionsRef.current.saveDraft(work, dateKey, title, orderedMedia, textUpdates, draftText),
    [],
  )
  const stableDeleteWork = useCallback(() => latestActionsRef.current.deleteWork(), [])
  const stableMigrateLibraryLayout = useCallback(() => latestActionsRef.current.migrateLibraryLayout(), [])

  return useMemo(() => ({
    selectedWork,
    workOpen,
    handleWorkOpenChange: stableHandleWorkOpenChange,
    workToDelete,
    setWorkToDelete,
    deleting,
    packaging,
    packagingPct,
    batchDelete,
    setBatchDelete,
    batchDeleting,
    pdfTarget,
    setPdfTarget,
    pdfExporting,
    migrateOpen,
    setMigrateOpen,
    migrating,
    legacyStructure,
    rescanLibrary: stableRescanLibrary,
    openWork,
    openNewWork: stableOpenNewWork,
    openWorkFolder,
    requestExportPdf,
    batchDownload: stableBatchDownload,
    cancelPackaging: stableCancelPackaging,
    requestBatchExportPdf: stableRequestBatchExportPdf,
    confirmPdfExport: stableConfirmPdfExport,
    cancelPdfExport: stableCancelPdfExport,
    requestBatchDelete: stableRequestBatchDelete,
    confirmBatchDelete: stableConfirmBatchDelete,
    saveDraft: stableSaveDraft,
    deleteWork: stableDeleteWork,
    migrateLibraryLayout: stableMigrateLibraryLayout,
  }), [
    batchDelete,
    batchDeleting,
    deleting,
    legacyStructure,
    migrateOpen,
    migrating,
    openWork,
    openWorkFolder,
    packaging,
    packagingPct,
    pdfExporting,
    pdfTarget,
    requestExportPdf,
    selectedWork,
    stableBatchDownload,
    stableCancelPackaging,
    stableCancelPdfExport,
    stableConfirmBatchDelete,
    stableConfirmPdfExport,
    stableDeleteWork,
    stableHandleWorkOpenChange,
    stableMigrateLibraryLayout,
    stableOpenNewWork,
    stableRequestBatchDelete,
    stableRequestBatchExportPdf,
    stableRescanLibrary,
    stableSaveDraft,
    workOpen,
    workToDelete,
  ])
}
