import { useCallback, useEffect, useMemo, useState } from "react"
import { CalendarIcon, Save, Smartphone, X } from "lucide-react"
import { zhCN } from "date-fns/locale"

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
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Calendar } from "@/components/ui/calendar"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput, InputGroupTextarea } from "@/components/ui/input-group"
import { Label } from "@/components/ui/label"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Separator } from "@/components/ui/separator"
import { MediaLightbox } from "@/components/media-lightbox"
import { PhonePreview, type PhonePreviewMedia } from "@/components/phone-preview"
import { PhonePreviewDialog } from "@/components/phone-preview-dialog"
import { MediaSortableGrid, type DraftMediaEntry } from "@/components/work-detail/media-sortable-grid"
import { isMediaItem, mediaUrl, type DraftMediaFile } from "@/lib/file-system"
import type { MediaItem, WorkItem } from "@/types/media"

interface WorkDetailDialogProps {
  work: WorkItem | null
  open: boolean
  onOpenChange: (open: boolean) => void
  onSaveDraft: (
    work: WorkItem,
    dateKey: string,
    title: string,
    orderedMedia: DraftMediaFile[],
    textUpdates: Array<{ item: MediaItem; text: string }>,
    draftText: string,
  ) => Promise<void>
}

function dateFromKey(value: string) {
  const [year, month, day] = value.split("-").map(Number)
  if (!year || !month || !day) return undefined
  return new Date(year, month - 1, day)
}

function keyFromDate(value: Date) {
  return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, "0")}-${String(value.getDate()).padStart(2, "0")}`
}

/** 作品详情编辑与双栏手机预览弹窗 */
export function WorkDetailDialog({ work, open, onOpenChange, onSaveDraft }: WorkDetailDialogProps) {
  const [draftMedia, setDraftMedia] = useState<DraftMediaEntry[]>([])
  const [editorText, setEditorText] = useState("")
  const [title, setTitle] = useState("")
  const [dateKey, setDateKey] = useState("")
  const [datePickerOpen, setDatePickerOpen] = useState(false)
  const [previewIndex, setPreviewIndex] = useState(0)
  const [mediaPreviewOpen, setMediaPreviewOpen] = useState(false)
  const [phonePreviewOpen, setPhonePreviewOpen] = useState(false)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [discardConfirmOpen, setDiscardConfirmOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [phoneColumn, setPhoneColumn] = useState(0)
  const [phoneWide, setPhoneWide] = useState(false)

  const primaryText = work?.textFiles[0] ?? null
  const isNew = work?.id === "__new__"

  useEffect(() => {
    const wideQuery = window.matchMedia("(min-width: 1280px)")
    const syncWide = () => setPhoneWide(wideQuery.matches)
    syncWide()
    wideQuery.addEventListener("change", syncWide)
    return () => wideQuery.removeEventListener("change", syncWide)
  }, [])

  useEffect(() => {
    if (!open || !work) return
    const media = work.files.filter((file) => file.type !== "text")
    setDraftMedia(media.map((source) => ({ key: source.id, source })))
    setEditorText(primaryText?.text ?? "")
    setTitle(work.title)
    setDateKey(work.dateKey ?? new Date().toLocaleDateString("sv-SE"))
    setPreviewIndex(0)
    setMediaPreviewOpen(false)
    setPhonePreviewOpen(false)
  }, [open, primaryText?.id, primaryText?.text, work])

  const hasChanges = useMemo(() => {
    if (!work) return false
    const original = work.files.filter((file) => file.type !== "text")
    const mediaChanged =
      draftMedia.length !== original.length ||
      draftMedia.some((entry, index) => !isMediaItem(entry.source) || entry.source.id !== original[index]?.id)
    return (
      isNew ||
      mediaChanged ||
      dateKey !== work.dateKey ||
      title.trim() !== work.title ||
      Boolean(primaryText && editorText !== primaryText.text)
    )
  }, [dateKey, draftMedia, editorText, isNew, primaryText, title, work])

  const titleLength = Array.from(title).length
  const titleInvalid = !title.trim() || titleLength > 20
  const addedCount = draftMedia.filter((entry) => !isMediaItem(entry.source)).length
  const removedCount = work
    ? work.files.filter((file) => file.type !== "text" && !draftMedia.some((entry) => isMediaItem(entry.source) && entry.source.id === file.id)).length
    : 0

  const lightboxItems = useMemo<PhonePreviewMedia[]>(
    () =>
      draftMedia.map((entry) => {
        const source = entry.source
        return {
          key: entry.key,
          name: source.name,
          type: source.type === "video" ? "video" : "image",
          url: mediaUrl(source.absolutePath, source.modified),
        }
      }),
    [draftMedia],
  )

  const selectAdjacent = useCallback(
    (direction: -1 | 1) => {
      if (draftMedia.length < 2) return
      setPreviewIndex((current) => (current + direction + draftMedia.length) % draftMedia.length)
    },
    [draftMedia.length],
  )

  useEffect(() => {
    if (!open || mediaPreviewOpen || phonePreviewOpen || draftMedia.length < 2) return
    function handleKeyDown(event: KeyboardEvent) {
      const target = event.target
      if (target instanceof HTMLElement && (target.matches("input, textarea, select") || target.isContentEditable)) return
      if (event.key === "ArrowLeft" || event.key === "ArrowUp") selectAdjacent(-1)
      else if (event.key === "ArrowRight" || event.key === "ArrowDown") selectAdjacent(1)
      else return
      event.preventDefault()
    }
    window.addEventListener("keydown", handleKeyDown)
    return () => window.removeEventListener("keydown", handleKeyDown)
  }, [draftMedia.length, mediaPreviewOpen, phonePreviewOpen, open, selectAdjacent])

  useEffect(() => {
    setDiscardConfirmOpen(false)
  }, [open])

  if (!work) return null

  function handleDialogOpenChange(nextOpen: boolean) {
    if (nextOpen) {
      onOpenChange(true)
      return
    }
    if (saving) return
    if (hasChanges) {
      setDiscardConfirmOpen(true)
      return
    }
    onOpenChange(false)
  }

  async function confirmSave() {
    if (!work) return
    setSaving(true)
    try {
      const textUpdates = primaryText && editorText !== primaryText.text ? [{ item: primaryText, text: editorText }] : []
      await onSaveDraft(work, dateKey, title.trim(), draftMedia.map((entry) => entry.source), textUpdates, editorText)
      setConfirmOpen(false)
      setDiscardConfirmOpen(false)
      onOpenChange(false)
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={handleDialogOpenChange}>
      <DialogContent
        showCloseButton
        className="h-[min(94dvh,920px)] w-[calc(100vw-2rem)] max-w-[1440px] gap-0 overflow-hidden rounded-2xl p-0 shadow-2xl sm:max-w-[min(1440px,calc(100vw-2rem))]"
      >
        <DialogTitle className="sr-only">{isNew ? "新增作品" : `编辑 ${work.title}`}</DialogTitle>
        <DialogDescription className="sr-only">调整媒体顺序、编辑文案并预览作品</DialogDescription>

        <div
          style={
            phoneWide && phoneColumn > 0
              ? { gridTemplateColumns: `minmax(0, 1fr) ${phoneColumn}px` }
              : undefined
          }
          className="grid h-full min-h-0 grid-cols-1 xl:grid-cols-[minmax(0,1fr)_348px]"
        >
          <section className="min-h-0 overflow-auto p-4 pb-0 scrollbar-subtle sm:p-5 sm:pb-0 xl:pr-4">
            <MediaSortableGrid
              open={open}
              workId={work.id}
              draftMedia={draftMedia}
              setDraftMedia={setDraftMedia}
              setPreviewIndex={setPreviewIndex}
            />

            <Card className="mt-4">
              <CardHeader>
                <CardTitle>作品内容</CardTitle>
                <CardDescription>编辑作品的日期、标题和 TXT 文案</CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="space-y-2">
                  <Label htmlFor="work-date">作品日期</Label>
                  <Popover modal={false} open={datePickerOpen} onOpenChange={setDatePickerOpen}>
                    <PopoverTrigger id="work-date" render={<Button type="button" variant="outline" className="w-full justify-start" />}>
                      <CalendarIcon />
                      {dateKey || "选择作品日期"}
                    </PopoverTrigger>
                    <PopoverContent align="start" initialFocus={false} className="w-auto p-0">
                      <Calendar
                        mode="single"
                        locale={zhCN}
                        captionLayout="dropdown"
                        selected={dateFromKey(dateKey)}
                        defaultMonth={dateFromKey(dateKey)}
                        startMonth={new Date(2000, 0)}
                        endMonth={new Date()}
                        disabled={{ after: new Date() }}
                        onSelect={(date) => {
                          if (!date) return
                          setDateKey(keyFromDate(date))
                          setDatePickerOpen(false)
                        }}
                      />
                    </PopoverContent>
                  </Popover>
                </div>
                <div className="space-y-2">
                  <div className="flex items-center justify-between gap-3">
                    <Label htmlFor="work-title">作品标题</Label>
                    <Badge variant={titleInvalid ? "destructive" : "secondary"}>{titleLength}/20</Badge>
                  </div>
                  <InputGroup>
                    <InputGroupInput
                      id="work-title"
                      value={title}
                      aria-invalid={titleInvalid}
                      onChange={(event) => setTitle(Array.from(event.target.value).slice(0, 20).join(""))}
                    />
                    {title ? (
                      <InputGroupAddon align="inline-end">
                        <InputGroupButton size="icon-xs" aria-label="清空作品标题" onClick={() => setTitle("")}>
                          <X />
                        </InputGroupButton>
                      </InputGroupAddon>
                    ) : null}
                  </InputGroup>
                  {!title.trim() ? <p className="text-xs text-destructive">作品标题不能为空</p> : null}
                </div>
                <Separator />
                {primaryText || isNew ? (
                  <InputGroup>
                    <InputGroupTextarea
                      value={editorText}
                      onChange={(event) => setEditorText(event.target.value)}
                      className="min-h-[360px] resize-y leading-7"
                    />
                    {editorText ? (
                      <InputGroupAddon align="inline-end">
                        <InputGroupButton size="icon-xs" aria-label="清空 TXT 文案" onClick={() => setEditorText("")}>
                          <X />
                        </InputGroupButton>
                      </InputGroupAddon>
                    ) : null}
                  </InputGroup>
                ) : (
                  <div className="py-10 text-center text-sm text-muted-foreground">该作品暂无 TXT 文案</div>
                )}
              </CardContent>
            </Card>

            <div className="sticky bottom-0 mt-4 flex flex-wrap justify-center gap-3 bg-background/95 pt-3 pb-4 shadow-[0_-10px_24px_-16px_rgba(0,0,0,0.35)] backdrop-blur-sm">
              <PhonePreviewDialog
                media={lightboxItems}
                title={title}
                text={editorText}
                initialIndex={previewIndex}
                onOpenChange={setPhonePreviewOpen}
                trigger={
                  <Button type="button" variant="outline" className="min-w-36 rounded-full px-6 xl:hidden">
                    <Smartphone />手机预览
                  </Button>
                }
              />
              <Button className="min-w-48 rounded-full px-8" disabled={!hasChanges || titleInvalid || !dateKey || saving} onClick={() => setConfirmOpen(true)}>
                <Save />{saving ? "保存中…" : "保存"}
              </Button>
            </div>
          </section>

          <aside className="hidden min-h-0 overflow-hidden border-l bg-muted/40 xl:grid">
            <PhonePreview
              media={lightboxItems}
              title={title}
              text={editorText}
              index={previewIndex}
              onIndexChange={setPreviewIndex}
              onOpenMedia={() => setMediaPreviewOpen(true)}
              onColumnChange={setPhoneColumn}
            />
          </aside>
        </div>

        <MediaLightbox
          open={mediaPreviewOpen}
          onOpenChange={setMediaPreviewOpen}
          items={lightboxItems}
          index={previewIndex}
          onIndexChange={setPreviewIndex}
        />

        <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>确认保存这些修改？</AlertDialogTitle>
              <AlertDialogDescription className="space-y-2">
                <span className="block">保存后将立即{isNew ? "创建" : "修改"}本地作品文件夹，操作包括：</span>
                {isNew ? <span className="block">• 在 {dateKey} 下创建作品“{title.trim()}”</span> : null}
                <span className="block">• 按当前顺序将媒体重命名为 0、1、2、3…，文件后缀保持不变</span>
                {!isNew && (title.trim() !== work.title || dateKey !== work.dateKey) ? <span className="block">• 将作品移动或重命名为“{dateKey}/{title.trim()}”</span> : null}
                {addedCount ? <span className="block">• 添加 {addedCount} 个本地媒体文件</span> : null}
                {removedCount ? <span className="block">• 删除 {removedCount} 个已移除的媒体文件</span> : null}
                {primaryText && editorText !== primaryText.text ? <span className="block">• 保存 TXT 文案修改</span> : null}
                <span className="block font-medium text-foreground">保存过程中若出现异常，原有文件会自动还原，不会丢失。</span>
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel disabled={saving}>取消</AlertDialogCancel>
              <AlertDialogAction disabled={saving} onClick={(event) => { event.preventDefault(); void confirmSave() }}>
                {saving ? "执行中…" : "确认保存"}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>

        <AlertDialog open={discardConfirmOpen} onOpenChange={setDiscardConfirmOpen}>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>放弃未保存的修改？</AlertDialogTitle>
              <AlertDialogDescription>
                当前对标题、文案或媒体的修改尚未保存，关闭后这些改动将丢失。
              </AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter className="sm:justify-between">
              <Button
                type="button"
                variant="ghost"
                disabled={saving}
                className="text-destructive hover:bg-destructive/10 hover:text-destructive"
                onClick={() => {
                  setDiscardConfirmOpen(false)
                  onOpenChange(false)
                }}
              >
                不保存
              </Button>
              <div className="flex flex-col-reverse gap-2 sm:flex-row">
                <AlertDialogCancel disabled={saving}>继续编辑</AlertDialogCancel>
                <AlertDialogAction
                  disabled={titleInvalid || !dateKey || saving}
                  onClick={(event) => {
                    event.preventDefault()
                    void confirmSave()
                  }}
                >
                  {saving ? "保存中…" : "保存并关闭"}
                </AlertDialogAction>
              </div>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </DialogContent>
    </Dialog>
  )
}
