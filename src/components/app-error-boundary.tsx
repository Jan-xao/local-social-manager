import { Component, type ErrorInfo, type ReactNode } from "react"
import { AlertTriangle, RefreshCw, RotateCcw } from "lucide-react"

import { Button } from "@/components/ui/button"

interface AppErrorBoundaryProps {
  children: ReactNode
  /** page：整页级兜底（支持刷新/重试）；inline：弹窗级局部兜底（支持重置/关闭而不崩溃主界面） */
  variant?: "page" | "inline"
  title?: string
  /** 键值变化时自动清除错误状态，便于切换作品或重新打开弹窗后恢复 */
  resetKey?: unknown
  onReset?: () => void
}

interface AppErrorBoundaryState {
  error: Error | null
}

/**
 * 全局与局部 React 错误边界：防止单个组件或重型弹窗渲染异常导致整个应用白屏。
 */
export class AppErrorBoundary extends Component<AppErrorBoundaryProps, AppErrorBoundaryState> {
  state: AppErrorBoundaryState = { error: null }

  static getDerivedStateFromError(error: Error): AppErrorBoundaryState {
    return { error }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("[error-boundary] 捕获到渲染异常：", error, info.componentStack)
  }

  componentDidUpdate(prevProps: AppErrorBoundaryProps) {
    if (this.state.error && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ error: null })
    }
  }

  handleRecover = () => {
    this.setState({ error: null })
    this.props.onReset?.()
  }

  render() {
    const { error } = this.state
    if (!error) return this.props.children

    const { variant = "page", title } = this.props
    if (variant === "inline") {
      return (
        <div
          role="alert"
          className="fixed right-4 bottom-4 z-50 flex max-w-sm items-start gap-3 rounded-xl border border-destructive/30 bg-background p-4 text-sm shadow-lg"
        >
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-destructive" />
          <div className="min-w-0 flex-1 space-y-2">
            <p className="font-medium text-foreground">{title || "组件加载出现异常"}</p>
            <p className="line-clamp-2 text-xs text-muted-foreground">
              {error.message || "发生未知渲染错误"}
            </p>
            <div className="flex justify-end gap-2">
              <Button type="button" size="xs" variant="outline" onClick={this.handleRecover}>
                <RotateCcw className="size-3" />
                关闭并恢复
              </Button>
            </div>
          </div>
        </div>
      )
    }

    return (
      <div role="alert" className="grid min-h-svh place-items-center bg-background p-6">
        <div className="w-full max-w-md space-y-4 rounded-2xl border bg-card p-6 text-center shadow-sm">
          <div className="mx-auto grid size-12 place-items-center rounded-full bg-destructive/10 text-destructive">
            <AlertTriangle className="size-6" />
          </div>
          <div className="space-y-1.5">
            <h1 className="text-base font-semibold text-foreground">{title || "界面遇到意外错误"}</h1>
            <p className="text-xs leading-relaxed text-muted-foreground">
              {error.message || "发生未知错误，可尝试恢复视图或重新加载应用。"}
            </p>
          </div>
          <div className="flex items-center justify-center gap-2">
            <Button type="button" variant="outline" onClick={this.handleRecover}>
              <RotateCcw className="size-4" />
              重试恢复
            </Button>
            <Button type="button" onClick={() => window.location.reload()}>
              <RefreshCw className="size-4" />
              重新加载
            </Button>
          </div>
        </div>
      </div>
    )
  }
}
