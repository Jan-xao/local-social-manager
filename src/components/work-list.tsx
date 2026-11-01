import { lazy, Suspense, useEffect, useMemo, useState, type RefObject } from "react"
import { Check, ChevronDown, ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight, Columns3, Eye, FileDown, FolderOpen, GripVertical, ImageIcon, MoreHorizontal, Trash2, Video } from "lucide-react"

import { MediaThumbnail } from "@/components/media-thumbnail"
import type { PhonePreviewMedia } from "@/components/phone-preview"

const LazyPhonePreviewDialog = lazy(() =>
  import("@/components/phone-preview-dialog").then((module) => ({ default: module.PhonePreviewDialog })),
)
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Input } from "@/components/ui/input"
import { formatBytes } from "@/lib/format"
import { canExportWorkToPdf, mediaUrl } from "@/lib/file-system"
import { scrollToWorkAtRatio, type ViewAnchor } from "@/lib/view-focus"
import { cn } from "@/lib/utils"
import type { WorkItem } from "@/types/media"

interface WorkListProps {
  works: WorkItem[]
  onOpen: (work: WorkItem) => void
  onOpenFolder: (work: WorkItem) => void
  /** 导出作品为 PDF（与卡片视图操作按钮一致） */
  onExportPdf: (work: WorkItem) => void
  onDelete: (work: WorkItem) => void
  /** 多选模式：与网格视图共用 App 级状态，勾选后由底部悬浮操作条统一操作 */
  selectMode?: boolean
  /** 多选模式下已勾选的作品 id 集合 */
  selectedIds?: Set<string>
  /** 多选模式下点击行触发的勾选切换回调 */
  onToggleSelect?: (work: WorkItem) => void
  /** 视图内容区的滚动容器（用于跨视图定位时的滚动计算） */
  scrollContainerRef?: RefObject<HTMLElement | null>
  /** 待执行的定位锚点（作品 id + 视口相对位置）：自动翻到所在页并按相对位置滚动，完成后回调 onFocusHandled */
  pendingFocus?: ViewAnchor | null
  /** 定位完成回调（用于父组件清除 pendingFocus） */
  onFocusHandled?: () => void
}

type ColumnKey = "type" | "date" | "files" | "size"

const columnLabels: Record<ColumnKey, string> = {
  type: "内容类型",
  date: "日期",
  files: "文件数",
  size: "大小",
}

function SelectionBox({ checked }: { checked: boolean }) {
  return (
    <span className={cn("grid size-4 place-items-center rounded border bg-background", checked && "border-primary bg-primary text-primary-foreground")}>
      {checked ? <Check className="size-3" /> : null}
    </span>
  )
}

/**
 * 列表行右上角操作菜单：打开文件夹 / 导出 PDF / 手机预览 / 删除作品。
 * 与卡片视图右上角的操作按钮保持同一套动作，保证两种视图交互一致。
 */
function WorkRowActions({ work, onOpenFolder, onExportPdf, onDelete }: {
  work: WorkItem
  onOpenFolder: (work: WorkItem) => void
  onExportPdf: (work: WorkItem) => void
  onDelete: (work: WorkItem) => void
}) {
  // 菜单开关：点击“手机预览”后先收起菜单，再打开预览弹窗
  const [menuOpen, setMenuOpen] = useState(false)
  // 预览弹窗开关与首次激活标记：未点击预览时不生成直链列表、不挂载弹窗节点
  const [previewOpen, setPreviewOpen] = useState(false)
  const [previewMounted, setPreviewMounted] = useState(false)
  // 是否可导出 PDF：至少一张图片且不含视频；不可导出时菜单里不出现该项
  const canExportPdf = canExportWorkToPdf(work)

  // 手机预览媒体数据：把图片/视频拼成直链列表，带内容版本（modified）避免同名文件显示旧缓存
  const previewMedia = useMemo<PhonePreviewMedia[]>(() => {
    if (!previewMounted) return []
    return [...work.imageFiles, ...work.videoFiles].map((file) => ({
      key: file.id,
      name: file.name,
      type: file.type === "video" ? "video" : "image",
      url: mediaUrl(file.absolutePath, file.modified),
    }))
  }, [previewMounted, work])

  return (
    <>
      <DropdownMenu open={menuOpen} onOpenChange={setMenuOpen}>
        <DropdownMenuTrigger
          render={
            <Button
              type="button"
              size="icon-sm"
              variant="ghost"
              aria-label={`打开 ${work.title} 的更多操作`}
              // 阻止冒泡，避免点击菜单按钮时同时触发行的“打开详情”
              onClick={(event) => event.stopPropagation()}
            />
          }
        >
          <MoreHorizontal />
        </DropdownMenuTrigger>
        {/* w-max：默认浮层宽度跟随触发按钮（仅 28px，min-w-32 也放不下长文案会换行），
            改为宽度随内容自适应，保证菜单项单行显示 */}
        <DropdownMenuContent align="end" className="w-max">
          <DropdownMenuItem onClick={(event) => { event.stopPropagation(); onOpenFolder(work) }}>
            <FolderOpen />
            打开文件夹
          </DropdownMenuItem>
          {/* 导出 PDF：与卡片视图按钮一致，仅在作品可导出时出现 */}
          {canExportPdf ? (
            <DropdownMenuItem onClick={(event) => { event.stopPropagation(); onExportPdf(work) }}>
              <FileDown />
              导出 PDF
            </DropdownMenuItem>
          ) : null}
          <DropdownMenuItem
            onClick={(event) => {
              // 阻止冒泡，避免连带打开作品详情
              event.stopPropagation()
              // 先收起菜单，等本次点击事件完全结束后的下一帧再打开弹窗，
              // 否则 Base UI 会把这次点击判成弹窗外部点击而立即关闭
              setMenuOpen(false)
              setPreviewMounted(true)
              window.requestAnimationFrame(() => setPreviewOpen(true))
            }}
          >
            <Eye />
            手机预览
          </DropdownMenuItem>
          <DropdownMenuItem variant="destructive" onClick={(event) => { event.stopPropagation(); onDelete(work) }}>
            <Trash2 />
            删除作品
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {/* 预览弹窗放在菜单之外，按需懒挂载，避免每行额外维护弹窗实例 */}
      {previewMounted ? (
        <Suspense fallback={null}>
          <LazyPhonePreviewDialog
            open={previewOpen}
            onOpenChange={setPreviewOpen}
            media={previewMedia}
            title={work.title}
            text={work.textFiles[0]?.text ?? ""}
          />
        </Suspense>
      ) : null}
    </>
  )
}

export function WorkList({ works, onOpen, onOpenFolder, onExportPdf, onDelete, selectMode = false, selectedIds, onToggleSelect, scrollContainerRef, pendingFocus, onFocusHandled }: WorkListProps) {
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(10)
  const [visibleColumns, setVisibleColumns] = useState<Record<ColumnKey, boolean>>({
    type: true,
    date: true,
    files: true,
    size: true,
  })

  const pageCount = Math.max(1, Math.ceil(works.length / pageSize))
  const pageWorks = works.slice((page - 1) * pageSize, page * pageSize)

  // 页码跳转输入的草稿值：null 表示未在编辑（显示当前页码）；
  // Enter / 失焦确认并夹取到 1~pageCount，Esc 取消恢复显示
  const [pageInput, setPageInput] = useState<string | null>(null)

  function commitPageInput() {
    if (pageInput === null) return
    const value = Number.parseInt(pageInput, 10)
    if (Number.isFinite(value)) setPage(Math.min(pageCount, Math.max(1, value)))
    setPageInput(null)
  }

  useEffect(() => {
    setPage(1)
  }, [pageSize, works])

  // 视图切换定位：把锚点作品翻到对应页，再按视口相对位置（ratio）滚动到位
  useEffect(() => {
    if (!pendingFocus) return
    const index = works.findIndex((work) => work.id === pendingFocus.workId)
    if (index >= 0) {
      // 目标作品所在页；翻页后新行才会渲染，双 rAF 等布局完成后再滚动定位
      setPage(Math.floor(index / pageSize) + 1)
      const handles: number[] = []
      handles.push(window.requestAnimationFrame(() => {
        handles.push(window.requestAnimationFrame(() => {
          const node = document.querySelector(`[data-work-id="${CSS.escape(pendingFocus.workId)}"]`)
          const container = scrollContainerRef?.current
          if (node instanceof HTMLElement && container) {
            scrollToWorkAtRatio(node, container, pendingFocus.ratio)
          }
          onFocusHandled?.()
        }))
      }))
      return () => handles.forEach(window.cancelAnimationFrame)
    }
    // 锚点作品不在当前筛选结果中（如被删除/过滤），直接结束定位
    onFocusHandled?.()
  }, [pendingFocus, works, pageSize, onFocusHandled, scrollContainerRef])

  return (
    <div className="flex flex-col gap-4">
      <div className="flex justify-end">
        <Popover>
          <PopoverTrigger render={<Button type="button" variant="outline" />}>
            <Columns3 />自定义列<ChevronDown />
          </PopoverTrigger>
          <PopoverContent align="end" className="w-52 p-1">
            <p className="px-3 py-1.5 text-xs text-muted-foreground">显示列</p>
            {(Object.keys(columnLabels) as ColumnKey[]).map((key) => (
              <button
                key={key}
                type="button"
                onClick={() => setVisibleColumns((current) => ({ ...current, [key]: !current[key] }))}
                className="flex w-full items-center gap-2 rounded-md px-3 py-1.5 text-left text-sm hover:bg-accent/60"
              >
                <span className="grid size-4 place-items-center">{visibleColumns[key] ? <Check className="size-3.5" /> : null}</span>
                <span className="flex-1">{columnLabels[key]}</span>
              </button>
            ))}
          </PopoverContent>
        </Popover>
      </div>

      <Card className="gap-0 overflow-hidden py-0">
        <div className="overflow-x-auto scrollbar-subtle">
          <table className="w-full min-w-[860px] border-collapse text-sm">
            <thead className="bg-muted/50 text-left">
              <tr className="h-12 border-b">
                <th className="w-10 px-3" />
                {/* 勾选列：仅多选模式显示；全选操作由底部悬浮操作条统一提供 */}
                {selectMode ? <th className="w-10 px-2"><span className="sr-only">选择</span></th> : null}
                <th className="min-w-64 px-3 font-medium">作品</th>
                {visibleColumns.type ? <th className="w-44 min-w-44 px-3 font-medium">内容类型</th> : null}
                {visibleColumns.date ? <th className="px-3 font-medium">日期</th> : null}
                {visibleColumns.files ? <th className="px-3 font-medium">文件数</th> : null}
                {visibleColumns.size ? <th className="px-3 font-medium">大小</th> : null}
                {/* 操作列：多选模式下隐藏，避免误触行级操作 */}
                {!selectMode ? <th className="w-14 px-3"><span className="sr-only">操作</span></th> : null}
              </tr>
            </thead>
            <tbody>
              {pageWorks.map((work) => {
                const cover = work.files.find((file) => file.type !== "text") ?? work.textFiles[0]
                // 多选模式下从外部集合读取勾选状态
                const selected = selectedIds?.has(work.id) ?? false
                const imageSize = work.imageFiles.reduce((total, file) => total + file.size, 0)
                const videoSize = work.videoFiles.reduce((total, file) => total + file.size, 0)
                return (
                  <tr
                    key={work.id}
                    tabIndex={selectMode ? 0 : undefined}
                    // 供视图切换定位使用：切换视图时按此标记找到对应行翻页/滚动
                    data-work-id={work.id}
                    className={cn("group h-20 cursor-pointer border-b transition-colors last:border-b-0 hover:bg-muted/40", selectMode && selected && "bg-muted/60")}
                    onClick={(event) => {
                      // 行内菜单通过 Portal 挂载，合成事件仍会冒泡到行；只有点在行实体上才响应
                      if (!event.currentTarget.contains(event.target as Node)) return
                      // 多选模式下点击行 = 勾选/取消勾选，不再打开详情
                      if (selectMode) {
                        onToggleSelect?.(work)
                        return
                      }
                      onOpen(work)
                    }}
                    onKeyDown={(event) => {
                      // 键盘可达：Enter / 空格切换勾选，与网格卡片行为一致
                      if (!selectMode) return
                      if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault()
                        onToggleSelect?.(work)
                      }
                    }}
                  >
                    <td className="px-3 text-muted-foreground"><GripVertical className="size-4" /></td>
                    {selectMode ? (
                      <td className="px-2"><SelectionBox checked={selected} /></td>
                    ) : null}
                    <td className="px-3">
                      <div className="flex items-center gap-3">
                        <div className="aspect-[3/4] h-14 shrink-0 overflow-hidden rounded-md border bg-muted">{cover ? <MediaThumbnail item={cover} compact /> : null}</div>
                        <div className="min-w-0">
                          <p className="max-w-80 truncate font-medium">{work.title}</p>
                          <p className="mt-1 max-w-80 truncate text-xs text-muted-foreground">{work.primaryText || "暂无文案"}</p>
                        </div>
                      </div>
                    </td>
                    {visibleColumns.type ? (
                      <td className="px-3">
                        {/* 列宽收窄后，图片、视频徽章纵向各占一行；Badge 自带 nowrap，单个徽章不会在内部折行 */}
                        <div className="flex flex-col items-start gap-1">
                          {work.imageFiles.length ? <Badge variant="outline"><ImageIcon />图片 {work.imageFiles.length} · {formatBytes(imageSize)}</Badge> : null}
                          {work.videoFiles.length ? <Badge variant="outline"><Video />视频 {work.videoFiles.length} · {formatBytes(videoSize)}</Badge> : null}
                        </div>
                      </td>
                    ) : null}
                    {visibleColumns.date ? <td className="px-3 tabular-nums text-muted-foreground">{work.dateLabel}</td> : null}
                    {visibleColumns.files ? <td className="px-3 tabular-nums">{work.files.length}</td> : null}
                    {visibleColumns.size ? <td className="px-3 tabular-nums text-muted-foreground">{formatBytes(work.size)}</td> : null}
                    {/* 行级操作列：多选模式下整列隐藏，与表头保持一致，避免误触；
                        菜单内动作与卡片视图右上角一致：打开文件夹 / 手机预览 / 删除作品 */}
                    {!selectMode ? (
                    <td className="px-3">
                      <WorkRowActions work={work} onOpenFolder={onOpenFolder} onExportPdf={onExportPdf} onDelete={onDelete} />
                    </td>
                    ) : null}
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </Card>

      <div className="flex flex-wrap items-center justify-end gap-4 px-3 text-sm">
        {/* 多选时的已选计数与打包入口统一由底部悬浮操作条承担，这里只保留分页控件 */}
        <span className="font-medium">每页行数</span>
        <Select value={String(pageSize)} items={[{ value: "10", label: "10" }, { value: "20", label: "20" }, { value: "50", label: "50" }]} onValueChange={(value) => value && setPageSize(Number(value))}>
          <SelectTrigger className="w-20" aria-label="每页行数"><SelectValue /></SelectTrigger>
          <SelectContent><SelectGroup>{[10, 20, 50].map((size) => <SelectItem key={size} value={String(size)}>{size}</SelectItem>)}</SelectGroup></SelectContent>
        </Select>
        {/* 页码跳转：直接输入页数，Enter 或失焦确认（越界自动夹到 1~总页数），Esc 取消 */}
        <span className="flex min-w-28 items-center justify-center gap-1.5 font-medium">
          第
          <Input
            value={pageInput ?? String(page)}
            inputMode="numeric"
            aria-label="跳转到指定页"
            className="h-8 w-12 px-1 text-center"
            onChange={(event) => setPageInput(event.target.value.replace(/\D/g, ""))}
            onBlur={commitPageInput}
            onKeyDown={(event) => {
              if (event.key === "Enter") commitPageInput()
              else if (event.key === "Escape") setPageInput(null)
            }}
          />
          / {pageCount} 页
        </span>
        <div className="flex items-center gap-2">
          <Button type="button" size="icon" variant="outline" aria-label="第一页" disabled={page === 1} onClick={() => setPage(1)}><ChevronsLeft /></Button>
          <Button type="button" size="icon" variant="outline" aria-label="上一页" disabled={page === 1} onClick={() => setPage((current) => Math.max(1, current - 1))}><ChevronLeft /></Button>
          <Button type="button" size="icon" variant="outline" aria-label="下一页" disabled={page === pageCount} onClick={() => setPage((current) => Math.min(pageCount, current + 1))}><ChevronRight /></Button>
          <Button type="button" size="icon" variant="outline" aria-label="最后一页" disabled={page === pageCount} onClick={() => setPage(pageCount)}><ChevronsRight /></Button>
        </div>
      </div>
    </div>
  )
}
