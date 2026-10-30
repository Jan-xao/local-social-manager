import { lazy, memo, Suspense, useMemo, useState } from "react"
import { CalendarDays, Check, Eye, FileDown, Files, FolderOpen, Trash2 } from "lucide-react"

import { Card } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"
import { MediaThumbnail } from "@/components/media-thumbnail"
import type { PhonePreviewMedia } from "@/components/phone-preview"
import { canExportWorkToPdf, mediaUrl } from "@/lib/file-system"
import { formatBytes } from "@/lib/format"
import { cn } from "@/lib/utils"
import type { WorkItem } from "@/types/media"

const LazyPhonePreviewDialog = lazy(() =>
  import("@/components/phone-preview-dialog").then((module) => ({ default: module.PhonePreviewDialog })),
)

interface WorkCardProps {
  work: WorkItem
  onOpen: (work: WorkItem) => void
  /** 在系统访达中打开作品所在文件夹（与列表视图操作菜单保持一致） */
  onOpenFolder: (work: WorkItem) => void
  /** 导出该作品为 PDF（仅含图片、且没有视频的作品可用） */
  onExportPdf: (work: WorkItem) => void
  onDelete: (work: WorkItem) => void
  /** 多选模式：点击卡片变为勾选/取消勾选，不再打开详情（参考 GPT 资料库交互） */
  selectMode?: boolean
  /** 多选模式下当前卡片是否已勾选 */
  selected?: boolean
  /** 多选模式下点击卡片触发的勾选切换回调 */
  onToggleSelect?: (work: WorkItem) => void
}

export const WorkCard = memo(function WorkCard({ work, onOpen, onOpenFolder, onExportPdf, onDelete, selectMode = false, selected = false, onToggleSelect }: WorkCardProps) {
  const cover = work.files.find((file) => file.type !== "text") ?? work.textFiles[0]
  const mediaCount = work.imageFiles.length + work.videoFiles.length
  const mediaSize = useMemo(() => {
    let total = 0
    for (const file of work.imageFiles) total += file.size
    for (const file of work.videoFiles) total += file.size
    return total
  }, [work])
  // 是否可导出 PDF：至少一张图片且不含视频；不可导出时不显示按钮
  const canExportPdf = canExportWorkToPdf(work)
  // 手机预览弹窗开关与首次激活标记：未点击预览时不分配 media 列表也不挂载弹窗节点
  const [previewOpen, setPreviewOpen] = useState(false)
  const [previewMounted, setPreviewMounted] = useState(false)

  // 手机预览媒体数据：仅当打开过预览后按需生成直链列表
  const previewMedia = useMemo<PhonePreviewMedia[]>(() => {
    if (!previewMounted) return []
    return [...work.imageFiles, ...work.videoFiles].map((file) => ({
      key: file.id,
      name: file.name,
      type: file.type === "video" ? "video" : "image",
      // 带内容版本（modified），避免保存后同名文件内容更新却显示旧图缓存
      url: mediaUrl(file.absolutePath, file.modified),
    }))
  }, [previewMounted, work])

  return (
    <Card
      role="button"
      tabIndex={0}
      aria-pressed={selectMode ? selected : undefined}
      // 供视图切换定位使用：切换视图时按此标记找到对应卡片滚动定位
      data-work-id={work.id}
      className={cn(
        "group min-w-0 cursor-pointer gap-0 overflow-hidden py-0 outline-none transition-shadow duration-150 [contain:layout_style_paint] focus-visible:ring-3 focus-visible:ring-ring/50",
        // 多选模式下已勾选卡片使用主题色描边与柔和阴影（兼容浅/深色主题）
        selectMode && selected && "ring-2 ring-primary shadow-md",
        selectMode && !selected && "hover:ring-foreground/25",
      )}
      onClick={(event) => {
        // 手机预览弹窗与灯箱虽通过 Portal 挂到 body，但其 React 节点仍是本卡片的子孙，
        // 合成事件会沿组件树冒泡到这里；用真实 DOM 归属过滤，
        // 只有点在卡片实体（封面/文字区）上才响应，避免操作弹窗时误触发
        if (!event.currentTarget.contains(event.target as Node)) return
        // 多选模式下点击卡片 = 勾选/取消勾选
        if (selectMode) {
          onToggleSelect?.(work)
          return
        }
        onOpen(work)
      }}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault()
          // 同理：弹窗内元素的按键事件冒泡到卡片时忽略
          if (!event.currentTarget.contains(event.target as Node)) return
          if (selectMode) {
            onToggleSelect?.(work)
            return
          }
          onOpen(work)
        }
      }}
    >
      <div className="relative aspect-[3/4] overflow-hidden bg-muted">
        {cover ? <MediaThumbnail item={cover} /> : null}
        {/* 多选模式的遮罩与勾选徽标：选中保留轻柔压暗 + 右下角主题色对勾圆标；
            未选中时 hover 轻压暗并显示带磨砂底色的空心圆，保证亮/暗封面上都清晰 */}
        {selectMode ? (
          <div className="absolute inset-0" aria-hidden>
            <div className={cn("absolute inset-0 transition-colors duration-150", selected ? "bg-black/15" : "bg-black/0 group-hover:bg-black/15")} />
            <span
              className={cn(
                "absolute right-2.5 bottom-2.5 grid size-6 place-items-center rounded-full border-2 transition-all duration-150",
                selected
                  ? "border-primary bg-primary text-primary-foreground shadow-md ring-2 ring-white/90 dark:ring-black/60"
                  : "border-white/90 bg-black/30 shadow-sm backdrop-blur-[2px] group-hover:scale-105 group-hover:border-white group-hover:bg-black/45",
              )}
            >
              {selected ? <Check className="size-3.5" strokeWidth={3} /> : null}
            </span>
          </div>
        ) : null}
        {/* 右上角竖向操作按钮组：默认隐藏，鼠标悬停卡片或键盘聚焦组内按钮时淡入；
            多选模式下隐藏以免误触。
            动作与列表视图的“更多操作”菜单完全一致：打开文件夹 / 导出 PDF / 手机预览 / 删除作品，
            删除放在最后，降低误触删除的风险。
            各按钮点击/按键均阻止冒泡，避免连带触发卡片本身的“打开详情” */}
        {!selectMode ? (
          <div className="absolute top-2 right-2 flex flex-col gap-1.5 opacity-0 transition-opacity duration-150 focus-within:opacity-100 group-hover:opacity-100">
            <Button
              type="button"
              size="icon"
              variant="secondary"
              aria-label={`打开 ${work.title} 的文件夹`}
              onClick={(event) => { event.stopPropagation(); onOpenFolder(work) }}
              onKeyDown={(event) => event.stopPropagation()}
            >
              <FolderOpen className="size-4" />
            </Button>
            {/* 导出 PDF：仅当作品含图片且不含视频时出现，保证入口与可导出条件一致 */}
            {canExportPdf ? (
              <Tooltip>
                <TooltipTrigger
                  delay={300}
                  render={
                    <Button
                      type="button"
                      size="icon"
                      variant="secondary"
                      aria-label={`导出 ${work.title} 为 PDF`}
                      onClick={(event) => { event.stopPropagation(); onExportPdf(work) }}
                      onKeyDown={(event) => event.stopPropagation()}
                    />
                  }
                >
                  <FileDown className="size-4" />
                </TooltipTrigger>
                <TooltipContent>导出为 PDF</TooltipContent>
              </Tooltip>
            ) : null}
            <Tooltip>
              <TooltipTrigger
                delay={300}
                render={
                  <Button
                    type="button"
                    size="icon"
                    variant="secondary"
                    aria-label={`手机预览 ${work.title}`}
                    onClick={(event) => {
                      event.stopPropagation()
                      setPreviewMounted(true)
                      setPreviewOpen(true)
                    }}
                    onKeyDown={(event) => event.stopPropagation()}
                  />
                }
              >
                <Eye className="size-4" />
              </TooltipTrigger>
              <TooltipContent>手机预览</TooltipContent>
            </Tooltip>
            {/* 受控懒加载弹窗：首次点击预览按钮后才挂载，Esc / 遮罩关闭 */}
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
            <Button
              type="button"
              size="icon"
              variant="destructive"
              aria-label={`删除作品 ${work.title}`}
              onClick={(event) => { event.stopPropagation(); onDelete(work) }}
              onKeyDown={(event) => event.stopPropagation()}
            >
              <Trash2 className="size-4" />
            </Button>
          </div>
        ) : null}
      </div>
      <div className={cn("space-y-2 p-3.5 transition-colors duration-150", selectMode && selected && "bg-muted/40")}>
        {/* 标题悬浮提示：标题超长被截断时，鼠标悬浮显示完整标题；
            render 指定渲染为 p 标签（TooltipTrigger 默认是 button），保留原有截断样式；
            delay=300 缩短响应时间（不包 Provider 时默认要等 600ms） */}
        <Tooltip>
          <TooltipTrigger render={<p className="truncate text-sm font-semibold" />} delay={300}>
            {work.title}
          </TooltipTrigger>
          {/* 气泡展示完整标题；max-w-md 加宽气泡让长标题尽量少换行 */}
          <TooltipContent className="max-w-md whitespace-normal">{work.title}</TooltipContent>
        </Tooltip>
        {/* 文案悬浮提示：两行截断后，鼠标悬浮显示完整文案；
            whitespace-pre-wrap 保留 TXT 原有的换行格式 */}
        <Tooltip>
          <TooltipTrigger render={<p className="line-clamp-2 min-h-9 text-xs leading-[18px] text-muted-foreground" />} delay={300}>
            {work.primaryText || "暂无 TXT 文案"}
          </TooltipTrigger>
          <TooltipContent className="max-w-md whitespace-pre-wrap">{work.primaryText || "暂无 TXT 文案"}</TooltipContent>
        </Tooltip>
        <div className="flex items-center justify-between gap-3 border-t pt-2 text-[11px] text-muted-foreground">
          <span className="flex min-w-0 items-center gap-1.5">
            <CalendarDays className="size-3.5 shrink-0" />
            <span className="truncate">{work.dateLabel}</span>
          </span>
          <span className="flex shrink-0 items-center gap-1.5 tabular-nums">
            <Files className="size-3.5" />
            {mediaCount} 个媒体 · {formatBytes(mediaSize)}
          </span>
        </div>
      </div>
    </Card>
  )
})
