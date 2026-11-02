import { FileDown, Loader2, Package, Trash2, X } from "lucide-react"

import { Button } from "@/components/ui/button"
import { useWorkspaceSelection, useWorkspaceTasks } from "@/contexts/workspace-context"

/**
 * 多选悬浮操作条：仅多选模式下且至少勾选 1 个作品时才显示，fixed 居中悬浮于底部。
 * 背景 #212121；内边距按设计标注：上 14 / 右 16 / 下 14 / 左 28；小屏 max-w 兜底
 */
export function BatchActionBar() {
  const selection = useWorkspaceSelection()
  const tasks = useWorkspaceTasks()

  if (!selection.selectMode || selection.selectedWorkIds.size === 0) return null

  const busy = Boolean(tasks.packaging) || tasks.batchDeleting || Boolean(tasks.pdfExporting)

  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-6 z-40 flex justify-center px-4">
      <div className="pointer-events-auto flex w-[680px] max-w-full items-center rounded-full bg-[#212121] pt-[14px] pr-4 pb-[14px] pl-7 text-zinc-50 shadow-xl">
        {/* 左侧只保留计数，所有操作按钮统一胶囊形态、整体靠右排列 */}
        <span className="whitespace-nowrap text-base font-medium tabular-nums">已选 {selection.selectedWorkIds.size} 个</span>
        {/* 右侧操作组：ml-auto 推到胶囊右端；所有按钮统一镂空描边胶囊形态
            （透明底 + 描边，hover 轻微泛白）；删除按钮描边/文字用红色保留危险语义 */}
        <div className="ml-auto flex h-9 items-center gap-2">
          <Button
            type="button"
            variant="ghost"
            className="h-9 rounded-full border border-white/30 px-4 text-[15px] text-zinc-100 hover:border-white/60 hover:bg-white/10 hover:text-white"
            disabled={Boolean(tasks.packaging) || tasks.batchDeleting}
            onClick={selection.toggleAllSelected}
          >
            {selection.allSelected ? "取消全选" : "全选"}
          </Button>
          <Button
            type="button"
            variant="ghost"
            className="h-9 rounded-full border border-white/30 px-4 text-[15px] text-zinc-100 [&_svg]:size-[18px] hover:border-white/60 hover:bg-white/10 hover:text-white"
            disabled={selection.selectedWorks.length === 0 || busy}
            onClick={() => void tasks.batchDownload(selection.selectedWorks)}
          >
            {tasks.packaging ? (
              <>
                <Loader2 className="animate-spin" />
                打包中 {tasks.packagingPct}%
              </>
            ) : (
              <>
                <Package />
                打包下载
              </>
            )}
          </Button>
          {/* 导出 PDF：把选中作品各导出一个独立 PDF（含视频的作品会被自动跳过） */}
          <Button
            type="button"
            variant="ghost"
            className="h-9 rounded-full border border-white/30 px-4 text-[15px] text-zinc-100 [&_svg]:size-[18px] hover:border-white/60 hover:bg-white/10 hover:text-white"
            disabled={selection.selectedWorks.length === 0 || busy}
            onClick={tasks.requestBatchExportPdf}
          >
            {tasks.pdfExporting ? (
              <>
                <Loader2 className="animate-spin" />
                导出中 {tasks.pdfExporting.processed}/{tasks.pdfExporting.total}
              </>
            ) : (
              <>
                <FileDown />
                导出 PDF
              </>
            )}
          </Button>
          {tasks.packaging || tasks.pdfExporting ? (
            <Button
              type="button"
              variant="ghost"
              className="h-9 rounded-full border border-amber-400/70 px-3 text-[14px] text-amber-300 hover:border-amber-300 hover:bg-amber-500/15 hover:text-amber-200"
              onClick={() => {
                if (tasks.packaging) tasks.cancelPackaging()
                else tasks.cancelPdfExport()
              }}
            >
              取消
            </Button>
          ) : null}
          {/* 删除按钮：红色描边胶囊样式（透明底 + 红色描边/文字/图标，hover 泛红） */}
          <Button
            type="button"
            variant="ghost"
            className="h-9 rounded-full border border-red-400/80 px-4 text-[15px] text-red-400 [&_svg]:size-[18px] hover:border-red-300 hover:bg-red-500/15 hover:text-red-300 focus-visible:ring-red-400/40"
            disabled={selection.selectedWorks.length === 0 || busy}
            onClick={tasks.requestBatchDelete}
          >
            <Trash2 />
            删除
          </Button>
          {/* 关闭按钮：不使用镂空描边，默认透明，仅 hover 时背景变亮 */}
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label="退出多选"
            className="size-9 rounded-full text-zinc-100 hover:bg-white/10 hover:text-white [&_svg]:size-5"
            disabled={tasks.batchDeleting || Boolean(tasks.pdfExporting)}
            onClick={selection.exitSelectMode}
          >
            <X />
          </Button>
        </div>
      </div>
    </div>
  )
}
