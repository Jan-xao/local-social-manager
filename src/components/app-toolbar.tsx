import { useState } from "react"
import { CalendarDays, Check, Grid2X2, ImageIcon, List, ListChecks, Search, SlidersHorizontal, Video, X } from "lucide-react"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { ButtonGroup } from "@/components/ui/button-group"
import { InputGroup, InputGroupAddon, InputGroupButton, InputGroupInput } from "@/components/ui/input-group"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import type { SelectableMediaType, SortMode, ViewMode, WorkCounts } from "@/types/media"

/** 筛选弹层内 segmented control 的两种编辑模式：编辑“包含”集合 / 编辑“不包含”集合 */
type TypeFilterMode = "include" | "exclude"

interface AppToolbarProps {
  query: string
  onQueryChange: (value: string) => void
  sortMode: SortMode
  onSortModeChange: (value: SortMode) => void
  viewMode: ViewMode
  onViewModeChange: (value: ViewMode) => void
  /** 网格视图多选模式开关（进入后点击卡片勾选，底部出现打包操作条） */
  selectMode?: boolean
  onToggleSelectMode?: () => void
  selectedDateKeys: string[]
  onClearDate: () => void
  resultCount: number
  /** 必须包含的内容类型（多个之间为 AND 关系） */
  includeTypes: SelectableMediaType[]
  onIncludeTypesChange: (value: SelectableMediaType[]) => void
  /** 必须不包含的内容类型（与 includeTypes 互斥） */
  excludeTypes: SelectableMediaType[]
  onExcludeTypesChange: (value: SelectableMediaType[]) => void
  counts: WorkCounts
}

function displayDate(dateKey: string) {
  const [, month, day] = dateKey.split("-")
  return `${Number(month)}月${Number(day)}日`
}

export function AppToolbar({
  query,
  onQueryChange,
  sortMode,
  onSortModeChange,
  viewMode,
  onViewModeChange,
  selectMode = false,
  onToggleSelectMode,
  selectedDateKeys,
  onClearDate,
  resultCount,
  includeTypes,
  onIncludeTypesChange,
  excludeTypes,
  onExcludeTypesChange,
  counts,
}: AppToolbarProps) {
  // 可选的内容类型清单（仅一份，切换“包含/不包含”时复用同一列表）
  const mediaTypes: Array<{ value: SelectableMediaType; label: string; icon: typeof ImageIcon }> = [
    { value: "image", label: "图片", icon: ImageIcon },
    { value: "video", label: "视频", icon: Video },
  ]
  // 当前正在编辑哪一个集合；仅为弹层内部视图状态，关闭弹层不影响已选条件
  const [typeMode, setTypeMode] = useState<TypeFilterMode>("include")
  // 生效中的内容类型条件总数（包含 + 不包含），用于弹层内“清除”入口的显隐与可访问性
  const typeConditionCount = includeTypes.length + excludeTypes.length
  // 是否存在任何生效中的筛选条件（内容类型条件或日期框选）；仅作布尔判断，不展示数量
  const hasActiveFilters = typeConditionCount > 0 || selectedDateKeys.length > 0

  /**
   * 点击类型行：
   * - 类型已在当前模式集合中 → 取消勾选（从当前集合移除）
   * - 否则 → 加入当前集合，并从另一个集合移除（互斥移动，不弹冲突提示）
   * 即使类型处于另一个模式（显示“已包含/已排除”弱标签），行依然可点击
   */
  function applyType(type: SelectableMediaType) {
    if (typeMode === "include") {
      if (includeTypes.includes(type)) {
        onIncludeTypesChange(includeTypes.filter((value) => value !== type))
      } else {
        onIncludeTypesChange([...includeTypes, type])
        onExcludeTypesChange(excludeTypes.filter((value) => value !== type))
      }
    } else {
      if (excludeTypes.includes(type)) {
        onExcludeTypesChange(excludeTypes.filter((value) => value !== type))
      } else {
        onExcludeTypesChange([...excludeTypes, type])
        onIncludeTypesChange(includeTypes.filter((value) => value !== type))
      }
    }
  }

  /** 清空全部内容类型条件（包含 + 不包含） */
  function clearTypeFilters() {
    onIncludeTypesChange([])
    onExcludeTypesChange([])
  }

  return (
    <div className="flex flex-wrap items-center gap-3 border-b bg-background px-4 py-3 sm:px-5">
      <Select
        value={sortMode}
        items={[
          { value: "date-desc", label: "日期倒序" },
          { value: "modified-desc", label: "最近修改" },
          { value: "title", label: "标题排序" },
        ]}
        onValueChange={(value) => value && onSortModeChange(value as SortMode)}
      >
        <SelectTrigger className="w-32 rounded-full" aria-label="作品排序"><SelectValue /></SelectTrigger>
        <SelectContent>
          <SelectGroup>
            <SelectItem value="date-desc">日期倒序</SelectItem>
            <SelectItem value="modified-desc">最近修改</SelectItem>
            <SelectItem value="title">标题排序</SelectItem>
          </SelectGroup>
        </SelectContent>
      </Select>

      {/* 弹性占位：排序下拉保持最左，筛选标签及右侧控件整体靠右 */}
      <div className="min-w-0 flex-1" />

      {/* 已生效的筛选标签：紧贴筛选图标左侧展示，标签过多时自动换行；不再展示“N 个结果” */}
      <div className="flex min-w-0 flex-wrap items-center justify-end gap-2">
        {/* 已生效的“包含”条件 Chip，× 只移除这一条包含条件 */}
        {mediaTypes.filter(({ value }) => includeTypes.includes(value)).map(({ value, label, icon: Icon }) => (
          <Badge key={`include-${value}`} variant="outline" className="h-8 gap-1.5 rounded-full pl-3 pr-1">
            <Icon />
            {`包含${label}`}
            <button type="button" className="grid size-5 place-items-center rounded-full hover:bg-foreground/10" aria-label={`取消包含${label}条件`} onClick={() => onIncludeTypesChange(includeTypes.filter((item) => item !== value))}>
              <X className="size-3" />
            </button>
          </Badge>
        ))}
        {/* 已生效的“不包含”条件 Chip，× 只移除这一条排除条件 */}
        {mediaTypes.filter(({ value }) => excludeTypes.includes(value)).map(({ value, label, icon: Icon }) => (
          <Badge key={`exclude-${value}`} variant="outline" className="h-8 gap-1.5 rounded-full pl-3 pr-1">
            <Icon />
            {`排除${label}`}
            <button type="button" className="grid size-5 place-items-center rounded-full hover:bg-foreground/10" aria-label={`取消排除${label}条件`} onClick={() => onExcludeTypesChange(excludeTypes.filter((item) => item !== value))}>
              <X className="size-3" />
            </button>
          </Badge>
        ))}
        {selectedDateKeys.length ? (
          <Badge variant="outline" className="h-8 gap-1.5 rounded-full pl-3 pr-1">
            <CalendarDays />
            {selectedDateKeys.length === 1 ? displayDate(selectedDateKeys[0]) : `${selectedDateKeys.length} 个日期`}
            <button type="button" className="grid size-5 place-items-center rounded-full hover:bg-foreground/10" aria-label="清除日期筛选" onClick={onClearDate}>
              <X className="size-3" />
            </button>
          </Badge>
        ) : null}
      </div>

      <Popover>
        {/* 存在生效条件时按钮使用轻量激活态（secondary）；右上角徽标展示生效筛选条件总数
            （包含/排除各算 1 条，日期框选作为 1 条），为 0 时不渲染 */}
        <PopoverTrigger render={<Button type="button" variant={hasActiveFilters ? "secondary" : "ghost"} size="icon" className="relative" aria-label={`筛选作品${hasActiveFilters ? `，已选 ${typeConditionCount + (selectedDateKeys.length > 0 ? 1 : 0)} 个条件` : ""}`} />}>
          <SlidersHorizontal />
          {hasActiveFilters ? (
            <span className="absolute -top-1 -right-1 grid h-4 min-w-4 place-items-center rounded-full bg-primary px-1 text-[10px] leading-none font-semibold text-primary-foreground tabular-nums">
              {typeConditionCount + (selectedDateKeys.length > 0 ? 1 : 0)}
            </span>
          ) : null}
        </PopoverTrigger>
        {/* gap-0 覆盖 PopoverContent 默认的 gap-2.5：菜单节奏统一交由各区块自身 padding/margin 控制，避免间距叠加 */}
        <PopoverContent align="end" className="w-60 gap-0 p-1">
          {/* 标题行：左侧分组标题（菜单 label 规范），右上角为“清除全部内容类型条件”入口。
              按钮始终渲染、无激活条件时 invisible 占位，保证标题行高度恒定，
              勾选/取消时 Popover 不发生高度重排 */}
          <div className="flex items-center justify-between gap-2 px-3 pb-1 pt-1.5">
            <p className="text-xs font-medium text-muted-foreground">内容类型</p>
            <Button
              type="button"
              variant="ghost"
              size="xs"
              aria-label="清除全部内容类型筛选"
              aria-hidden={typeConditionCount === 0}
              tabIndex={typeConditionCount === 0 ? -1 : 0}
              className={[
                // -mr-2 让按钮右缘落到距弹层 4px 处，与列表行右缘对齐
                "-mr-2 h-5 px-1 text-muted-foreground hover:text-foreground",
                typeConditionCount === 0 ? "invisible" : "",
              ].join(" ")}
              onClick={clearTypeFilters}
            >
              <X />清除
            </Button>
          </div>

          {/* 包含 / 不包含 segmented control：只切换编辑目标，不复制类型列表；
              px-1 使按钮组左右边缘（距弹层 4px）与列表行 hover 背景块严格对齐，底部留 6px 分组间距 */}
          <div className="pb-1.5">
            <ButtonGroup className="w-full">
              <Button
                type="button"
                className="flex-1"
                variant={typeMode === "include" ? "secondary" : "ghost"}
                aria-pressed={typeMode === "include"}
                onClick={() => setTypeMode("include")}
              >
                包含
              </Button>
              <Button
                type="button"
                className="flex-1"
                variant={typeMode === "exclude" ? "secondary" : "ghost"}
                aria-pressed={typeMode === "exclude"}
                onClick={() => setTypeMode("exclude")}
              >
                不包含
              </Button>
            </ButtonGroup>
          </div>

          {/* 唯一一份类型列表：勾选状态跟随当前编辑模式 */}
          {mediaTypes.map(({ value, label, icon: Icon }) => {
            // 当前模式集合中是否勾选
            const inCurrent = typeMode === "include" ? includeTypes.includes(value) : excludeTypes.includes(value)
            // 是否存在于另一个模式集合中（显示弱化提示，仍可点击移动过来）
            const inOther = typeMode === "include" ? excludeTypes.includes(value) : includeTypes.includes(value)
            // 计数为 0 且未被任何模式选中时才禁用；已选中的条件即使计数变 0 也必须可取消
            const disabled = counts[value] === 0 && !inCurrent && !inOther
            return (
              <button
                key={value}
                type="button"
                role="checkbox"
                aria-checked={inCurrent}
                disabled={disabled}
                onClick={() => applyType(value)}
                className={[
                  // 规范菜单行高：py-2（约 36px），图标与文字间距 gap-2.5
                  "flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left text-sm hover:bg-accent",
                  disabled ? "cursor-not-allowed text-muted-foreground/60 hover:bg-transparent" : "",
                ].join(" ")}
              >
                <Icon className="size-4 shrink-0" />
                <span className="flex-1">{label}</span>
                {/* 右侧信息组：数量与状态之间保持固定 gap-2，避免数量到勾选出现大片空白 */}
                <span className="flex shrink-0 items-center gap-2">
                  {/* 数量基于关键词/日期等非内容类型条件计算，不受包含/排除影响；w-5 右对齐防止位数变化时跳动 */}
                  <span className="w-5 text-right text-xs tabular-nums text-muted-foreground">{counts[value]}</span>
                  {/* 状态列：勾选 / 弱化标签 / 空占位（size-4 保证三态下数量列位置稳定） */}
                  {inCurrent ? (
                    <Check className="size-4" />
                  ) : inOther ? (
                    <span className="text-[11px] leading-4 text-muted-foreground/60">
                      {typeMode === "include" ? "已排除" : "已包含"}
                    </span>
                  ) : (
                    <span className="inline-block size-4" aria-hidden />
                  )}
                </span>
              </button>
            )
          })}
        </PopoverContent>
      </Popover>

      <InputGroup className="w-full sm:w-56">
        <InputGroupAddon><Search /></InputGroupAddon>
        <InputGroupInput value={query} onChange={(event) => onQueryChange(event.target.value)} placeholder="搜索作品" />
        {query ? <InputGroupAddon align="inline-end"><InputGroupButton aria-label="清空搜索" size="icon-xs" onClick={() => onQueryChange("")}><X /></InputGroupButton></InputGroupAddon> : null}
      </InputGroup>

      {/* 多选入口：网格 / 列表视图共用，激活时用 secondary 高亮 */}
      <Button
        type="button"
        variant={selectMode ? "secondary" : "outline"}
        aria-pressed={selectMode}
        disabled={resultCount === 0}
        onClick={onToggleSelectMode}
      >
        <ListChecks />
        多选
      </Button>

      <ButtonGroup>
        <Button type="button" variant={viewMode === "grid" ? "secondary" : "ghost"} size="icon" aria-label="网格视图" onClick={() => onViewModeChange("grid")}><Grid2X2 /></Button>
        <Button type="button" variant={viewMode === "list" ? "secondary" : "ghost"} size="icon" aria-label="列表视图" onClick={() => onViewModeChange("list")}><List /></Button>
      </ButtonGroup>
    </div>
  )
}
