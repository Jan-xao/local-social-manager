import type { SelectableMediaType, SortMode, WorkCounts, WorkItem } from "@/types/media"

/** 复用中文自然排序比较器，避免排序时为每对元素重新构造 Intl.Collator */
const zhTitleCollator = new Intl.Collator("zh-CN", { numeric: true, sensitivity: "base" })

/** 判断作品是否包含指定内容类型（image / video） */
export function workContainsType(work: WorkItem, type: SelectableMediaType) {
  return type === "image" ? work.imageFiles.length > 0 : work.videoFiles.length > 0
}

/**
 * 为作品集合预构建小写检索索引：
 * 使用 `\0` 分隔标题、路径与正文，一次 `.includes(keyword)` 即可检索全部目标字段且不跨字段误匹配。
 */
export function buildWorkSearchIndex(works: WorkItem[]): Map<string, string> {
  const index = new Map<string, string>()
  for (const work of works) {
    index.set(work.id, `${work.title}\0${work.path}\0${work.primaryText}`.toLowerCase())
  }
  return index
}

/**
 * 基于预建索引与日期集合执行基准过滤（日期框选 + 关键词搜索）：
 * 日期查询复杂度为 O(1)，搜索免去每次按键对所有作品字段重复 toLowerCase()。
 */
export function filterBaseWorks(
  works: WorkItem[],
  searchIndex: Map<string, string>,
  selectedDateKeys: string[],
  query: string,
): WorkItem[] {
  const hasDates = selectedDateKeys.length > 0
  const dateSet = hasDates ? new Set(selectedDateKeys) : null
  const keyword = query.trim().toLowerCase()
  if (!dateSet && !keyword) return works

  return works.filter((work) => {
    if (dateSet && (!work.dateKey || !dateSet.has(work.dateKey))) return false
    if (keyword) {
      const indexed = searchIndex.get(work.id)
      const haystack = indexed ?? `${work.title}\0${work.path}\0${work.primaryText}`.toLowerCase()
      if (!haystack.includes(keyword)) return false
    }
    return true
  })
}

/** 单遍遍历同时统计图片与视频数量（供筛选面板 facet 计数使用） */
export function computeWorkCounts(baseWorks: WorkItem[]): WorkCounts {
  let image = 0
  let video = 0
  for (const work of baseWorks) {
    if (work.imageFiles.length > 0) image += 1
    if (work.videoFiles.length > 0) video += 1
  }
  return { all: baseWorks.length, image, video }
}

/**
 * 在基准集合之上应用内容类型（包含 / 排除）筛选并排序：
 * - date-desc：YYYY-MM-DD 直接做字典序对比（比 localeCompare 快一个数量级），再按 modified 倒序；
 * - title：复用中文自然排序 Collator；
 * - modified-desc：按最后修改时间倒序。
 */
export function filterAndSortWorks(
  baseWorks: WorkItem[],
  includeTypes: SelectableMediaType[],
  excludeTypes: SelectableMediaType[],
  sortMode: SortMode,
): WorkItem[] {
  const hasTypeFilters = includeTypes.length > 0 || excludeTypes.length > 0
  const next = hasTypeFilters
    ? baseWorks.filter((work) => {
        for (const type of includeTypes) {
          if (!workContainsType(work, type)) return false
        }
        for (const type of excludeTypes) {
          if (workContainsType(work, type)) return false
        }
        return true
      })
    : [...baseWorks]

  if (sortMode === "modified-desc") {
    next.sort((a, b) => b.modified - a.modified)
  } else if (sortMode === "title") {
    next.sort((a, b) => zhTitleCollator.compare(a.title, b.title))
  } else {
    next.sort((a, b) => {
      const ak = a.dateKey ?? ""
      const bk = b.dateKey ?? ""
      if (ak !== bk) return bk > ak ? 1 : -1
      return b.modified - a.modified
    })
  }

  return next
}
