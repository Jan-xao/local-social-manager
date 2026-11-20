import { ClipboardPaste, FolderOpen, ImagePlus, Link2, X } from "lucide-react"

import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"
import { MAX_UPLOAD_TAGS } from "./constants"
import type { UseAssetLibraryReturn } from "./use-asset-library"

/**
 * 上传素材弹窗：拖拽 / 粘贴 / 链接 / 从文件夹选择，统一为这批图片选标签。
 */
export function AssetUploadDialog({ assetLib }: { assetLib: UseAssetLibraryReturn }) {
  return (
    <Dialog
      open={assetLib.assetUploadOpen}
      onOpenChange={(next) => {
        // 导入过程中不允许关闭，避免中途打断写库
        if (assetLib.uploadBusy) return
        assetLib.setAssetUploadOpen(next)
        // 关闭时清空草稿，下次打开从空白开始
        if (!next) assetLib.resetUploadDraft()
      }}
    >
      <DialogContent className="max-h-[calc(100vh-4rem)] overflow-y-auto sm:max-w-[560px]">
        <DialogHeader>
          <DialogTitle>上传素材</DialogTitle>
          <DialogDescription>
            支持拖拽、粘贴、图片链接与从文件夹选择；添加后会进入素材库，可跨作品复用。
          </DialogDescription>
        </DialogHeader>

        {/* 拖拽区：点击也可以直接打开系统文件选择器 */}
        <div
          role="button"
          tabIndex={0}
          onClick={() => void assetLib.pickUploadImages()}
          onKeyDown={(event) => {
            // 键盘操作：回车 / 空格等价于点击
            if (event.key === "Enter" || event.key === " ") {
              event.preventDefault()
              void assetLib.pickUploadImages()
            }
          }}
          onDragEnter={assetLib.handleUploadDragEnter}
          onDragOver={assetLib.handleUploadDragOver}
          onDragLeave={assetLib.handleUploadDragLeave}
          onDrop={assetLib.handleUploadDrop}
          className={cn(
            "flex cursor-pointer flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed px-4 py-6 text-center transition-colors",
            assetLib.uploadDragging
              ? "border-primary bg-primary/5"
              : "border-neutral-300 bg-neutral-50/60 hover:bg-neutral-50",
          )}
        >
          <span className="flex size-9 items-center justify-center rounded-full bg-white text-neutral-500 shadow-sm">
            <ImagePlus className="size-4" />
          </span>
          <p className="text-xs font-medium text-neutral-700">拖拽图片到这里，或点击选择</p>
          <p className="text-[11px] text-neutral-400">支持 PNG / JPG / WEBP / GIF / SVG，单张不超过 40MB</p>
        </div>

        {/* 另外两种添加方式：从文件夹选择 / 粘贴剪贴板图片 */}
        <div className="flex items-center gap-1.5">
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-8 flex-1 text-xs"
            onClick={() => void assetLib.pickUploadImages()}
            disabled={assetLib.uploadBusy}
          >
            <FolderOpen className="size-3.5" />
            从文件夹选择
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-8 flex-1 text-xs"
            onClick={() => void assetLib.pasteImagesFromSystemClipboard()}
            disabled={assetLib.uploadBusy}
          >
            <ClipboardPaste className="size-3.5" />
            粘贴图片
          </Button>
        </div>

        {/* 链接添加：回车或点击「添加」进入队列，真正的下载在提交时执行 */}
        <div className="flex items-center gap-1.5">
          <div className="relative min-w-0 flex-1">
            <Link2 className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-neutral-400" />
            <Input
              value={assetLib.uploadUrlValue}
              onChange={(event) => assetLib.setUploadUrlValue(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault()
                  assetLib.appendUploadUrl()
                }
              }}
              placeholder="粘贴图片链接 https://…"
              aria-label="图片链接"
              className="h-8 pl-8 text-xs"
              disabled={assetLib.uploadBusy}
            />
          </div>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-8 text-xs"
            onClick={assetLib.appendUploadUrl}
            disabled={assetLib.uploadBusy || !assetLib.uploadUrlValue.trim()}
          >
            添加
          </Button>
        </div>

        {/* 待上传列表：缩略图预览 + 单项移除 */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <p className="text-xs font-medium text-neutral-600">待添加图片</p>
            <span className="text-[11px] tabular-nums text-neutral-400">{assetLib.uploadItems.length} 张</span>
          </div>
          {assetLib.uploadItems.length === 0 ? (
            <div className="flex h-[86px] items-center justify-center rounded-lg border border-neutral-200 bg-neutral-50 text-[11px] text-neutral-400">
              还没有待添加的图片
            </div>
          ) : (
            <div className="scrollbar-none grid max-h-[132px] grid-cols-6 gap-1.5 overflow-y-auto rounded-lg border border-neutral-200 p-1.5">
              {assetLib.uploadItems.map((item) => (
                <div
                  key={item.key}
                  title={item.name}
                  className="group relative aspect-square overflow-hidden rounded-md bg-neutral-100"
                >
                  <img src={item.preview} alt={item.name} className="size-full object-cover" />
                  {/* 移除按钮：悬浮时才显示，避免遮挡缩略图 */}
                  <button
                    type="button"
                    onClick={() => assetLib.removeUploadItem(item.key)}
                    title="移除"
                    aria-label={`移除 ${item.name}`}
                    className="absolute right-1 top-1 flex size-4 items-center justify-center rounded-full bg-black/55 text-white opacity-0 transition-opacity group-hover:opacity-100"
                  >
                    <X className="size-2.5" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* 标签区：先展示已选，再输入新标签，最后列出素材库已有标签供快速选择 */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <p className="text-xs font-medium text-neutral-600">标签（可选）</p>
            <span className="text-[11px] tabular-nums text-neutral-400">
              {assetLib.uploadTags.length} / {MAX_UPLOAD_TAGS}
            </span>
          </div>
          {/* 已选标签：点击即取消 */}
          {assetLib.uploadTags.length > 0 ? (
            <div className="flex flex-wrap gap-1">
              {assetLib.uploadTags.map((tag) => (
                <button
                  key={tag}
                  type="button"
                  onClick={() => assetLib.toggleUploadTag(tag)}
                  title="点击取消选择"
                  className="flex items-center gap-0.5 rounded-full bg-primary/10 px-2 py-0.5 text-[11px] text-primary transition-colors hover:bg-primary/15"
                >
                  #{tag}
                  <X className="size-2.5" />
                </button>
              ))}
            </div>
          ) : null}
          <Input
            value={assetLib.uploadTagInput}
            onChange={(event) => assetLib.setUploadTagInput(event.target.value)}
            onKeyDown={(event) => {
              // 回车或逗号：把输入内容转成标签
              if (event.key === "Enter" || event.key === ",") {
                event.preventDefault()
                assetLib.commitUploadTagInput()
              }
            }}
            onBlur={assetLib.commitUploadTagInput}
            placeholder="输入新标签，回车添加（多个用逗号分隔）"
            aria-label="新标签"
            className="h-8 text-xs"
            disabled={assetLib.uploadBusy}
          />
          {/* 已有标签：点一下即选中，避免重复输入 */}
          {assetLib.assetAllTags.length > 0 ? (
            <div className="scrollbar-none flex max-h-[58px] flex-wrap gap-1 overflow-y-auto">
              {assetLib.assetAllTags.map((tag) => {
                const active = assetLib.uploadTags.includes(tag)
                return (
                  <button
                    key={tag}
                    type="button"
                    aria-pressed={active}
                    onClick={() => assetLib.toggleUploadTag(tag)}
                    className={cn(
                      "rounded-full border px-2 py-0.5 text-[11px] transition-colors",
                      active
                        ? "border-primary/40 bg-primary/5 text-primary"
                        : "border-neutral-200 text-neutral-600 hover:bg-neutral-50",
                    )}
                  >
                    #{tag}
                  </button>
                )
              })}
            </div>
          ) : (
            <p className="text-[11px] text-neutral-400">素材库还没有标签，输入后回车即可创建。</p>
          )}
        </div>

        <DialogFooter>
          {/* 进度文案：导入链接时展示当前进度 */}
          {assetLib.uploadProgressText ? (
            <span className="mr-auto self-center text-[11px] text-neutral-500">{assetLib.uploadProgressText}</span>
          ) : null}
          <Button
            type="button"
            variant="outline"
            disabled={assetLib.uploadBusy}
            onClick={() => {
              assetLib.setAssetUploadOpen(false)
              assetLib.resetUploadDraft()
            }}
          >
            取消
          </Button>
          <Button
            type="button"
            disabled={assetLib.uploadBusy || assetLib.uploadItems.length === 0}
            onClick={() => void assetLib.submitAssetUpload()}
          >
            {assetLib.uploadBusy ? "上传中…" : `添加 ${assetLib.uploadItems.length} 张图片`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
