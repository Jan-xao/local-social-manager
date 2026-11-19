import {
  BookmarkPlus,
  Check,
  ChevronLeft,
  ChevronRight,
  Download,
  FolderInput,
  FolderOpen,
  ImagePlus,
  Loader2,
  Minus,
  MoreHorizontal,
  Pencil,
  Search,
  SlidersHorizontal,
  Sparkles,
  Tags,
  Trash2,
  X,
} from "lucide-react"

import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { mediaUrl } from "@/lib/file-system"
import { cn } from "@/lib/utils"
import type { LibraryAsset, PdfWatermarkElement } from "@/types/desktop"
import { AssetBatchDialogs } from "./asset-batch-dialogs"
import { AssetUploadDialog } from "./asset-upload-dialog"
import { ASSET_DRAG_MIME } from "./constants"
import type { UseAssetLibraryReturn } from "./use-asset-library"

/** 资产复选框：支持选中 / 未选中 / 半选 */
function AssetCheckbox({
  checked,
  indeterminate,
  onToggle,
  label,
}: {
  checked: boolean
  indeterminate: boolean
  onToggle: () => void
  label: string
}) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={indeterminate ? "mixed" : checked}
      aria-label={label}
      title={label}
      onClick={(event) => {
        event.stopPropagation()
        onToggle()
      }}
      className={cn(
        "flex size-4 shrink-0 items-center justify-center rounded border transition-colors",
        checked || indeterminate
          ? "border-primary bg-primary text-primary-foreground"
          : "border-neutral-300 bg-white/90 hover:border-neutral-400",
      )}
    >
      {indeterminate ? <Minus className="size-3" /> : checked ? <Check className="size-3" /> : null}
    </button>
  )
}

/** 批量操作条上的图标按钮 */
function AssetBatchAction({
  Icon,
  label,
  onClick,
  disabled,
  danger = false,
}: {
  Icon: typeof Sparkles
  label: string
  onClick: () => void
  disabled: boolean
  danger?: boolean
}) {
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      disabled={disabled}
      onClick={onClick}
      className={cn(
        "flex size-7 items-center justify-center rounded-lg transition-colors disabled:cursor-not-allowed disabled:opacity-35",
        danger
          ? "text-red-500 hover:bg-red-50"
          : "text-neutral-600 hover:bg-neutral-100 hover:text-neutral-900",
      )}
    >
      <Icon className="size-4" />
    </button>
  )
}

/** 筛选面板里的胶囊选项 */
function AssetFilterChip({ label, active, onClick }: { label: string; active: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        "h-6 max-w-[132px] truncate rounded-full px-2.5 text-[11px] transition-colors",
        active ? "bg-neutral-900 text-white" : "bg-neutral-100 text-neutral-600 hover:bg-neutral-200",
      )}
    >
      {label}
    </button>
  )
}

/** 单张资产缩略图卡片 */
function AssetTile({ asset, assetLib }: { asset: LibraryAsset; assetLib: UseAssetLibraryReturn }) {
  const renaming = assetLib.assetRenamingId === asset.id
  const selected = assetLib.selectedAssetIds.has(asset.id)
  const tooltip = [
    asset.name,
    asset.category ? `分类：${asset.category}` : "",
    asset.tags.length ? `标签：${asset.tags.join("、")}` : "",
  ]
    .filter(Boolean)
    .join("\n")

  return (
    <div
      draggable={!renaming}
      onDragStart={(event) => {
        event.dataTransfer.setData(ASSET_DRAG_MIME, asset.id)
        event.dataTransfer.effectAllowed = "copy"
      }}
      title={tooltip}
      className={cn(
        "group relative aspect-square overflow-hidden rounded-lg bg-[#f4f5f7] transition-shadow",
        selected ? "ring-2 ring-primary" : "ring-1 ring-black/5 hover:ring-black/10",
      )}
    >
      <div
        className={cn(
          "absolute left-1 top-1 z-10 transition-opacity",
          selected ? "opacity-100" : "opacity-0 group-hover:opacity-100",
        )}
      >
        <AssetCheckbox
          checked={selected}
          indeterminate={false}
          onToggle={() => assetLib.toggleAssetSelected(asset.id)}
          label={selected ? "取消选择该资产" : "选择该资产"}
        />
      </div>

      <div className="absolute right-1 top-1 z-10 opacity-0 transition-opacity group-hover:opacity-100">
        <DropdownMenu>
          <DropdownMenuTrigger
            render={
              <button
                type="button"
                title="更多操作"
                aria-label={`更多操作：${asset.name}`}
                onClick={(event) => event.stopPropagation()}
                className="flex size-5 items-center justify-center rounded-md bg-white/90 text-neutral-600 shadow-sm transition-colors hover:bg-white hover:text-neutral-900"
              />
            }
          >
            <MoreHorizontal className="size-3" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" sideOffset={4} className="w-[140px]">
            <DropdownMenuItem onClick={() => assetLib.startAssetRename(asset)}>
              <Pencil className="size-3.5" />
              重命名
            </DropdownMenuItem>
            <DropdownMenuItem onClick={() => void assetLib.revealAssetInFolder(asset)}>
              <FolderOpen className="size-3.5" />
              在访达中显示
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onClick={() => assetLib.setAssetDeleteTarget(asset)}>
              <Trash2 className="size-3.5" />
              删除
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>

      <button
        type="button"
        onClick={() => void assetLib.insertAssetToCanvas(asset)}
        title={`添加「${asset.name}」到当前页`}
        aria-label={`添加「${asset.name}」到当前页`}
        className="absolute inset-0 cursor-copy p-1.5"
      >
        <img
          src={mediaUrl(asset.path)}
          alt={asset.name}
          draggable={false}
          className="size-full rounded-md object-contain transition-transform duration-300 ease-out group-hover:scale-105 motion-reduce:transition-none motion-reduce:group-hover:scale-100"
        />
      </button>
      {selected ? <span className="pointer-events-none absolute inset-0 bg-primary/5" /> : null}

      {!renaming ? (
        <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/60 via-black/20 to-transparent px-1.5 pb-1 pt-5">
          <span className="block truncate text-[10px] leading-4 text-white">{asset.name}</span>
        </div>
      ) : (
        <div className="absolute inset-x-1 bottom-1 z-20">
          <input
            autoFocus
            value={assetLib.assetRenameValue}
            onChange={(event) => assetLib.setAssetRenameValue(event.target.value)}
            onBlur={() => void assetLib.commitAssetRename()}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault()
                event.currentTarget.blur()
              }
              if (event.key === "Escape") {
                event.preventDefault()
                assetLib.assetRenameCancelRef.current = true
                assetLib.setAssetRenamingId(null)
              }
            }}
            aria-label="资产名称"
            className="h-5 w-full min-w-0 rounded border border-neutral-200 bg-white px-1 text-[10px] text-neutral-700 outline-none focus:border-neutral-400"
          />
        </div>
      )}
    </div>
  )
}

/**
 * 资产库面板：搜索 + 筛选排序 + 添加入口 + 批量工具栏 + 分页网格 + 上传/批量弹窗。
 */
export function AssetLibraryPanel({
  assetLib,
  elements,
}: {
  assetLib: UseAssetLibraryReturn
  elements: PdfWatermarkElement[]
}) {
  const collectableCount = assetLib.selectedImagePaths().length
  const loading = assetLib.assetsLoading && assetLib.assets.length === 0
  const pageStart =
    assetLib.assetFiltered.length === 0 ? 0 : (assetLib.assetPage - 1) * assetLib.assetPageSize + 1
  const pageEnd = Math.min(assetLib.assetFiltered.length, assetLib.assetPage * assetLib.assetPageSize)
  const progressPercent =
    assetLib.assetProgress && assetLib.assetProgress.total > 0
      ? Math.min(100, Math.floor((assetLib.assetProgress.processed / assetLib.assetProgress.total) * 100))
      : 0

  return (
    <div className="flex h-full min-h-0 flex-col gap-2">
      {/* 搜索 + 筛选入口 */}
      <div className="flex shrink-0 items-center gap-1.5">
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-neutral-400" />
          <Input
            value={assetLib.assetQuery}
            onChange={(event) => assetLib.setAssetQuery(event.target.value)}
            placeholder="搜索素材"
            aria-label="搜索资产"
            className="h-8 rounded-full border-0 bg-[#f2f3f6] pl-8 pr-8 text-xs shadow-none focus-visible:ring-1 focus-visible:ring-neutral-300"
          />
          {assetLib.assetQuery ? (
            <button
              type="button"
              onClick={() => assetLib.setAssetQuery("")}
              title="清空搜索"
              aria-label="清空搜索"
              className="absolute right-1.5 top-1/2 flex size-5 -translate-y-1/2 items-center justify-center rounded-full text-neutral-400 transition-colors hover:bg-neutral-200 hover:text-neutral-600"
            >
              <X className="size-3" />
            </button>
          ) : null}
        </div>

        <Popover open={assetLib.assetFilterOpen} onOpenChange={assetLib.setAssetFilterOpen}>
          <PopoverTrigger
            render={
              <button
                type="button"
                title="筛选与排序"
                aria-label="筛选与排序"
                className={cn(
                  "relative flex size-8 shrink-0 items-center justify-center rounded-full border transition-colors",
                  assetLib.activeAssetFilterCount > 0
                    ? "border-primary/40 bg-primary/5 text-primary"
                    : "border-neutral-200 text-neutral-600 hover:bg-neutral-50",
                )}
              />
            }
          >
            <SlidersHorizontal className="size-4" />
            {assetLib.activeAssetFilterCount > 0 ? (
              <span className="absolute -right-1 -top-1 flex size-3.5 items-center justify-center rounded-full bg-primary text-[9px] font-medium text-primary-foreground">
                {assetLib.activeAssetFilterCount}
              </span>
            ) : null}
          </PopoverTrigger>
          <PopoverContent align="end" className="w-[252px] p-3" sideOffset={6}>
            <div className="space-y-3">
              <section>
                <p className="mb-1.5 text-[11px] font-medium text-neutral-500">分类</p>
                <div className="flex flex-wrap gap-1">
                  <AssetFilterChip
                    label="全部"
                    active={!assetLib.assetCategoryFilter}
                    onClick={() => assetLib.setAssetCategoryFilter("")}
                  />
                  {assetLib.assets.some((asset) => !asset.category) ? (
                    <AssetFilterChip
                      label="未分类"
                      active={assetLib.assetCategoryFilter === "__uncategorized__"}
                      onClick={() => assetLib.setAssetCategoryFilter("__uncategorized__")}
                    />
                  ) : null}
                  {assetLib.assetCategories.map((category) => (
                    <AssetFilterChip
                      key={category}
                      label={category}
                      active={assetLib.assetCategoryFilter === category}
                      onClick={() => assetLib.setAssetCategoryFilter(category)}
                    />
                  ))}
                </div>
              </section>

              <section>
                <p className="mb-1.5 text-[11px] font-medium text-neutral-500">标签</p>
                <div className="scrollbar-none flex max-h-[92px] flex-wrap gap-1 overflow-y-auto">
                  <AssetFilterChip
                    label="全部"
                    active={!assetLib.assetTagFilter}
                    onClick={() => assetLib.setAssetTagFilter("")}
                  />
                  {assetLib.assetAllTags.length === 0 ? (
                    <span className="text-[11px] leading-6 text-neutral-400">暂无标签</span>
                  ) : (
                    assetLib.assetAllTags.map((tag) => (
                      <AssetFilterChip
                        key={tag}
                        label={`#${tag}`}
                        active={assetLib.assetTagFilter === tag}
                        onClick={() => assetLib.setAssetTagFilter(tag)}
                      />
                    ))
                  )}
                </div>
              </section>

              <section>
                <p className="mb-1.5 text-[11px] font-medium text-neutral-500">排序</p>
                <div className="flex gap-1">
                  <AssetFilterChip
                    label="最新"
                    active={assetLib.assetSort === "newest"}
                    onClick={() => assetLib.setAssetSort("newest")}
                  />
                  <AssetFilterChip
                    label="最早"
                    active={assetLib.assetSort === "oldest"}
                    onClick={() => assetLib.setAssetSort("oldest")}
                  />
                  <AssetFilterChip
                    label="名称"
                    active={assetLib.assetSort === "name"}
                    onClick={() => assetLib.setAssetSort("name")}
                  />
                </div>
              </section>

              <div className="flex items-center justify-between border-t border-neutral-100 pt-2">
                <span className="text-[11px] text-neutral-400">共 {assetLib.assetFiltered.length} 个素材</span>
                <button
                  type="button"
                  onClick={assetLib.resetAssetFilters}
                  disabled={!assetLib.hasActiveAssetFilter}
                  className="text-[11px] text-neutral-600 transition-colors hover:text-neutral-900 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  重置筛选
                </button>
              </div>
            </div>
          </PopoverContent>
        </Popover>
      </div>

      {/* 添加入口 */}
      <div className="flex shrink-0 items-center gap-1.5">
        <Button
          type="button"
          size="sm"
          onClick={assetLib.openAssetUpload}
          disabled={assetLib.assetBusy}
          className="h-8 flex-1 rounded-lg text-xs"
        >
          <ImagePlus className="size-3.5" />
          上传素材
        </Button>
        <button
          type="button"
          title="收藏选中图片"
          aria-label="收藏选中图片"
          onClick={() => void assetLib.collectSelectedImages()}
          disabled={collectableCount === 0 || assetLib.assetBusy}
          className="flex size-8 shrink-0 items-center justify-center rounded-lg border border-neutral-200 text-neutral-600 transition-colors hover:border-neutral-300 hover:bg-neutral-50 disabled:cursor-not-allowed disabled:opacity-40"
        >
          <BookmarkPlus className="size-4" />
        </button>
      </div>

      {/* 批量操作进度 */}
      {assetLib.assetProgress ? (
        <div className="flex shrink-0 items-center gap-2">
          <div className="h-1 flex-1 overflow-hidden rounded-full bg-neutral-200">
            <div
              className="h-full rounded-full bg-primary transition-[width] duration-150"
              style={{ width: `${progressPercent}%` }}
            />
          </div>
          <span className="w-8 text-right text-[10px] tabular-nums text-neutral-500">{progressPercent}%</span>
        </div>
      ) : null}

      {/* 列表区域 */}
      <div className="scrollbar-none min-h-0 flex-1 overflow-y-auto p-1">
        {loading ? (
          <div className="flex h-full min-h-[240px] flex-col items-center justify-center gap-2 text-xs text-neutral-400">
            <Loader2 className="size-5 animate-spin" />
            正在读取资产…
          </div>
        ) : assetLib.assetsError && assetLib.assets.length === 0 ? (
          <div className="flex h-full min-h-[240px] flex-col items-center justify-center gap-3 px-2 text-center">
            <span className="flex size-14 items-center justify-center rounded-2xl bg-red-50 text-red-500">
              <FolderOpen className="size-6" />
            </span>
            <p className="text-sm font-medium text-neutral-700">资产库加载失败</p>
            <p className="max-w-[260px] break-all text-xs text-neutral-400">{assetLib.assetsError}</p>
            <button
              type="button"
              onClick={assetLib.retryAssetsLoad}
              className="mt-1 rounded-lg border border-neutral-200 px-3 py-1 text-xs text-neutral-700 transition-colors hover:bg-neutral-50"
            >
              重试
            </button>
          </div>
        ) : assetLib.assets.length === 0 ? (
          <div className="flex h-full min-h-[240px] flex-col items-center justify-center gap-3 text-center">
            <span className="flex size-14 items-center justify-center rounded-2xl bg-neutral-100 text-neutral-400">
              <FolderOpen className="size-6" />
            </span>
            <p className="text-sm font-medium text-neutral-700">暂无资产</p>
            <p className="text-xs text-neutral-400">通过上方按钮添加图片，可在本作品库内跨作品复用</p>
          </div>
        ) : assetLib.assetFiltered.length === 0 ? (
          <div className="flex h-full min-h-[200px] flex-col items-center justify-center gap-3 px-2 text-center text-xs text-neutral-400">
            <p>
              {assetLib.assetQuery.trim()
                ? `没有匹配「${assetLib.assetQuery.trim()}」的资产`
                : "没有符合当前筛选条件的资产"}
            </p>
            {assetLib.hasActiveAssetFilter ? (
              <button
                type="button"
                onClick={assetLib.resetAssetFilters}
                className="rounded-lg border border-neutral-200 px-3 py-1 text-xs text-neutral-700 transition-colors hover:bg-neutral-50"
              >
                清除搜索与筛选
              </button>
            ) : null}
          </div>
        ) : (
          <div className="grid grid-cols-3 gap-1.5">
            {assetLib.assetPageItems.map((asset) => (
              <AssetTile key={asset.id} asset={asset} assetLib={assetLib} />
            ))}
          </div>
        )}
      </div>

      {/* 多选操作条 */}
      {assetLib.selectedAssets.length > 0 ? (
        <div className="flex shrink-0 items-center gap-1.5 rounded-xl border border-neutral-200 bg-white px-2 py-1.5 shadow-sm">
          <button
            type="button"
            onClick={assetLib.toggleSelectAllFiltered}
            title={assetLib.allFilteredSelected ? "取消全选当前搜索结果" : "全选当前搜索结果"}
            className="rounded-md px-1 py-0.5 text-[11px] text-neutral-600 transition-colors hover:text-neutral-900"
          >
            {assetLib.allFilteredSelected ? "取消全选" : "全选"}
          </button>
          <span className="text-[11px] tabular-nums text-neutral-400">已选 {assetLib.selectedAssets.length}</span>
          <div className="ml-auto flex items-center gap-0.5">
            <AssetBatchAction
              Icon={FolderInput}
              label="批量移动分类"
              onClick={() => {
                assetLib.setAssetCategoryValue("")
                assetLib.setAssetCategoryOpen(true)
              }}
              disabled={assetLib.assetBatchBusy}
            />
            <AssetBatchAction
              Icon={Tags}
              label="批量修改标签"
              onClick={() => {
                assetLib.setAssetTagInput("")
                assetLib.setAssetTagMode("add")
                assetLib.setAssetTagOpen(true)
              }}
              disabled={assetLib.assetBatchBusy}
            />
            <AssetBatchAction
              Icon={Download}
              label="批量导出"
              onClick={() => assetLib.setAssetExportOpen(true)}
              disabled={assetLib.assetBatchBusy}
            />
            <AssetBatchAction
              Icon={Trash2}
              label="批量删除"
              onClick={() => assetLib.setAssetBatchDeleteOpen(true)}
              disabled={assetLib.assetBatchBusy}
              danger
            />
            <span className="mx-0.5 h-4 w-px bg-neutral-200" />
            <button
              type="button"
              onClick={() => assetLib.setSelectedAssetIds(new Set())}
              title="退出多选"
              aria-label="退出多选"
              className="flex size-6 items-center justify-center rounded-md text-neutral-400 transition-colors hover:bg-neutral-100 hover:text-neutral-700"
            >
              <X className="size-3.5" />
            </button>
          </div>
        </div>
      ) : null}

      {/* 分页 */}
      {assetLib.assetFiltered.length > 0 ? (
        <div className="flex shrink-0 items-center gap-1.5 border-t border-neutral-100 pt-2">
          <Select
            value={String(assetLib.assetPageSize)}
            items={[9, 18, 36].map((size) => ({ value: String(size), label: `${size} / 页` }))}
            onValueChange={(value) => {
              if (!value) return
              assetLib.setAssetPageSize(Number(value))
            }}
          >
            <SelectTrigger className="h-7 w-[70px] text-[11px]" aria-label="每页资产数量">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectGroup>
                {[9, 18, 36].map((size) => (
                  <SelectItem key={size} value={String(size)}>
                    {size} / 页
                  </SelectItem>
                ))}
              </SelectGroup>
            </SelectContent>
          </Select>
          <span className="ml-auto text-[11px] tabular-nums text-neutral-400">
            {pageStart}-{pageEnd}
          </span>
          <input
            type="text"
            inputMode="numeric"
            aria-label="资产页码"
            value={assetLib.assetPageInput ?? String(assetLib.assetPage)}
            onChange={(event) => assetLib.setAssetPageInput(event.target.value.replace(/\D/g, ""))}
            onBlur={assetLib.commitAssetPageInput}
            onKeyDown={(event) => {
              if (event.key === "Enter") {
                event.preventDefault()
                assetLib.commitAssetPageInput()
              } else if (event.key === "Escape") {
                event.preventDefault()
                assetLib.setAssetPageInput(null)
              }
            }}
            className="h-7 w-9 rounded-md border border-neutral-200 bg-white text-center text-[11px] tabular-nums outline-none focus:border-neutral-400"
          />
          <span className="text-[11px] tabular-nums text-neutral-400">/ {assetLib.assetPageCount}</span>
          <button
            type="button"
            aria-label="上一页"
            title="上一页"
            disabled={assetLib.assetPage <= 1}
            onClick={() => assetLib.setAssetPage((current) => Math.max(1, current - 1))}
            className="flex size-7 items-center justify-center rounded-md text-neutral-500 transition-colors hover:bg-neutral-100 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <ChevronLeft className="size-4" />
          </button>
          <button
            type="button"
            aria-label="下一页"
            title="下一页"
            disabled={assetLib.assetPage >= assetLib.assetPageCount}
            onClick={() => assetLib.setAssetPage((current) => Math.min(assetLib.assetPageCount, current + 1))}
            className="flex size-7 items-center justify-center rounded-md text-neutral-500 transition-colors hover:bg-neutral-100 disabled:cursor-not-allowed disabled:opacity-40"
          >
            <ChevronRight className="size-4" />
          </button>
        </div>
      ) : null}

      <AssetUploadDialog assetLib={assetLib} />
      <AssetBatchDialogs assetLib={assetLib} elements={elements} />
    </div>
  )
}
