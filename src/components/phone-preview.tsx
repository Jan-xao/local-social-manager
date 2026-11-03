import { useCallback, useEffect, useRef, useState } from "react"
import { BatteryMedium, ChevronLeft, ChevronRight, Heart, MessageCircle, Send, Signal, Star, Wifi } from "lucide-react"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { cn } from "@/lib/utils"

/**
 * 手机预览媒体条目：直接携带可播放地址（Electron 下为 media:// 直链）。
 * 与灯箱一致，同一份数组可以同时喂给 MediaLightbox 和 PhonePreview。
 */
export interface PhonePreviewMedia {
  /** 唯一标识，用于 React key 与轮播定位 */
  key: string
  /** 文件名（无障碍标签使用） */
  name: string
  /** 媒体类型：图片或视频 */
  type: "image" | "video"
  /** 媒体地址（media:// 直链或外部链接） */
  url: string
}

interface PhonePreviewProps {
  /** 媒体列表；空数组时媒体区显示“暂无媒体”占位 */
  media?: PhonePreviewMedia[]
  /** 作品标题；为空时显示“未命名作品” */
  title?: string
  /** 正文文案；#话题# / #话题 片段自动染成小红书风格蓝 #22416f */
  text?: string
  /** 受控的当前媒体下标；不传则组件内部自管理（非受控模式） */
  index?: number
  /** 媒体下标变化回调（滑动翻页 / 左右箭头 / 圆点切换时触发） */
  onIndexChange?: (index: number) => void
  /** 点击手机内媒体时回调（例如打开灯箱大图预览） */
  onOpenMedia?: () => void
  /**
   * 手机轨道宽（当前宽度档位目标宽 + 舞台左右内边距）变化回调。
   * 供父级同步栅格列宽；注意它由“档位”决定、不随被高度夹小后的手机实测宽变化，
   * 与手机实际宽度解耦可以避免 ResizeObserver 的测量反馈循环
   */
  onColumnChange?: (column: number) => void
  /**
   * 是否开启键盘 ← / → 全局翻页。
   * 仅建议在手机预览独占视口的弹窗场景开启（内嵌在编辑弹窗右栏时开启会与表单抢操作，有歧义）；
   * 弹窗之上再叠灯箱时调用方需临时关闭，避免灯箱与手机各翻一页（一次按键翻两层）
   */
  keyboardPaging?: boolean
  /** 附加到舞台根节点的类名（如需要覆盖内边距/背景时使用） */
  className?: string
}

// 手机预览宽度三档（按可视区域宽度）：≥1680 → 390；≥1440 → 350；其余（≥1280 的 xl 区间）→ 300
const PHONE_WIDTH_TIER_1680 = 390
const PHONE_WIDTH_TIER_1440 = 350
const PHONE_WIDTH_DEFAULT = 300
// 舞台默认的 p-6 内边距（上下、左右各 24px），测量可用空间时扣除
const PHONE_STAGE_PADDING = 48
// 手机外框严格比例：宽:高 = 9:18（即高 = 宽 × 2）
const PHONE_RATIO_W = 9
const PHONE_RATIO_H = 18

// 话题匹配规则：兼容 “#话题#”（带闭合井号）与 “#话题”（直到空格/换行/结束）两种写法
const POST_TOPIC_PATTERN = /#([^\s#]+)#?/g

/**
 * 按“可用空间 + 当前宽度档位”计算手机外框的像素尺寸。
 * 高度取“档位对应高度”与“可用高度”的较小值，宽度始终由高度同比反推（宽 = 高 × 9/18），
 * 再对极端窄栏做一次宽度夹取，数学上保证结果永远严格 9:18，且不会被容器裁切。
 */
function computePhoneSize(availWidth: number, availHeight: number, tierWidth: number) {
  // 防御非法的负值尺寸
  const safeWidth = Math.max(0, availWidth)
  const safeHeight = Math.max(0, availHeight)
  // 第一步：以高度为第一约束
  let height = Math.min((tierWidth * PHONE_RATIO_H) / PHONE_RATIO_W, safeHeight)
  let width = (height * PHONE_RATIO_W) / PHONE_RATIO_H
  // 第二步：宽度超限时以宽度为准同比反推（正常宽屏不会进入此分支，仅作防御）
  if (width > safeWidth) {
    width = safeWidth
    height = (width * PHONE_RATIO_H) / PHONE_RATIO_W
  }
  // 保留两位小数，避免亚像素抖动
  return { width: Math.round(width * 100) / 100, height: Math.round(height * 100) / 100 }
}

/** 读取当前可视宽度对应的档位基准宽：≥1680 → 390；≥1440 → 350；其余 → 300 */
function currentPhoneTierWidth() {
  if (window.matchMedia("(min-width: 1680px)").matches) return PHONE_WIDTH_TIER_1680
  if (window.matchMedia("(min-width: 1440px)").matches) return PHONE_WIDTH_TIER_1440
  return PHONE_WIDTH_DEFAULT
}

/** 环形轮播的位移计算：把下标差折算到最短环形距离（-length/2 ~ length/2） */
function circularPreviewOffset(index: number, current: number, length: number) {
  if (length < 2) return 0
  let offset = index - current
  if (offset > length / 2) offset -= length
  else if (offset < -length / 2) offset += length
  return offset
}

/** 手机内媒体视图：直接用 media:// 直链铺满；地址缺失时显示脉冲占位 */
function PhoneMediaView({ media }: { media: PhonePreviewMedia }) {
  if (!media.url) return <div className="h-full w-full animate-pulse bg-muted" />
  // 预览态统一 object-cover 铺满、静音且不带控制条（拟真手机界面）
  const previewClassName = "h-full w-full object-cover"
  if (media.type === "video") return <video src={media.url} muted className={previewClassName} />
  return <img src={media.url} alt={media.name} className={previewClassName} />
}

/**
 * 手机预览正文渲染：把文案中的话题片段解析出来并染成小红书风格蓝 #22416f，
 * 其余普通文字保持原色；whitespace-pre-wrap 仍由外层 <p> 保证换行与空格
 */
function PhonePostText({ text }: { text: string }) {
  // 把整段文案切成“普通文本 / 话题”交替的片段
  const segments: Array<{ value: string; topic: boolean }> = []
  let lastIndex = 0
  // 全局正则在复用同一实例时需要重置 lastIndex，避免多次调用串状态
  POST_TOPIC_PATTERN.lastIndex = 0
  let match: RegExpExecArray | null = null
  while ((match = POST_TOPIC_PATTERN.exec(text)) !== null) {
    // 话题之前若有普通文本，先收入一个普通片段
    if (match.index > lastIndex) segments.push({ value: text.slice(lastIndex, match.index), topic: false })
    segments.push({ value: match[0], topic: true })
    lastIndex = match.index + match[0].length
  }
  // 收尾：最后一个话题之后的普通文本
  if (lastIndex < text.length) segments.push({ value: text.slice(lastIndex), topic: false })

  return (
    <>
      {segments.map((segment, index) =>
        segment.topic ? (
          <span key={index} className="text-[#22416f]">{segment.value}</span>
        ) : (
          segment.value
        ),
      )}
    </>
  )
}

/**
 * 可复用的手机拟真预览组件（小红书笔记风格）。
 *
 * 职责：
 * - 舞台测量：内部用回调 ref 挂载即测量 + ResizeObserver 持续观察，
 *   按“可用空间 + 宽度档位”计算严格 9:18 的像素尺寸并内联，规避 CSS calc/dvh 兼容问题
 * - 交互：媒体环形轮播（拖拽滑动 / 左右箭头 / 圆点 / 键盘 Enter、空格打开大图回调）
 * - 展示：状态栏、导航栏（首图作头像）、标题与话题高亮正文、底部互动栏、Home 指示条
 *
 * 用法：放进任意有确定高度的容器即可，例如
 *   <PhonePreview media={items} title={t} text={body} index={i} onIndexChange={setI} onOpenMedia={openLightbox} />
 */
export function PhonePreview({ media = [], title = "", text = "", index, onIndexChange, onOpenMedia, onColumnChange, keyboardPaging = false, className }: PhonePreviewProps) {
  // 非受控模式下的内部下标；受控模式（传入 index）时显示以 index 为准
  const [innerIndex, setInnerIndex] = useState(0)
  const [swipeOffset, setSwipeOffset] = useState(0)
  const [swiping, setSwiping] = useState(false)
  // 拖拽起点与“是否真的移动过”标记：区分点击与拖拽，避免拖拽结束误触发打开大图
  const swipeStartXRef = useRef(0)
  const swipeMovedRef = useRef(false)
  // 上一帧下标：用于判断轮播切换方向是否跨页，决定要不要加过渡动画
  const previousIndexRef = useRef(0)

  // 手机外框舞台引用；用“回调 ref”而非 effect 读取它——
  // Portal/Presence 场景下 [open] effect 里 ref 可能还是 null，回调 ref 在节点进 DOM 时必定触发
  const stageRef = useRef<HTMLElement | null>(null)
  // 舞台尺寸观察器，随舞台挂载/卸载成对创建与销毁
  const observerRef = useRef<ResizeObserver | null>(null)
  // 延迟补测用的两帧 RAF 句柄，卸载时取消
  const rafRef = useRef<number[]>([])
  // 手机外框最终像素尺寸 + 轨道宽；严格由 JS 计算并内联（轨道宽只由档位决定，见 onColumnChange 注释）
  const [layout, setLayout] = useState({ width: 0, height: 0, column: 0 })
  // onColumnChange 的最新引用：避免回调身份变化导致观察器反复重建
  const onColumnChangeRef = useRef(onColumnChange)
  // 记录上次上抛的轨道宽，仅在真正变化时通知父级
  const lastColumnRef = useRef(0)

  useEffect(() => {
    onColumnChangeRef.current = onColumnChange
  }, [onColumnChange])

  // 实际生效的当前下标：受控优先，非受控用内部 state
  const currentIndex = index ?? innerIndex
  const mediaCount = media.length

  /** 统一的下标更新入口：始终写内部 state（受控时被 index 覆盖），并上抛回调 */
  const updateIndex = useCallback(
    (next: number) => {
      setInnerIndex(next)
      onIndexChange?.(next)
    },
    [onIndexChange],
  )

  // 上一帧下标随当前下标同步，供轮播动画方向判断使用
  useEffect(() => {
    previousIndexRef.current = currentIndex
  }, [currentIndex])

  /** 环形翻页：+1 / -1 并对长度取模 */
  const selectAdjacent = useCallback(
    (direction: -1 | 1) => {
      if (mediaCount < 2) return
      updateIndex((currentIndex + direction + mediaCount) % mediaCount)
    },
    [currentIndex, mediaCount, updateIndex],
  )

  // 键盘 ← / → 全局翻页（仅 keyboardPaging 开启时）：
  // 焦点落在输入类元素上时不抢键；由调用方保证“弹窗上叠灯箱”时关闭本开关，防止双重翻页。
  // 必须用捕获阶段：Base UI 的 DialogPopup 会在 React onKeyDown 中对方向键（COMPOSITE_KEYS）
  // stopPropagation，冒泡监听永远收不到
  useEffect(() => {
    if (!keyboardPaging || mediaCount < 2) return
    function handleKeyDown(event: KeyboardEvent) {
      const target = event.target
      if (target instanceof HTMLElement && (target.matches("input, textarea, select") || target.isContentEditable)) return
      if (event.key === "ArrowLeft") {
        event.preventDefault()
        selectAdjacent(-1)
      } else if (event.key === "ArrowRight") {
        event.preventDefault()
        selectAdjacent(1)
      }
    }
    window.addEventListener("keydown", handleKeyDown, true)
    return () => window.removeEventListener("keydown", handleKeyDown, true)
  }, [keyboardPaging, mediaCount, selectAdjacent])

  // 测量舞台内容盒可用空间，计算严格 9:18 像素尺寸并写入 state；轨道宽上抛给父级
  const recomputePhoneSize = useCallback(() => {
    const stage = stageRef.current
    if (!stage) return
    const tierWidth = currentPhoneTierWidth()
    const next = computePhoneSize(
      stage.clientWidth - PHONE_STAGE_PADDING,
      stage.clientHeight - PHONE_STAGE_PADDING,
      tierWidth,
    )
    const nextColumn = tierWidth + PHONE_STAGE_PADDING
    // 亚像素级变化不更新 state，避免 ResizeObserver 反馈循环
    setLayout((prev) =>
      Math.abs(prev.width - next.width) < 0.5 &&
      Math.abs(prev.height - next.height) < 0.5 &&
      prev.column === nextColumn
        ? prev
        : { width: next.width, height: next.height, column: nextColumn },
    )
    // 轨道宽仅在档位变化时上抛一次，避免每帧重复触发父级 setState
    if (lastColumnRef.current !== nextColumn) {
      lastColumnRef.current = nextColumn
      onColumnChangeRef.current?.(nextColumn)
    }
  }, [])

  // 舞台的回调 ref：节点挂载时立即测量 + 开始观察尺寸；节点卸载时清理。
  // 回调函数引用保持稳定（useCallback 无外部依赖），不会每次渲染重复挂载
  const attachStage = useCallback(
    (node: HTMLElement | null) => {
      // 先清理上一轮观察器与未执行的补测（含节点卸载分支）
      observerRef.current?.disconnect()
      observerRef.current = null
      rafRef.current.forEach((id) => cancelAnimationFrame(id))
      rafRef.current = []
      stageRef.current = node
      if (!node) return
      // 立即同步测量一次（此时布局已就绪）
      recomputePhoneSize()
      // 舞台自身或容器高度变化时实时重算
      const observer = new ResizeObserver(recomputePhoneSize)
      observer.observe(node)
      observerRef.current = observer
      // 再补测两帧：覆盖入场动画、字体/图片晚加载导致的尺寸后到
      const raf1 = requestAnimationFrame(() => {
        const raf2 = requestAnimationFrame(recomputePhoneSize)
        rafRef.current.push(raf2)
      })
      rafRef.current.push(raf1)
    },
    [recomputePhoneSize],
  )

  // 视口尺寸 / 宽度档位变化（1440、1680 档位）时重算；舞台未挂载时静默跳过
  useEffect(() => {
    const tierQueries = [
      window.matchMedia("(min-width: 1440px)"),
      window.matchMedia("(min-width: 1680px)"),
    ]
    tierQueries.forEach((mql) => mql.addEventListener("change", recomputePhoneSize))
    window.addEventListener("resize", recomputePhoneSize)
    return () => {
      tierQueries.forEach((mql) => mql.removeEventListener("change", recomputePhoneSize))
      window.removeEventListener("resize", recomputePhoneSize)
    }
  }, [recomputePhoneSize])

  function startSwipe(event: React.PointerEvent<HTMLDivElement>) {
    // 只响应鼠标左键；无媒体时不进入拖拽态
    if (event.button !== 0) return
    swipeStartXRef.current = event.clientX
    swipeMovedRef.current = false
    setSwipeOffset(0)
    setSwiping(true)
    // 捕获指针：移出媒体区域也能持续跟踪拖拽
    event.currentTarget.setPointerCapture(event.pointerId)
  }

  function moveSwipe(event: React.PointerEvent<HTMLDivElement>) {
    if (!swiping) return
    const offset = event.clientX - swipeStartXRef.current
    // 超过 6px 视为真实拖拽（而非点击时的手抖）
    if (Math.abs(offset) > 6) swipeMovedRef.current = true
    setSwipeOffset(offset)
  }

  function finishSwipe(event: React.PointerEvent<HTMLDivElement>) {
    if (!swiping) return
    // 翻页阈值：72px 与区域宽 18% 取较小者
    const threshold = Math.min(72, event.currentTarget.clientWidth * 0.18)
    if (swipeOffset <= -threshold) selectAdjacent(1)
    else if (swipeOffset >= threshold) selectAdjacent(-1)
    setSwiping(false)
    setSwipeOffset(0)
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
  }

  const activeMedia = media[currentIndex] ?? null

  return (
    // 舞台根节点：p-6 内边距 + place-items-center 居中，与原弹窗 aside 布局保持一致；
    // h-full 让组件在 grid/固定高容器中自动撑满，容器无固定高度时由内部 aspect 兜底
    <div
      ref={attachStage}
      className={cn("relative grid h-full min-h-0 w-full min-w-0 place-items-center overflow-hidden p-6", className)}
    >
      {/* 尺寸外壳：宽高以 JS 实测像素内联为准（严格 9:18，三档宽 300/350/390，矮视口同比缩小）；
          JS 完成前用 aspect-[9/18] + w-full + max-h-full 兜底；
          overflow-hidden + 内部 Card 绝对定位，保证图文内容在任何时序下都不可能把外壳撑破 */}
      <div
        style={layout.width > 0 ? { width: layout.width, height: layout.height } : undefined}
        className="relative aspect-[9/18] max-h-full w-full min-h-0 min-w-0 overflow-hidden"
      >
        {/* 手机中框：固定 5px、#595959 中性深灰；绝对填满尺寸外壳，内部 flex 列布局让滚动区吸收剩余高度。
            显式 shadow-none：外层尺寸外壳带 overflow-hidden 且与中框同尺寸，任何外扩投影都会被外壳按“方形”
            边界裁切——直边处被裁没，圆角（48px）缺口处却仍在外壳方形范围内，虚化阴影会淤积成灰色色块；
            shadow-2xl 向下偏移，因此底部两角最明显（实测去除后色块消失）。内容裁切由中框自身 overflow-hidden
            承担，5px 深色边框已足够勾勒轮廓，无需投影 */}
        <Card className="absolute inset-0 flex flex-col gap-0 overflow-hidden rounded-[3rem] border-[5px] border-[#595959] bg-background p-0 shadow-none">
          {/* 状态栏：左右为时间与信号图标，中间用黑色胶囊模拟“灵动岛”，增强手机拟真感 */}
          <div className="relative flex h-10 shrink-0 items-end justify-between px-8 pb-1 text-xs font-semibold">
            <span>9:41</span>
            <span className="absolute top-2 left-1/2 h-5 w-24 -translate-x-1/2 rounded-full bg-foreground" aria-hidden="true" />
            <span className="flex items-center gap-1.5" aria-hidden="true">
              <Signal className="size-3.5" />
              <Wifi className="size-3.5" />
              <BatteryMedium className="size-4" />
            </span>
          </div>

          <div className="flex h-14 shrink-0 items-center gap-3 border-b px-4">
            <ChevronLeft className="size-5" aria-hidden="true" />
            <div className="size-8 shrink-0 overflow-hidden rounded-full bg-muted">
              {/* 导航栏头像固定取第一个媒体 */}
              {media[0] ? <PhoneMediaView media={media[0]} /> : null}
            </div>
            {/* 账号名固定使用小红书风格深灰 #333（手机预览为浅色模拟界面） */}
            <span className="min-w-0 flex-1 truncate text-sm font-medium text-[#333]">我的创作</span>
            {/* “关注”仅为手机预览里的静态装饰，不提供真实交互：
                用 span 还原红色描边胶囊外观，同时去除 hover 变色、按压缩放、focus 光环与手型光标 */}
            <span
              aria-hidden="true"
              className="inline-flex h-7 shrink-0 cursor-default select-none items-center rounded-full border border-destructive px-2.5 text-[0.8rem] font-medium text-destructive"
            >
              关注
            </span>
            <Send className="size-5" aria-hidden="true" />
          </div>

          {/* 手机内滚动区：隐藏滚动条但保留滚动（scrollbar-none 为显式 opt-in 工具类），仅作用于手机预览 */}
          <div className="scrollbar-none min-h-0 flex-1 overflow-y-auto">
            <div
              className={cn(
                "group/media relative aspect-[3/4] w-full touch-pan-y select-none overflow-hidden bg-muted",
                swiping ? "cursor-grabbing" : "cursor-grab",
              )}
              role="button"
              tabIndex={0}
              aria-label={activeMedia ? `打开 ${activeMedia.name} 的媒体预览` : "暂无媒体"}
              onClick={() => {
                // 拖拽结束的那次 click 不算点击，直接吞掉
                if (swipeMovedRef.current) {
                  swipeMovedRef.current = false
                  return
                }
                if (activeMedia) onOpenMedia?.()
              }}
              onPointerDown={startSwipe}
              onPointerMove={moveSwipe}
              onPointerUp={finishSwipe}
              onPointerCancel={finishSwipe}
              onKeyDown={(event) => {
                if (activeMedia && (event.key === "Enter" || event.key === " ")) {
                  event.preventDefault()
                  onOpenMedia?.()
                }
              }}
            >
              {mediaCount ? media.map((entry, index) => (
                <div
                  key={entry.key}
                  aria-hidden={currentIndex !== index}
                  className={cn(
                    "pointer-events-none absolute inset-0 will-change-transform",
                    // 仅单页滑动（位移差 ≤ 1）时加过渡动画；跨页环形跳转直接瞬移
                    !swiping && Math.abs(
                      circularPreviewOffset(index, currentIndex, mediaCount) -
                      circularPreviewOffset(index, previousIndexRef.current, mediaCount),
                    ) <= 1 && "transition-transform duration-300 ease-out",
                  )}
                  style={{ transform: `translate3d(calc(${circularPreviewOffset(index, currentIndex, mediaCount) * 100}% + ${swipeOffset}px), 0, 0)` }}
                >
                  <PhoneMediaView media={entry} />
                </div>
              )) : <div className="grid h-full place-items-center text-sm text-muted-foreground">暂无媒体</div>}
              {mediaCount > 1 ? (
                <>
                  <Button
                    type="button"
                    size="icon"
                    variant="secondary"
                    aria-label="上一项媒体"
                    className="absolute top-1/2 left-2 -translate-y-1/2 rounded-full opacity-0 shadow-md transition-opacity group-hover/media:opacity-100 focus-visible:opacity-100 active:not-aria-[haspopup]:-translate-y-1/2"
                    onPointerDown={(event) => event.stopPropagation()}
                    onClick={(event) => {
                      event.stopPropagation()
                      selectAdjacent(-1)
                    }}
                  >
                    <ChevronLeft />
                  </Button>
                  <Button
                    type="button"
                    size="icon"
                    variant="secondary"
                    aria-label="下一项媒体"
                    className="absolute top-1/2 right-2 -translate-y-1/2 rounded-full opacity-0 shadow-md transition-opacity group-hover/media:opacity-100 focus-visible:opacity-100 active:not-aria-[haspopup]:-translate-y-1/2"
                    onPointerDown={(event) => event.stopPropagation()}
                    onClick={(event) => {
                      event.stopPropagation()
                      selectAdjacent(1)
                    }}
                  >
                    <ChevronRight />
                  </Button>
                  <Badge variant="secondary" className="absolute top-3 right-3">{currentIndex + 1}/{mediaCount}</Badge>
                </>
              ) : null}
            </div>

            {mediaCount > 1 ? (
              <div className="flex min-h-7 flex-wrap items-center justify-center gap-1 px-5 py-2" role="tablist" aria-label="选择预览媒体">
                {media.map((entry, index) => (
                  <button
                    key={entry.key}
                    type="button"
                    role="tab"
                    aria-label={`查看第 ${index + 1} 个媒体`}
                    aria-selected={currentIndex === index}
                    className={cn(
                      "rounded-full transition-[width,background-color] duration-200",
                      currentIndex === index ? "h-1.5 w-3 bg-destructive" : "size-1.5 bg-muted-foreground/30 hover:bg-muted-foreground/60",
                    )}
                    onClick={() => updateIndex(index)}
                  />
                ))}
              </div>
            ) : null}

            <div className="px-4 pb-8">
              <h3 className="text-base font-semibold leading-6">{title || "未命名作品"}</h3>
              {/* 正文：基础色固定 #333，话题片段（#话题# / #话题）仍以 #22416f 高亮；空文案占位保持弱化灰色 */}
              <p className="mt-2 whitespace-pre-wrap text-sm leading-6 text-[#333]">
                {text ? <PhonePostText text={text} /> : <span className="text-muted-foreground">暂无文案</span>}
              </p>
            </div>
          </div>

          <div className="flex h-14 shrink-0 items-center gap-1 border-t bg-background px-3">
            <div className="min-w-0 flex-1 rounded-full bg-muted px-4 py-2 text-xs text-muted-foreground">说点什么...</div>
            <Button type="button" size="icon" variant="ghost" aria-label="点赞"><Heart /></Button>
            <Button type="button" size="icon" variant="ghost" aria-label="收藏"><Star /></Button>
            <Button type="button" size="icon" variant="ghost" aria-label="评论"><MessageCircle /></Button>
          </div>
          <div className="flex h-7 shrink-0 items-start justify-center bg-background pt-2" aria-hidden="true">
            <div className="h-1 w-28 rounded-full bg-foreground" />
          </div>
        </Card>
      </div>
    </div>
  )
}
