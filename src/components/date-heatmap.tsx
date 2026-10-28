import { useEffect, useMemo, useRef, useState } from "react"
import { CalendarDays, ChevronDown, ChevronUp, X } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { cn } from "@/lib/utils"
import type { DateActivity } from "@/types/media"

interface DateHeatmapProps {
  activity: DateActivity[]
  selectedDateKeys: string[]
  onDatesChange: (dateKeys: string[]) => void
}

const cellSize = 12
const cellGap = 3
const cellStep = cellSize + cellGap
const intensityClasses = ["bg-muted", "bg-primary/20", "bg-primary/35", "bg-primary/55", "bg-primary/75", "bg-primary"]

function daysInYear(year: number) {
  return Math.round((new Date(year + 1, 0, 1).getTime() - new Date(year, 0, 1).getTime()) / 86_400_000)
}

function dateKeyOf(date: Date) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`
}

function displayDate(dateKey: string) {
  const [year, month, day] = dateKey.split("-").map(Number)
  return `${year}年${month}月${day}日`
}

export function DateHeatmap({ activity, selectedDateKeys, onDatesChange }: DateHeatmapProps) {
  const activityMap = useMemo(() => new Map(activity.map((item) => [item.dateKey, item])), [activity])
  const availableYears = useMemo(() => {
    const years = [...new Set(activity.map((item) => Number(item.dateKey.slice(0, 4))))].filter(Number.isFinite).sort((a, b) => b - a)
    return years.length ? years : [new Date().getFullYear()]
  }, [activity])
  const [year, setYear] = useState(availableYears[0])
  const [expanded, setExpanded] = useState(false)
  // 框选矩形（视口坐标）：框选始终开启，无需开关状态；null 表示当前没有进行中的框选
  const [selectionRect, setSelectionRect] = useState<{ startX: number; startY: number; endX: number; endY: number } | null>(null)
  const selectionRectRef = useRef<typeof selectionRect>(null)
  const selectionOverlayRef = useRef<HTMLDivElement | null>(null)
  const heatmapGridRef = useRef<HTMLDivElement | null>(null)
  const heatmapGridBoundsRef = useRef<DOMRect | null>(null)

  useEffect(() => {
    const selectedYear = selectedDateKeys[0] ? Number(selectedDateKeys[0].slice(0, 4)) : null
    if (selectedYear && availableYears.includes(selectedYear)) {
      setYear(selectedYear)
      return
    }
    if (!availableYears.includes(year)) setYear(availableYears[0])
  }, [availableYears, selectedDateKeys, year])

  const calendar = useMemo(() => {
    const start = new Date(year, 0, 1)
    const offset = start.getDay()
    const totalDays = daysInYear(year)
    const weekCount = Math.ceil((offset + totalDays) / 7)
    const days = Array.from({ length: totalDays }, (_, index) => {
      const date = new Date(year, 0, index + 1)
      const key = dateKeyOf(date)
      return {
        key,
        week: Math.floor((offset + index) / 7),
        day: date.getDay(),
        count: activityMap.get(key)?.workCount ?? 0,
      }
    })
    const months = Array.from({ length: 12 }, (_, month) => {
      const first = new Date(year, month, 1)
      const dayIndex = Math.round((first.getTime() - start.getTime()) / 86_400_000)
      return { label: `${month + 1}月`, week: Math.floor((offset + dayIndex) / 7) }
    })
    return { weekCount, days, months }
  }, [activityMap, year])

  const yearActivity = activity.filter((item) => item.dateKey.startsWith(`${year}-`))
  const activeDays = yearActivity.length
  const workTotal = yearActivity.reduce((total, item) => total + item.workCount, 0)

  // 颜色分档的作品数下界（不含）：按当天作品数的“绝对量级”分 5 档，类似 GitHub 贡献图
  // 这样 1 条最浅、2 条次浅，避免以前按全年最大值线性映射时，2 条就显示为最深色
  const intensityUpperBounds = [1, 2, 4, 7, 10] as const

  function intensity(count: number) {
    if (count <= 0) return 0
    // 找到第一个“作品数小于该上界”的档位下标，即为颜色等级；超过全部上界则为最高档 5
    const level = intensityUpperBounds.findIndex((upperBound) => count < upperBound)
    return level === -1 ? 5 : level
  }

  function cellIntersectsSelection(week: number, day: number) {
    if (!selectionRect) return false
    const left = Math.min(selectionRect.startX, selectionRect.endX)
    const right = Math.max(selectionRect.startX, selectionRect.endX)
    const top = Math.min(selectionRect.startY, selectionRect.endY)
    const bottom = Math.max(selectionRect.startY, selectionRect.endY)
    const bounds = heatmapGridBoundsRef.current
    if (!bounds) return false
    const cellLeft = bounds.left + week * cellStep
    const cellTop = bounds.top + day * cellStep
    return cellLeft <= right && cellLeft + cellSize >= left && cellTop <= bottom && cellTop + cellSize >= top
  }

  function finishRectangleSelection() {
    const rect = selectionRectRef.current
    if (!rect) return
    const left = Math.min(rect.startX, rect.endX)
    const right = Math.max(rect.startX, rect.endX)
    const top = Math.min(rect.startY, rect.endY)
    const bottom = Math.max(rect.startY, rect.endY)
    const bounds = heatmapGridBoundsRef.current
    if (!bounds) return
    const affected = calendar.days.filter((item) => {
      if (item.count === 0) return false
      const cellLeft = bounds.left + item.week * cellStep
      const cellTop = bounds.top + item.day * cellStep
      return cellLeft <= right && cellLeft + cellSize >= left && cellTop <= bottom && cellTop + cellSize >= top
    })
    const next = new Set(selectedDateKeys)
    affected.forEach((item) => next.has(item.key) ? next.delete(item.key) : next.add(item.key))
    onDatesChange([...next].sort())
    selectionRectRef.current = null
    if (selectionOverlayRef.current) selectionOverlayRef.current.style.display = "none"
    setSelectionRect(null)
  }

  // 把选框的起止点（视口坐标）限制在热力图网格范围内，避免拖出容器后矩形画到外面
  function clampSelectionRect(rect: NonNullable<typeof selectionRect>) {
    const bounds = heatmapGridBoundsRef.current
    if (!bounds) return rect
    const clampX = (value: number) => Math.min(Math.max(value, bounds.left), bounds.right)
    const clampY = (value: number) => Math.min(Math.max(value, bounds.top), bounds.bottom)
    return {
      startX: clampX(rect.startX),
      startY: clampY(rect.startY),
      endX: clampX(rect.endX),
      endY: clampY(rect.endY),
    }
  }

  function drawSelectionRectangle(rect: NonNullable<typeof selectionRect>) {
    const overlay = selectionOverlayRef.current
    if (!overlay) return
    const bounds = heatmapGridBoundsRef.current
    // 选框最小保留 2px，保证单击落点也可见
    const width = Math.max(2, Math.abs(rect.startX - rect.endX))
    const height = Math.max(2, Math.abs(rect.startY - rect.endY))
    let left = Math.min(rect.startX, rect.endX)
    let top = Math.min(rect.startY, rect.endY)
    if (bounds) {
      // 最小 2px 在贴边时也可能越界，这里把左上点再收敛一次，保证整个矩形不超出网格
      left = Math.max(bounds.left, Math.min(left, bounds.right - width))
      top = Math.max(bounds.top, Math.min(top, bounds.bottom - height))
    }
    overlay.style.display = "block"
    overlay.style.left = `${left}px`
    overlay.style.top = `${top}px`
    overlay.style.width = `${width}px`
    overlay.style.height = `${height}px`
  }

  return (
    <Card className="gap-0 rounded-none border-x-0 border-t-0 py-0">
      <div className="flex flex-wrap items-center gap-3 px-4 py-3 sm:px-5">
        <div className="flex min-w-0 items-center gap-2">
          <div className="grid size-8 shrink-0 place-items-center rounded-lg border"><CalendarDays className="size-4" /></div>
          <div className="min-w-0">
            <h2 className="text-sm font-semibold">创作指数</h2>
            <p className="text-xs text-muted-foreground">{year} 年 · {activeDays} 个创作日 · {workTotal} 个作品</p>
          </div>
        </div>

        <div className="ml-auto flex items-center gap-2">
          {selectedDateKeys.length ? (
            <Button variant="secondary" size="sm" onClick={() => onDatesChange([])}>
              已选 {selectedDateKeys.length} 天
              <X className="size-3.5" />
            </Button>
          ) : null}
          <Select
            value={String(year)}
            items={availableYears.map((value) => ({ value: String(value), label: `${value} 年` }))}
            onValueChange={(value) => { if (value) setYear(Number(value)) }}
          >
            <SelectTrigger size="sm" className="w-[92px]"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectGroup>
                {availableYears.map((value) => <SelectItem key={value} value={String(value)}>{value} 年</SelectItem>)}
              </SelectGroup>
            </SelectContent>
          </Select>
          <Button
            variant="ghost"
            size="sm"
            aria-expanded={expanded}
            aria-controls="creation-date-heatmap"
            onClick={() => setExpanded((value) => !value)}
          >
            {expanded ? <><ChevronUp />收起</> : <><ChevronDown />展开</>}
          </Button>
        </div>
      </div>

      {expanded ? <div
        id="creation-date-heatmap"
        className="cursor-crosshair touch-none select-none overflow-x-auto border-t px-4 py-3 sm:px-5 scrollbar-subtle"
        onPointerDown={(event) => {
          // 框选始终开启：仅响应鼠标左键按下，作为框选（或单击=零尺寸框选）的起点
          if (event.button !== 0) return
          event.preventDefault()
          // 先记录热力图网格在视口中的位置，作为选框的裁剪边界
          heatmapGridBoundsRef.current = heatmapGridRef.current?.getBoundingClientRect() ?? null
          // 起点立即收敛到网格范围内，从标签区/内边距处按下时选框也不会画在网格外
          const rect = clampSelectionRect({ startX: event.clientX, startY: event.clientY, endX: event.clientX, endY: event.clientY })
          selectionRectRef.current = rect
          drawSelectionRectangle(rect)
          setSelectionRect(rect)
          event.currentTarget.setPointerCapture(event.pointerId)
        }}
        onPointerMove={(event) => {
          const current = selectionRectRef.current
          // 没有进行中的框选（未按下鼠标）时忽略移动事件
          if (!current) return
          // 终点同样限制在网格边界内，拖出容器时矩形停在边缘而不是跟着画出去
          const next = clampSelectionRect({ ...current, endX: event.clientX, endY: event.clientY })
          selectionRectRef.current = next
          drawSelectionRectangle(next)
          setSelectionRect(next)
        }}
        onPointerUp={(event) => {
          // 存在进行中的框选时，松开鼠标即完成本次选择
          if (!selectionRectRef.current) return
          if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
          finishRectangleSelection()
        }}
        onPointerCancel={() => {
          selectionRectRef.current = null
          if (selectionOverlayRef.current) selectionOverlayRef.current.style.display = "none"
          setSelectionRect(null)
        }}
      >
        <div className="min-w-max">
          <div className="relative ml-8 h-5" style={{ width: calendar.weekCount * cellStep }}>
            {calendar.months.map((month) => (
              <span key={month.label} className="absolute top-0 text-[10px] text-muted-foreground" style={{ left: month.week * cellStep }}>
                {month.label}
              </span>
            ))}
          </div>
          <div className="flex items-start gap-2">
            <div className="grid w-6 shrink-0 grid-rows-7 gap-[3px] text-right text-[9px] leading-3 text-muted-foreground">
              <span />
              <span>一</span>
              <span />
              <span>三</span>
              <span />
              <span>五</span>
              <span />
            </div>
            <div
              ref={heatmapGridRef}
              className="relative grid gap-[3px]"
              style={{
                gridTemplateColumns: `repeat(${calendar.weekCount}, ${cellSize}px)`,
                gridTemplateRows: `repeat(7, ${cellSize}px)`,
              }}
            >
              <div
                ref={selectionOverlayRef}
                className="pointer-events-none fixed z-[100] hidden rounded-sm border-2 border-primary bg-primary/15 ring-1 ring-background"
              />
              {calendar.days.map((day) => {
                const level = intensity(day.count)
                const currentlySelected = selectedDateKeys.includes(day.key)
                const affectedBySelection = day.count > 0 && cellIntersectsSelection(day.week, day.day)
                const previewSelected = affectedBySelection ? !currentlySelected : currentlySelected
                return (
                  <div
                    key={day.key}
                    className="group relative"
                    style={{ gridColumn: day.week + 1, gridRow: day.day + 1 }}
                  >
                    <button
                      type="button"
                      disabled={day.count === 0}
                      aria-label={`${displayDate(day.key)}，${day.count} 个作品`}
                      className={cn(
                        "pointer-events-none block size-3 rounded-[2px] transition disabled:cursor-default",
                        intensityClasses[level],
                        previewSelected && "ring-2 ring-primary ring-offset-1 ring-offset-background",
                        affectedBySelection && currentlySelected && "opacity-30 ring-0",
                        affectedBySelection && !currentlySelected && "scale-110",
                      )}
                    />
                    {day.count > 0 ? (
                      <div
                        role="tooltip"
                        className="pointer-events-none absolute bottom-full left-1/2 z-20 mb-2 hidden -translate-x-1/2 whitespace-nowrap rounded-md bg-popover px-2 py-1 text-[11px] text-popover-foreground ring-1 ring-foreground/10 group-hover:block group-focus-within:block"
                      >
                        {displayDate(day.key)} · {day.count} 个作品
                      </div>
                    ) : null}
                  </div>
                )
              })}
            </div>
          </div>
          <div className="mt-2 flex items-center justify-end gap-1 text-[10px] text-muted-foreground">
            <span className="mr-1">少</span>
            {intensityClasses.map((className, index) => <span key={index} className={cn("size-3 rounded-[2px]", className)} />)}
            <span className="ml-1">多</span>
          </div>
        </div>
      </div> : null}
    </Card>
  )
}
