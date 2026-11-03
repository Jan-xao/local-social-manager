import { useState, type ReactElement } from "react"

import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/components/ui/dialog"
import { MediaLightbox } from "@/components/media-lightbox"
import { PhonePreview, type PhonePreviewMedia } from "@/components/phone-preview"

interface PhonePreviewDialogProps {
  /**
   * 触发元素（通常是一个图标 Button）。
   * 非受控模式（默认）下必填，且必须使用 DialogTrigger 关联而非外部受控 open：
   * 否则触发 click 在弹窗挂载后仍处于传播链中，会被 Base UI 判定为“弹窗外部点击”而立即关闭。
   * 受控模式（传入 open）时可省略，由调用方在菜单关闭后手动打开弹窗。
   */
  trigger?: ReactElement
  /** 受控模式下的弹窗开关；不传则使用 DialogTrigger 的非受控行为 */
  open?: boolean
  /** 媒体列表；空数组时手机内显示“暂无媒体”占位 */
  media: PhonePreviewMedia[]
  /** 作品标题；为空时手机内显示“未命名作品” */
  title?: string
  /** 正文文案；#话题# / #话题 片段自动高亮 */
  text?: string
  /**
   * 打开弹窗时定位到的初始媒体下标（每次重新打开都会回到该下标，默认 0）。
   * 例如编辑弹窗右栏停在第 3 张时从窄屏入口打开，可传入右栏当前下标保持连续
   */
  initialIndex?: number
  /** 弹窗开关变化回调：父级可据此暂停自身的方向键监听，避免与弹窗内键盘翻页重复触发 */
  onOpenChange?: (open: boolean) => void
}

/**
 * 独立的手机预览弹窗（供作品卡片、编辑弹窗窄屏入口等场景直接复用）。
 *
 * 视觉：弹窗内容区完全透明、无边框底色，模糊遮罩（backdrop-blur-md）之上只悬浮手机本体；
 * 交互：沿用 UI 组件 Dialog 默认行为（Esc / 点遮罩 / 右上角 X 关闭）；
 * 翻页：弹窗独占视口，开启 PhonePreview 的键盘 ←/→ 翻页（手机内部仍保留原有的悬停小箭头、
 *      拖拽滑动与圆点，不在手机外壳外放置任何额外按钮）；
 *      灯箱叠加打开时自动暂停键盘翻页，避免一次按键让灯箱与手机各翻一页；
 * 联动：组件内部自管当前媒体下标，手机轮播与灯箱大图共享同一份状态，
 *      点击手机内媒体会叠加打开 MediaLightbox。
 */
export function PhonePreviewDialog({ trigger, open, media, title = "", text = "", initialIndex = 0, onOpenChange }: PhonePreviewDialogProps) {
  // 当前媒体下标：手机轮播与灯箱共用
  const [index, setIndex] = useState(initialIndex)
  // 灯箱大图开关：在预览弹窗之上叠加打开
  const [lightboxOpen, setLightboxOpen] = useState(false)

  return (
    <>
      {/* 非受控时由 DialogTrigger 处理触发；受控时由 open 属性驱动（如从列表菜单项打开） */}
      <Dialog
        open={open}
        onOpenChange={(next) => {
          if (next) {
            // 每次打开回到初始下标（右栏/上次浏览的位置），关闭后再开不会残留旧页码
            setIndex(initialIndex)
          } else {
            // 关闭时同步收起灯箱，避免下次打开时灯箱仍处于展开层
            setLightboxOpen(false)
          }
          onOpenChange?.(next)
        }}
      >
        {/* 有 trigger 时走 DialogTrigger 非受控打开；受控模式（open）下无需 Trigger */}
        {trigger ? <DialogTrigger render={trigger} /> : null}
        {/* 内容区 bg-transparent + ring-0 + shadow-none：视觉上只剩手机本体；
            遮罩与背景模糊统一由 DialogContent 默认样式提供（嵌套弹窗也会强制渲染） */}
        <DialogContent
          showCloseButton
          className="h-[min(86dvh,860px)] w-[min(92vw,440px)] gap-0 overflow-hidden rounded-2xl bg-transparent p-0 ring-0 shadow-none data-open:zoom-in-95"
        >
          <DialogTitle className="sr-only">手机预览</DialogTitle>
          <DialogDescription className="sr-only">以手机界面预览作品的媒体与文案</DialogDescription>
          {/* keyboardPaging：弹窗独占视口时允许 ←/→ 翻页；
              灯箱叠加打开期间暂停，交由灯箱独占方向键 */}
          <PhonePreview
            media={media}
            title={title}
            text={text}
            index={index}
            onIndexChange={setIndex}
            onOpenMedia={() => setLightboxOpen(true)}
            keyboardPaging={!lightboxOpen}
          />
        </DialogContent>
      </Dialog>

      {/* 灯箱：与 PhonePreview 共享 media 与 index；PhonePreviewMedia 与 MediaLightboxItem 结构兼容 */}
      <MediaLightbox
        open={lightboxOpen}
        onOpenChange={setLightboxOpen}
        items={media}
        index={index}
        onIndexChange={setIndex}
      />
    </>
  )
}
