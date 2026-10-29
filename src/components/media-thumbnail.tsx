import { useEffect, useRef, useState } from "react"
import { FileText, Video } from "lucide-react"

import { mediaThumbUrl, mediaUrl } from "@/lib/file-system"
import { cn } from "@/lib/utils"
import type { MediaItem } from "@/types/media"

interface MediaThumbnailProps {
  item: MediaItem
  className?: string
  compact?: boolean
}

/**
 * 惰性视频封面：仅在进入视口附近（rootMargin = 200px）时才挂载真实的 <video> 元数据加载，
 * 避免大量视频作品同时触发主进程 Range 请求和解码器初始化。
 */
function LazyVideoThumbnail({ url, className, compact }: { url: string; className?: string; compact: boolean }) {
  const hostRef = useRef<HTMLDivElement | null>(null)
  const [active, setActive] = useState(() => typeof IntersectionObserver === "undefined")

  useEffect(() => {
    const node = hostRef.current
    if (!node || typeof IntersectionObserver === "undefined") return
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries[0]
        if (!entry) return
        if (entry.isIntersecting) setActive(true)
      },
      { rootMargin: "200px" },
    )
    observer.observe(node)
    return () => observer.disconnect()
  }, [])

  return (
    <div ref={hostRef} className={cn("relative h-full w-full overflow-hidden bg-muted", className)}>
      {active ? (
        <video
          src={url}
          muted
          preload="metadata"
          className="pointer-events-none h-full w-full object-cover"
        />
      ) : (
        <div className="grid h-full w-full place-items-center text-muted-foreground">
          <Video className={compact ? "size-4 opacity-70" : "size-7 opacity-60"} />
        </div>
      )}
    </div>
  )
}

export function MediaThumbnail({ item, className, compact = false }: MediaThumbnailProps) {
  // 文本文件没有可预览的媒体资源
  if (item.type === "text") {
    if (compact) {
      return (
        <div className={cn("grid h-full w-full place-items-center bg-muted text-muted-foreground", className)}>
          <FileText className="size-4" />
        </div>
      )
    }

    return (
      <div className={cn("h-full w-full overflow-hidden bg-muted/60 p-4 font-mono text-[11px] leading-5 whitespace-pre-wrap text-muted-foreground", className)}>
        {item.text.slice(0, 700) || "空 TXT 文件"}
      </div>
    )
  }

  // 图片缩略图请求适当分辨率（列表小图 160px / 网格封面 480px），主进程按需缩放并缓存
  if (item.type === "image") {
    const thumbUrl = mediaThumbUrl(item.absolutePath, compact ? 160 : 480, item.modified)
    return (
      <img
        src={thumbUrl}
        alt={item.name}
        loading="lazy"
        decoding="async"
        className={cn("h-full w-full object-cover", className)}
      />
    )
  }

  const url = mediaUrl(item.absolutePath, item.modified)
  return <LazyVideoThumbnail url={url} className={className} compact={compact} />
}
