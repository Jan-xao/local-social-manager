import type { usePageLayout } from "./hooks/use-page-layout"
import type { Dispatch, SetStateAction } from "react"
import { Lock } from "lucide-react"

import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { cn } from "@/lib/utils"
import type { PdfWatermarkSettings } from "@/types/desktop"
import {
  EXPORT_QUALITY_PRESETS,
  IMAGE_SCALE_MAX,
  IMAGE_SCALE_MIN,
  PAGE_PRESETS,
  PAGE_SIZE_MAX_INCH,
  PAGE_SIZE_MIN_INCH,
} from "./constants"
import { Toggle } from "./controls"
import { formatEstimate } from "./math"

interface PageSettingsPanelProps {
  pageLayout: ReturnType<typeof usePageLayout>
  draft: PdfWatermarkSettings
  setDraft: Dispatch<SetStateAction<PdfWatermarkSettings>>
  currentQuality: number
  estimatedBytes: number | null
}

/**
 * 右侧「页面与底图」设置面板：页面尺寸预设/输入/比例锁、底图缩放重置、压缩档位与体积预估。
 */
export function PageSettingsPanel({
  pageLayout,
  draft,
  setDraft,
  currentQuality,
  estimatedBytes,
}: PageSettingsPanelProps) {
  const {
    pageWidthInch,
    pageHeightInch,
    pageInput,
    setPageInput,
    ratioLocked,
    setRatioLocked,
    currentIsPreset,
    lastCustomSize,
    resetPageSize: onResetPageSize,
    applyPageSize: onApplyPageSize,
    handlePageInput: onHandlePageInput,
    resetImageTransform: onResetImageTransform,
  } = pageLayout
  return (
    <div className="space-y-4">
      {/* 页面尺寸：标题容器最右侧放重置 */}
      <section className="space-y-2 rounded-lg bg-muted/50 px-3 py-2">
        <div className="flex items-center justify-between">
          <span className="text-sm font-medium">页面尺寸</span>
          <button
            type="button"
            onClick={onResetPageSize}
            className="text-[11px] text-muted-foreground transition-colors hover:text-foreground"
          >
            重置
          </button>
        </div>
        {/* 常用预设 + 上次自定义尺寸 */}
        <div className="flex flex-wrap gap-1">
          {PAGE_PRESETS.map((preset) => {
            const active =
              Math.abs(preset.width - pageWidthInch) < 0.05 && Math.abs(preset.height - pageHeightInch) < 0.05
            return (
              <button
                key={preset.label}
                type="button"
                onClick={() => onApplyPageSize(preset.width, preset.height)}
                title={`${preset.label} · ${preset.width}×${preset.height} in`}
                className={cn(
                  "rounded-md px-2 py-1 text-[11px] ring-1 transition-colors",
                  active
                    ? "bg-primary text-primary-foreground ring-primary"
                    : "bg-background text-muted-foreground ring-black/10 hover:text-foreground",
                )}
              >
                {preset.label}
              </button>
            )
          })}
          {lastCustomSize && !currentIsPreset ? (
            <button
              type="button"
              onClick={() => onApplyPageSize(lastCustomSize.width, lastCustomSize.height)}
              title="套用上次使用的自定义尺寸"
              className="rounded-md bg-background px-2 py-1 text-[11px] text-muted-foreground ring-1 ring-black/10 transition-colors hover:text-foreground"
            >
              上次 {lastCustomSize.width}×{lastCustomSize.height}
            </button>
          ) : null}
        </div>

        {/* 比例锁定 */}
        <div className="flex items-center justify-between rounded-md bg-background/60 px-2 py-1.5">
          <span className="flex items-center gap-1 text-[11px] text-muted-foreground">
            <Lock className="size-3" />
            锁定比例（当前 1 : {(pageHeightInch / pageWidthInch).toFixed(2)}）
          </span>
          <Toggle checked={ratioLocked} onChange={setRatioLocked} label="锁定页面比例" />
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div className="space-y-1">
            <Label className="text-xs">宽（英寸）</Label>
            <Input
              type="number"
              min={PAGE_SIZE_MIN_INCH}
              max={PAGE_SIZE_MAX_INCH}
              step={0.1}
              value={pageInput.width}
              onChange={(event) => onHandlePageInput("width", event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  setPageInput((current) => ({ ...current, width: String(pageWidthInch) }))
                  event.currentTarget.blur()
                } else if (event.key === "Enter") {
                  event.currentTarget.blur()
                }
              }}
              onBlur={() => setPageInput((current) => ({ ...current, width: String(pageWidthInch) }))}
              className="h-8 text-xs"
            />
          </div>
          <div className="space-y-1">
            <Label className="text-xs">高（英寸）</Label>
            <Input
              type="number"
              min={PAGE_SIZE_MIN_INCH}
              max={PAGE_SIZE_MAX_INCH}
              step={0.1}
              value={pageInput.height}
              onChange={(event) => onHandlePageInput("height", event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  setPageInput((current) => ({ ...current, height: String(pageHeightInch) }))
                  event.currentTarget.blur()
                } else if (event.key === "Enter") {
                  event.currentTarget.blur()
                }
              }}
              onBlur={() => setPageInput((current) => ({ ...current, height: String(pageHeightInch) }))}
              className="h-8 text-xs"
            />
          </div>
        </div>
      </section>

      {/* 底图 */}
      <section className="space-y-2 rounded-lg bg-muted/50 px-3 py-2">
        <div className="flex items-center justify-between">
          <span className="text-sm font-medium">底图</span>
          <button
            type="button"
            onClick={onResetImageTransform}
            className="text-[11px] text-muted-foreground transition-colors hover:text-foreground"
          >
            重置
          </button>
        </div>
        <div className="space-y-1">
          <div className="flex items-center justify-between">
            <Label className="text-xs">缩放</Label>
            <span className="text-xs tabular-nums text-muted-foreground">
              {Math.round((Number(draft.imageScale) || 1) * 100)}%
            </span>
          </div>
          <input
            type="range"
            min={IMAGE_SCALE_MIN}
            max={IMAGE_SCALE_MAX}
            step={0.05}
            value={Number(draft.imageScale) || 1}
            onChange={(event) => setDraft((current) => ({ ...current, imageScale: Number(event.target.value) }))}
            className="w-full accent-primary"
            aria-label="底图缩放"
          />
        </div>
        <p className="text-[11px] leading-relaxed text-muted-foreground">
          页面尺寸对所有页生效；此视图下可直接在画布上拖动底图位置。
        </p>
      </section>

      {/* 压缩档位 */}
      <section className="space-y-2 rounded-lg bg-muted/50 px-3 py-2">
        <div className="flex items-center justify-between">
          <span className="text-sm font-medium">压缩档位</span>
          <span className="text-[11px] tabular-nums text-muted-foreground">
            {currentQuality >= 100 ? "无损" : currentQuality}
          </span>
        </div>
        <Select
          value={String(currentQuality)}
          items={[
            ...EXPORT_QUALITY_PRESETS.map((preset) => ({
              value: String(preset.value),
              label: `${preset.label}（${preset.value}）`,
            })),
            ...(EXPORT_QUALITY_PRESETS.some((preset) => preset.value === currentQuality)
              ? []
              : [{ value: String(currentQuality), label: `自定义（${currentQuality}）` }]),
          ]}
          onValueChange={(value) => {
            if (!value) return
            setDraft((current) => ({ ...current, exportQuality: Number(value) }))
          }}
        >
          <SelectTrigger className="w-full" aria-label="压缩档位">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectGroup>
              {EXPORT_QUALITY_PRESETS.map((preset) => (
                <SelectItem key={preset.value} value={String(preset.value)}>
                  {preset.label}（{preset.value}）
                </SelectItem>
              ))}
              {EXPORT_QUALITY_PRESETS.some((preset) => preset.value === currentQuality) ? null : (
                <SelectItem value={String(currentQuality)}>自定义（{currentQuality}）</SelectItem>
              )}
            </SelectGroup>
          </SelectContent>
        </Select>
        <input
          type="range"
          min={1}
          max={100}
          step={1}
          value={currentQuality}
          onChange={(event) => setDraft((current) => ({ ...current, exportQuality: Number(event.target.value) }))}
          className="w-full accent-primary"
          aria-label="压缩档位数值"
        />
        <div className="flex items-center justify-between rounded-md bg-background/60 px-2 py-1.5 text-[11px]">
          <span className="text-muted-foreground">预估导出体积（参考值）</span>
          <span className="font-medium tabular-nums">
            {estimatedBytes === null ? "—" : formatEstimate(estimatedBytes)}
          </span>
        </div>
        <p className="text-[11px] leading-relaxed text-muted-foreground">
          100 档保留底图分辨率。文字、形状和手绘以矢量导出，重复水印共用一份资源。文件大小包含 PDF 页面和索引开销。
        </p>
      </section>
    </div>
  )
}
