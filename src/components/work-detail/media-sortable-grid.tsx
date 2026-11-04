import { useEffect, useLayoutEffect, useRef, useState, type Dispatch, type DragEvent as ReactDragEvent, type SetStateAction } from "react"
import { ChevronDown, ChevronUp, GripVertical, ImagePlus, Trash2 } from "lucide-react"
import { toast } from "sonner"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card, CardAction, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card"
import { mediaTypeOf, mediaUrl, type DraftMediaFile } from "@/lib/file-system"
import { cn } from "@/lib/utils"
import type { NewMediaFile } from "@/types/media"

export interface DraftMediaEntry {
  key: string
  source: DraftMediaFile
}

/** 草稿媒体缩略预览：无论已保存媒体还是新选文件，都直接走 media:// 直链 */
function DraftPreview({ source, contain = false, controls = contain }: { source: DraftMediaFile; contain?: boolean; controls?: boolean }) {
  const url = mediaUrl(source.absolutePath, source.modified)

  if (!url) return <div className="h-full w-full animate-pulse bg-muted" />
  const previewClassName = cn("h-full w-full", contain ? "object-contain" : "object-cover")
  if (source.type === "video") return <video src={url} controls={controls} muted={!controls} className={previewClassName} />
  return <img src={url} alt={source.name} className={previewClassName} />
}

interface MediaSortableGridProps {
  open: boolean
  workId: string
  draftMedia: DraftMediaEntry[]
  setDraftMedia: Dispatch<SetStateAction<DraftMediaEntry[]>>
  setPreviewIndex: Dispatch<SetStateAction<number>>
}

/**
 * 作品详情可排序媒体网格：
 * 支持选择器批量添加、访达文件直拖落点插入、HTML5 拖拽重排（含 FLIP 过渡动画）及折叠展开。
 */
export function MediaSortableGrid({
  open,
  workId,
  draftMedia,
  setDraftMedia,
  setPreviewIndex,
}: MediaSortableGridProps) {
  const [mediaExpanded, setMediaExpanded] = useState(false)
  const [draggedKey, setDraggedKey] = useState<string | null>(null)
  const mediaGridRef = useRef<HTMLDivElement | null>(null)
  const mediaNodeRefs = useRef(new Map<string, HTMLDivElement>())
  const previousMediaRects = useRef(new Map<string, DOMRect>())
  const mediaAnimationsRef = useRef(new Map<string, Animation>())
  const dragPreviewRef = useRef<HTMLElement | null>(null)
  const lastSwapTargetRef = useRef<string | null>(null)

  useEffect(() => {
    if (!open) return
    setMediaExpanded(false)
    setDraggedKey(null)
  }, [open, workId])

  useLayoutEffect(() => {
    if (previousMediaRects.current.size === 0) return

    mediaNodeRefs.current.forEach((node, key) => {
      const previousRect = previousMediaRects.current.get(key)
      if (!previousRect) return
      const nextRect = node.getBoundingClientRect()
      const deltaX = previousRect.left - nextRect.left
      const deltaY = previousRect.top - nextRect.top
      if (deltaX === 0 && deltaY === 0) return

      mediaAnimationsRef.current.get(key)?.cancel()
      const animation = node.animate(
        [
          { transform: `translate(${deltaX}px, ${deltaY}px)` },
          { transform: "translate(0, 0)" },
        ],
        { duration: 240, easing: "cubic-bezier(0.22, 1, 0.36, 1)" },
      )
      mediaAnimationsRef.current.set(key, animation)
      animation.onfinish = () => mediaAnimationsRef.current.delete(key)
    })
    previousMediaRects.current.clear()
  }, [draftMedia])

  useEffect(() => () => dragPreviewRef.current?.remove(), [])

  const mediaOverflows = draftMedia.length + 1 > 6

  function revealNewEntries(firstKey: string) {
    setMediaExpanded(true)
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        mediaNodeRefs.current.get(firstKey)?.scrollIntoView({ block: "nearest", behavior: "smooth" })
      })
    })
  }

  function closestMediaTargetAt(clientX: number, clientY: number): { key: string; insertBefore: boolean } | null {
    const grid = mediaGridRef.current
    if (!grid) return null
    let target: { key: string; insertBefore: boolean } | null = null
    let closestDistance = Number.POSITIVE_INFINITY
    mediaNodeRefs.current.forEach((node, key) => {
      const rect = node.getBoundingClientRect()
      const centerX = rect.left + rect.width / 2
      const centerY = rect.top + rect.height / 2
      const distance = Math.hypot(clientX - centerX, clientY - centerY)
      if (distance < closestDistance) {
        closestDistance = distance
        const insertBefore = Math.abs(clientX - centerX) <= Math.abs(clientY - centerY) ? clientY < centerY : clientX < centerX
        target = { key, insertBefore }
      }
    })
    return target
  }

  function insertDraftMedia(entries: DraftMediaEntry[], target: { key: string; insertBefore: boolean } | null) {
    setDraftMedia((current) => {
      const index = target ? current.findIndex((entry) => entry.key === target.key) : -1
      if (index < 0) return [...current, ...entries]
      const next = [...current]
      const insertAt = target!.insertBefore ? index : index + 1
      next.splice(insertAt, 0, ...entries)
      return next
    })
  }

  async function addMediaFiles() {
    const picked = await window.desktop.pickMediaFiles()
    if (!picked.length) return
    const entries = picked.map((source, index) => ({
      key: `new-${source.absolutePath}-${source.modified}-${index}-${crypto.randomUUID()}`,
      source,
    }))
    setDraftMedia((current) => [...current, ...entries])
    revealNewEntries(entries[0].key)
  }

  function handleDropFiles(event: ReactDragEvent<HTMLDivElement>) {
    event.preventDefault()
    const files = Array.from(event.dataTransfer?.files ?? [])
    if (!files.length) return
    const dropped = files
      .map((file) => {
        const absolutePath = window.desktop.getFilePath(file)
        const type = mediaTypeOf(file.name)
        if (!absolutePath || (type !== "image" && type !== "video")) return null
        return { name: file.name, absolutePath, type, size: file.size, modified: file.lastModified } satisfies NewMediaFile
      })
      .filter((file) => file !== null)
    if (!dropped.length) {
      toast.error("只能添加图片或视频文件。")
      return
    }
    const entries = dropped.map((source, index) => ({
      key: `new-${source.absolutePath}-${source.modified}-${index}-${crypto.randomUUID()}`,
      source,
    }))
    insertDraftMedia(entries, closestMediaTargetAt(event.clientX, event.clientY))
    toast.success(`已添加 ${entries.length} 个媒体文件。`)
    revealNewEntries(entries[0].key)
  }

  function removeMedia(index: number) {
    setDraftMedia((current) => current.filter((_, itemIndex) => itemIndex !== index))
    setPreviewIndex((current) => Math.max(0, Math.min(current, draftMedia.length - 2)))
  }

  function previewMediaPosition(overKey: string) {
    if (!draggedKey || draggedKey === overKey) return
    if (lastSwapTargetRef.current === overKey) return
    lastSwapTargetRef.current = overKey
    setDraftMedia((current) => {
      const from = current.findIndex((entry) => entry.key === draggedKey)
      const to = current.findIndex((entry) => entry.key === overKey)
      if (from < 0 || to < 0 || from === to) return current

      previousMediaRects.current = new Map(
        [...mediaNodeRefs.current].map(([key, node]) => [key, node.getBoundingClientRect()]),
      )
      const next = [...current]
      const [entry] = next.splice(from, 1)
      next.splice(to, 0, entry)
      return next
    })
    setPreviewIndex((current) => {
      const selectedKey = draftMedia[current]?.key
      if (selectedKey !== draggedKey) return current
      const nextIndex = draftMedia.findIndex((entry) => entry.key === overKey)
      return nextIndex < 0 ? current : nextIndex
    })
  }

  function previewMediaAtPointer(event: ReactDragEvent<HTMLDivElement>) {
    event.preventDefault()
    event.dataTransfer.dropEffect = "move"
    if (!draggedKey) return
    const target = closestMediaTargetAt(event.clientX, event.clientY)
    if (target) previewMediaPosition(target.key)
  }

  function createDragPreview(event: ReactDragEvent<HTMLDivElement>) {
    dragPreviewRef.current?.remove()
    const sourceNode = event.currentTarget
    const sourceRect = sourceNode.getBoundingClientRect()
    const previewNode = sourceNode.cloneNode(true) as HTMLDivElement

    previewNode.setAttribute("aria-hidden", "true")
    previewNode.style.position = "fixed"
    previewNode.style.top = "-10000px"
    previewNode.style.left = "-10000px"
    previewNode.style.width = `${sourceRect.width}px`
    previewNode.style.height = `${sourceRect.height}px`
    previewNode.style.opacity = "1"
    previewNode.style.transform = "scale(1.04)"
    previewNode.style.boxShadow = "0 18px 36px rgb(0 0 0 / 0.24)"
    previewNode.style.pointerEvents = "none"
    document.body.appendChild(previewNode)
    dragPreviewRef.current = previewNode

    event.dataTransfer.setDragImage(
      previewNode,
      event.clientX - sourceRect.left,
      event.clientY - sourceRect.top,
    )
  }

  function finishDragging() {
    setDraggedKey(null)
    lastSwapTargetRef.current = null
    dragPreviewRef.current?.remove()
    dragPreviewRef.current = null
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>媒体编辑</CardTitle>
        <CardDescription>拖动媒体调整保存后的文件顺序</CardDescription>
        <CardAction><Badge variant="secondary">{draftMedia.length} 个</Badge></CardAction>
      </CardHeader>
      <CardContent>
        <div
          ref={mediaGridRef}
          className={cn(
            "relative grid grid-cols-[repeat(auto-fill,96px)] gap-3",
            !mediaExpanded && mediaOverflows && "max-h-32 overflow-hidden",
          )}
          onDragOver={previewMediaAtPointer}
          onDrop={handleDropFiles}
        >
          <Button
            type="button"
            variant="outline"
            className="aspect-[3/4] h-auto w-24 shrink-0 border-dashed"
            onClick={() => void addMediaFiles()}
          >
            <span className="grid gap-1 place-items-center text-xs"><ImagePlus className="size-7" />添加</span>
          </Button>
          {draftMedia.map((entry, index) => (
            <div
              key={entry.key}
              ref={(node) => {
                if (node) mediaNodeRefs.current.set(entry.key, node)
                else mediaNodeRefs.current.delete(entry.key)
              }}
              draggable
              className={cn(
                "group relative aspect-[3/4] w-24 shrink-0 cursor-grab overflow-hidden rounded-lg border bg-muted transition-[transform,box-shadow] duration-150 hover:-translate-y-0.5 hover:shadow-md active:cursor-grabbing",
                draggedKey === entry.key && "opacity-0",
              )}
              onDragStart={(event) => {
                event.dataTransfer.effectAllowed = "move"
                event.dataTransfer.setData("text/plain", entry.key)
                createDragPreview(event)
                setDraggedKey(entry.key)
              }}
              onDragEnd={finishDragging}
              onClick={() => setPreviewIndex(index)}
            >
              <DraftPreview source={entry.source} />
              <span className="absolute top-0 left-0 flex h-6 min-w-6 select-none items-center justify-center rounded-[6px_0_8px_0] bg-black/40 px-1 text-xs font-medium text-white">
                {index + 1}
              </span>
              <GripVertical className="absolute bottom-1.5 left-1.5 size-4 text-primary-foreground" />
              <Button
                type="button"
                size="icon"
                variant="destructive"
                aria-label={`移除 ${entry.source.name}`}
                className="absolute top-1.5 right-1.5 opacity-0 transition-opacity group-hover:opacity-100"
                onClick={(event) => {
                  event.stopPropagation()
                  removeMedia(index)
                }}
              >
                <Trash2 className="size-3.5" />
              </Button>
            </div>
          ))}
        </div>
      </CardContent>
      {mediaOverflows ? (
        <CardFooter className="justify-center border-t-0 bg-transparent pt-2 pb-1">
          <Button type="button" size="sm" variant="ghost" className="text-muted-foreground" onClick={() => setMediaExpanded((value) => !value)}>
            {mediaExpanded ? <>收起媒体 <ChevronUp /></> : <>展开所有媒体 <ChevronDown /></>}
          </Button>
        </CardFooter>
      ) : null}
    </Card>
  )
}
