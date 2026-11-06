import { useEffect, useRef, useState } from "react"
import {
  ChevronLeft,
  ChevronRight,
  Download,
  Loader2,
  RotateCw,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react"

import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip"
import { cn } from "@/lib/utils"
import {
  LIGHTBOX_MAX_PCT,
  LIGHTBOX_MAX_SCALE,
  LIGHTBOX_MIN_PCT,
  LIGHTBOX_MIN_SCALE,
  LIGHTBOX_SCALE_STEP,
  useLightboxTransform,
} from "./media-lightbox/use-lightbox-transform"

/** 灯箱支持的媒体种类 */
export type LightboxMediaType = "image" | "video"

/** 单条媒体数据：url 与 getFile 二选一；本地文件句柄场景用 getFile 惰性转成 blob URL */
export interface MediaLightboxItem {
  key: string
  name: string
  type: LightboxMediaType
  url?: string
  getFile?: () => Promise<File>
}

export interface MediaLightboxProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  items: MediaLightboxItem[]
  index: number
  onIndexChange: (index: number) => void
}

/** “原始尺寸”状态图标：四角取景框 + 中心小方块 */
function OriginalSizeIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      className="size-[18px]"
      aria-hidden="true"
    >
      <path d="M8 3H5a2 2 0 0 0-2 2v3" />
      <path d="M16 3h3a2 2 0 0 1 2 2v3" />
      <path d="M8 21H5a2 2 0 0 1-2-2v-3" />
      <path d="M16 21h3a2 2 0 0 0 2-2v-3" />
      <rect x="9.5" y="9.5" width="5" height="5" rx="1" />
    </svg>
  )
}

/** “适应页面”状态图标 */
function FitPageIcon() {
  return (
    <span
      className="grid size-[18px] place-items-center rounded-[5px] border-[1.6px] text-[7.5px] leading-none font-bold"
      aria-hidden="true"
    >
      1:1
    </span>
  )
}

/** 把媒体项解析成可直接播放的地址；本地文件走 blob URL，并在切换/关闭时回收 */
function useItemUrl(item: MediaLightboxItem | null) {
  const [url, setUrl] = useState<string | null>(item?.url ?? null)

  useEffect(() => {
    let active = true
    let objectUrl: string | null = null

    if (!item) {
      setUrl(null)
      return
    }
    if (item.url) {
      setUrl(item.url)
      return () => {
        active = false
      }
    }
    setUrl(null)
    item.getFile?.().then((file) => {
      if (!active) return
      objectUrl = URL.createObjectURL(file)
      setUrl(objectUrl)
    })

    return () => {
      active = false
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [item])

  return url
}

/** 胶囊工具栏里的圆形图标按钮 */
function ToolbarButton({
  label,
  disabled,
  onClick,
  children,
}: {
  label: string
  disabled?: boolean
  onClick?: () => void
  children: React.ReactNode
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        aria-label={label}
        disabled={disabled}
        onClick={onClick}
        render={<button type="button" disabled={disabled} />}
        className="flex size-8 shrink-0 items-center justify-center rounded-full text-white/75 outline-none transition-colors hover:bg-white/10 hover:text-white focus-visible:bg-white/10 focus-visible:text-white disabled:pointer-events-none disabled:opacity-30"
      >
        {children}
      </TooltipTrigger>
      <TooltipContent side="top" sideOffset={10} className="max-w-[240px]">
        {label}
      </TooltipContent>
    </Tooltip>
  )
}

function ToolbarDivider() {
  return <div className="mx-1 h-5 w-px shrink-0 bg-white/15" aria-hidden="true" />
}

/**
 * 多媒体灯箱预览组件：
 * 交互状态与手势变换委托给 useLightboxTransform，组件负责媒体视口渲染与底部工具栏。
 */
export function MediaLightbox({ open, onOpenChange, items, index, onIndexChange }: MediaLightboxProps) {
  const item = items[index] ?? null
  const toolbarRef = useRef<HTMLDivElement | null>(null)
  const url = useItemUrl(open ? item : null)

  const {
    setStageElement,
    natural,
    turns,
    renderScale,
    renderW,
    renderH,
    mediaW,
    mediaH,
    canPan,
    isFitPage,
    percent,
    grabbing,
    pctDraft,
    setPctDraft,
    pageDraft,
    setPageDraft,
    hasLoadedOnce,
    outerTransform,
    enterAnimClass,
    scaleAt,
    go,
    toggleFitOriginal,
    rotateClockwise,
    commitPercent,
    commitPage,
    handleEditableKeyDown,
    handlePointerDown,
    handlePointerMove,
    handlePointerUp,
    handleDoubleClick,
    handleMediaLoaded,
  } = useLightboxTransform({
    open,
    itemKey: item?.key,
    hasItem: item !== null,
    itemCount: items.length,
    index,
    onIndexChange,
    toolbarRef,
  })

  function downloadCurrent() {
    if (!url || !item) return
    const anchor = document.createElement("a")
    anchor.href = url
    anchor.download = item.name
    anchor.rel = "noopener"
    document.body.appendChild(anchor)
    anchor.click()
    anchor.remove()
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={false}
        overlayForceRender={false}
        className="top-0 left-1/2 grid h-dvh w-screen max-w-none -translate-x-1/2 translate-y-0 place-items-center gap-0 overflow-hidden rounded-none border-0 bg-transparent p-0 shadow-none ring-0 sm:max-w-none"
      >
        <DialogTitle className="sr-only">媒体预览</DialogTitle>
        <DialogDescription className="sr-only">
          {item ? `第 ${index + 1} 项，共 ${items.length} 项：${item.name}` : "暂无可预览的媒体"}
        </DialogDescription>

        <div
          ref={setStageElement}
          className="absolute inset-0 touch-none select-none overflow-hidden"
          onClick={() => onOpenChange(false)}
        >
          <div aria-hidden="true" className="absolute inset-0 bg-zinc-950/90" />
          {item && url ? (
            <div
              key={item.key}
              className={cn(
                "absolute top-1/2 left-1/2",
                item.type === "video" && !canPan && "cursor-default",
                (item.type !== "video" || canPan) && (grabbing ? "cursor-grabbing" : "cursor-grab"),
              )}
              style={{
                width: renderW,
                height: renderH,
                transform: outerTransform,
              }}
              onClick={(event) => event.stopPropagation()}
              onPointerDown={handlePointerDown}
              onPointerMove={handlePointerMove}
              onPointerUp={handlePointerUp}
              onPointerCancel={handlePointerUp}
              onDoubleClick={handleDoubleClick}
            >
              <div className={cn("absolute inset-0", enterAnimClass)}>
                <div
                  className="absolute top-1/2 left-1/2 transition-transform duration-300"
                  style={{
                    width: mediaW,
                    height: mediaH,
                    transform: `translate(-50%, -50%) rotate(${turns * 90}deg)`,
                    transitionTimingFunction: "cubic-bezier(0.45, 0.05, 0.25, 1)",
                    backfaceVisibility: "hidden",
                  }}
                >
                  {item.type === "video" ? (
                    <video
                      key={url}
                      src={url}
                      controls
                      playsInline
                      className={cn("h-full w-full object-contain", !natural && "opacity-0")}
                      onLoadedMetadata={(event) => handleMediaLoaded(event.currentTarget)}
                    />
                  ) : (
                    <img
                      key={url}
                      src={url}
                      alt={item.name}
                      draggable={false}
                      className={cn("h-full w-full object-contain", !natural && "opacity-0")}
                      onLoad={(event) => handleMediaLoaded(event.currentTarget)}
                    />
                  )}
                </div>
                {!natural && !hasLoadedOnce ? (
                  <Loader2 className="absolute inset-0 m-auto size-8 animate-spin text-white/70" aria-hidden="true" />
                ) : null}
              </div>
            </div>
          ) : item ? (
            !hasLoadedOnce ? (
              <Loader2 className="absolute inset-0 m-auto size-8 animate-spin text-white/70" aria-hidden="true" />
            ) : null
          ) : (
            <p className="absolute inset-0 grid place-items-center text-sm text-white/60">暂无可预览的媒体</p>
          )}

          <TooltipProvider delay={300}>
            <Tooltip>
              <TooltipTrigger
                aria-label="关闭预览"
                onClick={() => onOpenChange(false)}
                render={<button type="button" />}
                className="absolute top-4 right-4 z-10 flex size-10 items-center justify-center rounded-full bg-black/35 text-white/80 ring-1 ring-white/15 outline-none backdrop-blur-md transition-colors hover:bg-black/55 hover:text-white focus-visible:bg-black/55 focus-visible:text-white"
              >
                <X className="size-5" />
              </TooltipTrigger>
              <TooltipContent side="bottom" sideOffset={10} className="max-w-[240px]">
                关闭预览（Esc）
              </TooltipContent>
            </Tooltip>

            <div
              ref={toolbarRef}
              className="absolute bottom-4 left-1/2 z-10 flex max-w-[calc(100vw-2rem)] -translate-x-1/2 items-center gap-0.5 overflow-x-auto rounded-full bg-zinc-900/85 p-1.5 text-white shadow-2xl ring-1 ring-white/10 backdrop-blur-md [scrollbar-width:none] sm:bottom-6 [&::-webkit-scrollbar]:hidden"
              onClick={(event) => event.stopPropagation()}
            >
              {items.length > 1 ? (
                <>
                  <ToolbarButton label="上一张" onClick={() => go(-1)}>
                    <ChevronLeft className="size-[18px]" />
                  </ToolbarButton>
                  <div className="flex h-8 shrink-0 items-center text-xs font-medium tabular-nums text-white/90">
                    <Tooltip>
                      <TooltipTrigger
                        render={
                          <input
                            type="text"
                            inputMode="numeric"
                            aria-label="输入页码跳转"
                            value={pageDraft ?? String(index + 1)}
                            onChange={(event) => setPageDraft(event.target.value.replace(/\D/g, "").slice(0, 4))}
                            onFocus={(event) => {
                              setPageDraft(String(index + 1))
                              requestAnimationFrame(() => event.target.select())
                            }}
                            onBlur={commitPage}
                            onKeyDown={(event) =>
                              handleEditableKeyDown(event, commitPage, () => setPageDraft(null))
                            }
                            className="h-8 w-7 rounded-full border-0 bg-transparent p-0 text-center outline-none transition-colors hover:bg-white/10 focus-visible:bg-white/10"
                          />
                        }
                      />
                      <TooltipContent side="top" sideOffset={10} className="max-w-[240px]">
                        跳转到指定页（1-{items.length}）
                      </TooltipContent>
                    </Tooltip>
                    <span className="pr-1 text-white/55">/{items.length}</span>
                  </div>
                  <ToolbarButton label="下一张" onClick={() => go(1)}>
                    <ChevronRight className="size-[18px]" />
                  </ToolbarButton>
                  <ToolbarDivider />
                </>
              ) : null}

              <ToolbarButton label="缩小" disabled={!natural || renderScale <= LIGHTBOX_MIN_SCALE + 1e-6} onClick={() => scaleAt(renderScale - LIGHTBOX_SCALE_STEP)}>
                <ZoomOut className="size-[18px]" />
              </ToolbarButton>
              <Tooltip>
                <TooltipTrigger
                  render={
                    <input
                      type="text"
                      inputMode="numeric"
                      aria-label="输入缩放百分比"
                      disabled={!natural}
                      value={pctDraft ?? (percent === null ? "—" : `${percent}%`)}
                      onChange={(event) => setPctDraft(event.target.value.replace(/\D/g, "").slice(0, 3))}
                      onFocus={(event) => {
                        setPctDraft(String(percent ?? ""))
                        requestAnimationFrame(() => event.target.select())
                      }}
                      onBlur={commitPercent}
                      onKeyDown={(event) =>
                        handleEditableKeyDown(event, commitPercent, () => setPctDraft(null))
                      }
                      className="h-8 w-12 shrink-0 rounded-full border-0 bg-transparent p-0 text-center text-xs font-medium tabular-nums text-white/90 outline-none transition-colors hover:bg-white/10 focus-visible:bg-white/10 disabled:pointer-events-none disabled:opacity-30"
                    />
                  }
                />
                <TooltipContent side="top" sideOffset={10} className="max-w-[240px]">
                  输入百分比缩放（{LIGHTBOX_MIN_PCT}-{LIGHTBOX_MAX_PCT}%）
                </TooltipContent>
              </Tooltip>
              <ToolbarButton label="放大" disabled={!natural || renderScale >= LIGHTBOX_MAX_SCALE - 1e-6} onClick={() => scaleAt(renderScale + LIGHTBOX_SCALE_STEP)}>
                <ZoomIn className="size-[18px]" />
              </ToolbarButton>
              <ToolbarButton
                label={isFitPage ? "原始尺寸" : "适应页面"}
                disabled={!natural}
                onClick={toggleFitOriginal}
              >
                {isFitPage ? <OriginalSizeIcon /> : <FitPageIcon />}
              </ToolbarButton>

              <ToolbarDivider />

              <ToolbarButton label="旋转" disabled={!natural} onClick={rotateClockwise}>
                <RotateCw className="size-[18px]" />
              </ToolbarButton>
              <ToolbarButton label="下载" disabled={!url} onClick={downloadCurrent}>
                <Download className="size-[18px]" />
              </ToolbarButton>
            </div>
          </TooltipProvider>
        </div>
      </DialogContent>
    </Dialog>
  )
}
