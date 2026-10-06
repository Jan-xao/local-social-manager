import * as React from "react"
import { Dialog as DialogPrimitive } from "@base-ui/react/dialog"
import { cn } from "cn"

import { Button } from "@/components/ui/button"
import { XIcon } from "lucide-react"

function Dialog({ ...props }: DialogPrimitive.Root.Props) {
  return <DialogPrimitive.Root data-slot="dialog" {...props} />
}

function DialogTrigger({ ...props }: DialogPrimitive.Trigger.Props) {
  return <DialogPrimitive.Trigger data-slot="dialog-trigger" {...props} />
}

function DialogPortal({ ...props }: DialogPrimitive.Portal.Props) {
  return <DialogPrimitive.Portal data-slot="dialog-portal" {...props} />
}

function DialogClose({ ...props }: DialogPrimitive.Close.Props) {
  return <DialogPrimitive.Close data-slot="dialog-close" {...props} />
}

function DialogOverlay({
  className,
  // 默认强制渲染遮罩：Base UI 的嵌套弹窗默认不渲染遮罩层，
  // 导致弹窗叠弹窗时（如编辑器里的上传/删除确认）背后完全没有模糊背景。
  // 统一默认开启后，任意层级的弹窗都使用同一套毛玻璃遮罩；需要关闭时可显式传 false
  forceRender = true,
  ...props
}: DialogPrimitive.Backdrop.Props) {
  // 若调用方通过 className 显式指定了 backdrop-blur 强度，则不再附加默认强度，
  // 避免两个 backdrop-blur-* 类同时存在导致 Tailwind 生成顺序不可控地互相覆盖。
  // 用子串匹配而非词边界：变体前缀（如 supports-backdrop-filter:）会让类名前带冒号
  const hasCustomBlur = typeof className === "string" && className.indexOf("backdrop-blur") !== -1
  return (
    <DialogPrimitive.Backdrop
      data-slot="dialog-overlay"
      forceRender={forceRender}
      className={cn(
        // 所有弹窗遮罩统一使用同一套样式：半透明深色底层；禁用 app-region 防止被底层标题栏拖拽拦截点击
        "fixed inset-0 isolate z-50 bg-black/10 duration-100 [-webkit-app-region:no-drag]",
        // 浏览器支持 backdrop-filter 时统一加 12px 背景模糊，形成毛玻璃遮罩效果
        !hasCustomBlur && "supports-backdrop-filter:backdrop-blur-md",
        "data-open:animate-in data-open:fade-in-0 data-closed:animate-out data-closed:fade-out-0",
        className
      )}
      {...props}
    />
  )
}

function DialogContent({
  className,
  children,
  showCloseButton = true,
  overlayClassName,
  // 默认强制渲染遮罩：嵌套弹窗也要有统一的背景模糊层；个别场景（如灯箱）可显式传 false
  overlayForceRender = true,
  ...props
}: DialogPrimitive.Popup.Props & {
  showCloseButton?: boolean
  /** 透传给遮罩层（DialogOverlay）的类名，可用于自定义背景模糊强度等 */
  overlayClassName?: string
  /**
   * 是否强制渲染遮罩层。
   * Base UI Dialog 嵌套时默认不渲染子弹窗的 backdrop，这里默认开启，
   * 保证所有弹窗（含嵌套弹窗）背后都有模糊滤镜背景
   * @default true
   */
  overlayForceRender?: boolean
}) {
  return (
    <DialogPortal>
      <DialogOverlay className={overlayClassName} forceRender={overlayForceRender} />
      <DialogPrimitive.Popup
        data-slot="dialog-content"
        className={cn(
          "fixed top-1/2 left-1/2 z-50 grid w-full max-w-[calc(100%-2rem)] -translate-x-1/2 -translate-y-1/2 gap-4 rounded-xl bg-popover p-4 text-sm text-popover-foreground ring-1 ring-foreground/10 duration-100 outline-none [-webkit-app-region:no-drag] sm:max-w-sm data-open:animate-in data-open:fade-in-0 data-open:zoom-in-95 data-closed:animate-out data-closed:fade-out-0 data-closed:zoom-out-95",
          className
        )}
        {...props}
      >
        {children}
        {showCloseButton && (
          <DialogPrimitive.Close
            data-slot="dialog-close"
            render={
              <Button
                variant="ghost"
                className="absolute top-2 right-2 z-10 [-webkit-app-region:no-drag]"
                size="icon-sm"
              />
            }
          >
            <XIcon
            />
            <span className="sr-only">Close</span>
          </DialogPrimitive.Close>
        )}
      </DialogPrimitive.Popup>
    </DialogPortal>
  )
}

function DialogHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="dialog-header"
      className={cn("flex flex-col gap-2", className)}
      {...props}
    />
  )
}

function DialogFooter({
  className,
  showCloseButton = false,
  children,
  ...props
}: React.ComponentProps<"div"> & {
  showCloseButton?: boolean
}) {
  return (
    <div
      data-slot="dialog-footer"
      className={cn(
        "-mx-4 -mb-4 flex flex-col-reverse gap-2 rounded-b-xl border-t bg-muted/50 p-4 sm:flex-row sm:justify-end",
        className
      )}
      {...props}
    >
      {children}
      {showCloseButton && (
        <DialogPrimitive.Close render={<Button variant="outline" />}>
          Close
        </DialogPrimitive.Close>
      )}
    </div>
  )
}

function DialogTitle({ className, ...props }: DialogPrimitive.Title.Props) {
  return (
    <DialogPrimitive.Title
      data-slot="dialog-title"
      className={cn(
        "font-heading text-base leading-none font-medium",
        className
      )}
      {...props}
    />
  )
}

function DialogDescription({
  className,
  ...props
}: DialogPrimitive.Description.Props) {
  return (
    <DialogPrimitive.Description
      data-slot="dialog-description"
      className={cn(
        "text-sm text-muted-foreground *:[a]:underline *:[a]:underline-offset-3 *:[a]:hover:text-foreground",
        className
      )}
      {...props}
    />
  )
}

export {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogOverlay,
  DialogPortal,
  DialogTitle,
  DialogTrigger,
}
