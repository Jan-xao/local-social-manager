import { lazy, Suspense, useEffect, useMemo, useState } from "react"

import { AppErrorBoundary } from "@/components/app-error-boundary"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { useWorkspaceLibrary, useWorkspaceRecent, useWorkspaceTasks } from "@/contexts/workspace-context"

const LazyWorkDetailDialog = lazy(() =>
  import("@/components/work-detail-dialog").then((module) => ({ default: module.WorkDetailDialog })),
)
const LazyPdfExportDialog = lazy(() =>
  import("@/components/pdf-export-dialog").then((module) => ({ default: module.PdfExportDialog })),
)

/**
 * 工作区全局弹窗集合：作品详情、目录整理确认、单条/批量删除确认、历史记录移除确认及 PDF 导出设置。
 */
export function WorkspaceDialogs() {
  const library = useWorkspaceLibrary()
  const recent = useWorkspaceRecent()
  const tasks = useWorkspaceTasks()
  const [detailMounted, setDetailMounted] = useState(false)
  const [pdfMounted, setPdfMounted] = useState(false)

  useEffect(() => {
    if (tasks.workOpen) setDetailMounted(true)
  }, [tasks.workOpen])

  useEffect(() => {
    if (tasks.pdfTarget) setPdfMounted(true)
  }, [tasks.pdfTarget])

  const previewImagePaths = useMemo(
    () => tasks.pdfTarget?.works[0]?.imageFiles.map((file) => file.absolutePath),
    [tasks.pdfTarget],
  )

  const previewImageSizes = useMemo(
    () =>
      Object.fromEntries(
        (tasks.pdfTarget?.works[0]?.imageFiles ?? []).map((file) => [file.absolutePath, file.size]),
      ),
    [tasks.pdfTarget],
  )

  return (
    <>
      {detailMounted ? (
        <AppErrorBoundary
          variant="inline"
          title="作品详情窗口异常"
          resetKey={tasks.selectedWork?.id ?? String(tasks.workOpen)}
          onReset={() => tasks.handleWorkOpenChange(false)}
        >
          <Suspense fallback={null}>
            <LazyWorkDetailDialog
              work={tasks.selectedWork}
              open={tasks.workOpen}
              onOpenChange={tasks.handleWorkOpenChange}
              onSaveDraft={tasks.saveDraft}
            />
          </Suspense>
        </AppErrorBoundary>
      ) : null}

      {/* 旧库整理确认：把根目录下的日期文件夹移入 works/，并创建 data/records/ */}
      <AlertDialog
        open={tasks.migrateOpen}
        onOpenChange={(value) => {
          if (!value && !tasks.migrating) tasks.setMigrateOpen(false)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>整理作品库目录？</AlertDialogTitle>
            <AlertDialogDescription>
              将把根目录下的 {tasks.legacyStructure?.dateFolderCount ?? 0} 个日期文件夹移动到{" "}
              <span className="font-medium text-foreground">works/</span>，并在库内创建{" "}
              <span className="font-medium text-foreground">data/records/</span> 用于存放操作记录。
              <br />
              整理只改变目录层级，不会修改任何作品内容；完成后作品路径会更新，已打开的详情会自动关闭。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={tasks.migrating}>取消</AlertDialogCancel>
            <AlertDialogAction
              disabled={tasks.migrating}
              onClick={(event) => {
                event.preventDefault()
                void tasks.migrateLibraryLayout()
              }}
            >
              {tasks.migrating ? "正在整理…" : "开始整理"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <AlertDialog
        open={Boolean(tasks.workToDelete)}
        onOpenChange={(value) => {
          if (!value && !tasks.deleting) tasks.setWorkToDelete(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>确认删除作品？</AlertDialogTitle>
            <AlertDialogDescription>
              将把作品“{tasks.workToDelete?.title}”的整个本地文件夹（{tasks.workToDelete?.files.length ?? 0} 个文件）移入系统废纸篓。需要时可在废纸篓中找回。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={tasks.deleting}>取消</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={tasks.deleting}
              onClick={(event) => {
                event.preventDefault()
                void tasks.deleteWork()
              }}
            >
              {tasks.deleting ? "移入废纸篓…" : "移入废纸篓"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* 多选批量删除确认弹窗：展示作品数量与文件总数，危险操作需二次确认 */}
      <AlertDialog
        open={Boolean(tasks.batchDelete)}
        onOpenChange={(value) => {
          if (!value && !tasks.batchDeleting) tasks.setBatchDelete(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>确认删除选中的 {tasks.batchDelete?.length ?? 0} 个作品？</AlertDialogTitle>
            <AlertDialogDescription>
              将把这 {tasks.batchDelete?.length ?? 0} 个作品的整个本地文件夹（共{" "}
              {tasks.batchDelete ? tasks.batchDelete.reduce((sum, work) => sum + work.files.length, 0) : 0}{" "}
              个文件）移入系统废纸篓。需要时可在废纸篓中找回。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={tasks.batchDeleting}>取消</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              disabled={tasks.batchDeleting}
              onClick={(event) => {
                event.preventDefault()
                void tasks.confirmBatchDelete()
              }}
            >
              {tasks.batchDeleting ? "移入废纸篓…" : "移入废纸篓"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* 从历史记录中移除作品库的确认弹窗（只删本地记录，不碰磁盘文件） */}
      <AlertDialog
        open={Boolean(recent.recordToRemove)}
        onOpenChange={(value) => {
          if (!value) recent.setRecordToRemove(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>从历史记录中移除？</AlertDialogTitle>
            <AlertDialogDescription>
              即将把作品库“{recent.recordToRemove?.name}”从应用的历史记录里移除。<strong className="text-foreground">此操作不会删除您电脑上的文件夹和任何文件</strong>，仅在下次打开应用时不再自动显示在"最近"列表中。以后需要时仍可通过"打开文件夹"重新选择。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction
              variant="destructive"
              onClick={(event) => {
                event.preventDefault()
                if (!recent.recordToRemove) return
                void recent.removeRecentRecord(recent.recordToRemove.id)
                recent.setRecordToRemove(null)
              }}
            >
              从历史记录移除
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* PDF 导出设置弹窗：单个导出与批量导出共用；水印设置自动持久化 */}
      {pdfMounted ? (
        <AppErrorBoundary
          variant="inline"
          title="导出设置窗口异常"
          resetKey={tasks.pdfTarget?.label ?? String(Boolean(tasks.pdfTarget))}
          onReset={() => tasks.setPdfTarget(null)}
        >
          <Suspense fallback={null}>
            <LazyPdfExportDialog
              open={Boolean(tasks.pdfTarget)}
              onOpenChange={(value) => {
                if (!value) tasks.setPdfTarget(null)
              }}
              targetLabel={tasks.pdfTarget?.label ?? ""}
              // 作品库根目录：用于把资产库等关键操作写入 data/records/
              libraryRoot={library.rootPath ?? undefined}
              // 预览底图：批量导出时取第一个作品的图片列表，逐页展示水印落点
              previewImagePaths={previewImagePaths}
              // 原图字节数：用于设置面板里的导出体积预估
              previewImageSizes={previewImageSizes}
              onConfirm={(settings) => void tasks.confirmPdfExport(settings)}
            />
          </Suspense>
        </AppErrorBoundary>
      ) : null}
    </>
  )
}
