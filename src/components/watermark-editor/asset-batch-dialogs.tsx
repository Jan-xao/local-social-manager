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
import type { PdfWatermarkElement } from "@/types/desktop"
import type { UseAssetLibraryReturn } from "./use-asset-library"

/**
 * 资产库弹窗集合：单条删除、批量移动分类、批量修改标签、批量删除确认及批量导出确认。
 */
export function AssetBatchDialogs({
  assetLib,
  elements,
}: {
  assetLib: UseAssetLibraryReturn
  elements: PdfWatermarkElement[]
}) {
  // 素材正被当前画布使用时，删除会导致画布图片失效，需要在确认框里额外提醒
  const deleteInUse = Boolean(
    assetLib.assetDeleteTarget &&
      elements.some((element) => element.type === "image" && element.imagePath === assetLib.assetDeleteTarget?.path),
  )

  return (
    <>
      {/* 删除确认：删除会同时移除磁盘文件，必须二次确认 */}
      <AlertDialog
        open={Boolean(assetLib.assetDeleteTarget)}
        onOpenChange={(next) => {
          if (!next) assetLib.setAssetDeleteTarget(null)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>删除资产</AlertDialogTitle>
            <AlertDialogDescription>
              确定删除「{assetLib.assetDeleteTarget?.name ?? ""}」吗？资产文件会从磁盘移除，此操作不可撤销。
              {deleteInUse ? (
                <span className="mt-1 block text-red-600">
                  该素材正在当前画布中使用，删除后画布上的图片将无法显示。
                </span>
              ) : null}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => void assetLib.confirmDeleteAsset()}
              className="bg-red-600 text-white hover:bg-red-700"
            >
              删除
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* 批量移动分类：弹窗本身即二次确认，明确展示数量 */}
      <Dialog
        open={assetLib.assetCategoryOpen}
        onOpenChange={(next) => {
          if (!assetLib.assetBatchBusy) assetLib.setAssetCategoryOpen(next)
        }}
      >
        <DialogContent className="sm:max-w-[420px]">
          <DialogHeader>
            <DialogTitle>批量移动分类</DialogTitle>
            <DialogDescription>
              将把选中的 {assetLib.selectedAssets.length} 个资产移动到指定分类；留空表示移回「未分类」。
            </DialogDescription>
          </DialogHeader>
          <Input
            autoFocus
            value={assetLib.assetCategoryValue}
            maxLength={20}
            onChange={(event) => assetLib.setAssetCategoryValue(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !assetLib.assetBatchBusy) void assetLib.submitAssetCategory()
            }}
            placeholder="分类名称（留空为未分类）"
            aria-label="分类名称"
          />
          {assetLib.assetCategories.length > 0 ? (
            <div className="flex flex-wrap gap-1">
              {assetLib.assetCategories.map((category) => (
                <button
                  key={category}
                  type="button"
                  onClick={() => assetLib.setAssetCategoryValue(category)}
                  className="rounded-full border border-neutral-200 px-2 py-0.5 text-[11px] text-neutral-600 transition-colors hover:bg-neutral-50"
                >
                  {category}
                </button>
              ))}
            </div>
          ) : null}
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={assetLib.assetBatchBusy}
              onClick={() => assetLib.setAssetCategoryOpen(false)}
            >
              取消
            </Button>
            <Button
              type="button"
              disabled={assetLib.assetBatchBusy}
              onClick={() => void assetLib.submitAssetCategory()}
            >
              {assetLib.assetBatchBusy ? "移动中…" : `移动 ${assetLib.selectedAssets.length} 个资产`}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 批量修改标签：添加 / 移除 / 替换三种模式 */}
      <Dialog
        open={assetLib.assetTagOpen}
        onOpenChange={(next) => {
          if (!assetLib.assetBatchBusy) assetLib.setAssetTagOpen(next)
        }}
      >
        <DialogContent className="sm:max-w-[460px]">
          <DialogHeader>
            <DialogTitle>批量修改标签</DialogTitle>
            <DialogDescription>
              将对选中的 {assetLib.selectedAssets.length} 个资产执行标签操作；多个标签用逗号或空格分隔。
            </DialogDescription>
          </DialogHeader>
          <div className="flex gap-1 rounded-lg bg-neutral-100 p-1">
            {(
              [
                { value: "add", label: "添加" },
                { value: "remove", label: "移除" },
                { value: "replace", label: "替换" },
              ] as const
            ).map((mode) => (
              <button
                key={mode.value}
                type="button"
                aria-pressed={assetLib.assetTagMode === mode.value}
                onClick={() => assetLib.setAssetTagMode(mode.value)}
                className={cn(
                  "flex-1 rounded-md px-2 py-1 text-xs transition-colors",
                  assetLib.assetTagMode === mode.value
                    ? "bg-white text-neutral-900 shadow-sm"
                    : "text-neutral-500 hover:text-neutral-700",
                )}
              >
                {mode.label}
              </button>
            ))}
          </div>
          <Input
            autoFocus
            value={assetLib.assetTagInput}
            onChange={(event) => assetLib.setAssetTagInput(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Enter" && !assetLib.assetBatchBusy) void assetLib.submitAssetTags()
            }}
            placeholder="输入标签，多个用逗号分隔"
            aria-label="标签"
          />
          {assetLib.assetAllTags.length > 0 ? (
            <div className="flex flex-wrap gap-1">
              {assetLib.assetAllTags.slice(0, 30).map((tag) => (
                <button
                  key={tag}
                  type="button"
                  onClick={() =>
                    assetLib.setAssetTagInput((current) => {
                      const parts = current.split(/[,，\s]+/).filter(Boolean)
                      if (parts.includes(tag)) return current
                      return [...parts, tag].join(", ")
                    })
                  }
                  className="rounded-full border border-neutral-200 px-2 py-0.5 text-[11px] text-neutral-600 transition-colors hover:bg-neutral-50"
                >
                  #{tag}
                </button>
              ))}
            </div>
          ) : null}
          <p className="text-[11px] text-neutral-400">每个资产最多保留 10 个标签，单个标签最多 20 个字符。</p>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={assetLib.assetBatchBusy}
              onClick={() => assetLib.setAssetTagOpen(false)}
            >
              取消
            </Button>
            <Button
              type="button"
              disabled={assetLib.assetBatchBusy}
              onClick={() => void assetLib.submitAssetTags()}
            >
              {assetLib.assetBatchBusy ? "处理中…" : `应用到 ${assetLib.selectedAssets.length} 个资产`}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* 批量删除确认：明确数量与不可恢复的后果 */}
      <AlertDialog
        open={assetLib.assetBatchDeleteOpen}
        onOpenChange={(next) => {
          if (!assetLib.assetBatchBusy) assetLib.setAssetBatchDeleteOpen(next)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>批量删除 {assetLib.selectedAssets.length} 个资产？</AlertDialogTitle>
            <AlertDialogDescription>
              资产文件会从磁盘移除，此操作不可撤销。
              {assetLib.selectedAssets.some((asset) =>
                elements.some((element) => element.type === "image" && element.imagePath === asset.path),
              ) ? (
                <span className="mt-1 block text-red-600">
                  部分素材正在当前画布中使用，删除后画布上的图片将无法显示。
                </span>
              ) : null}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={assetLib.assetBatchBusy}>取消</AlertDialogCancel>
            <AlertDialogAction
              disabled={assetLib.assetBatchBusy}
              onClick={(event) => {
                event.preventDefault()
                void assetLib.confirmBatchDeleteAssets()
              }}
              className="bg-red-600 text-white hover:bg-red-700"
            >
              {assetLib.assetBatchBusy ? "删除中…" : "删除"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* 批量导出确认：说明导出规则与目标目录由下一步选择 */}
      <AlertDialog
        open={assetLib.assetExportOpen}
        onOpenChange={(next) => {
          if (!assetLib.assetBatchBusy) assetLib.setAssetExportOpen(next)
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>导出 {assetLib.selectedAssets.length} 个资产？</AlertDialogTitle>
            <AlertDialogDescription>
              将打开文件夹选择框；文件按资产名称导出，重名会自动追加序号。导出不会删除库内资产。
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={assetLib.assetBatchBusy}>取消</AlertDialogCancel>
            <AlertDialogAction
              disabled={assetLib.assetBatchBusy}
              onClick={(event) => {
                event.preventDefault()
                void assetLib.confirmBatchExportAssets()
              }}
            >
              {assetLib.assetBatchBusy ? "导出中…" : "选择文件夹并导出"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  )
}
