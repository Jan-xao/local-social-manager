import { StrictMode } from "react"
import { createRoot } from "react-dom/client"

import App from "@/app"
import { AppErrorBoundary } from "@/components/app-error-boundary"
import { DesktopOnlyNotice } from "@/components/desktop-only-notice"
import { Toaster } from "@/components/ui/sonner"
import { applyInitialTheme, ThemeProvider } from "@/contexts/theme-context"
import "@/index.css"

// 在 React 挂载前同步应用持久化主题，避免首屏闪烁
applyInitialTheme()

// 捕获未被调用方处理的异步异常（忽略主动取消操作），防止静默崩溃
window.addEventListener("unhandledrejection", (event) => {
  if (event.reason instanceof DOMException && event.reason.name === "AbortError") return
  console.warn("[unhandledrejection]", event.reason)
})

function bootstrap() {
  const root = createRoot(document.getElementById("root")!)
  if (!window.desktop) {
    root.render(
      <StrictMode>
        <ThemeProvider>
          <DesktopOnlyNotice />
        </ThemeProvider>
      </StrictMode>,
    )
    return
  }

  root.render(
    <StrictMode>
      <ThemeProvider>
        <AppErrorBoundary variant="page">
          <App />
        </AppErrorBoundary>
        <Toaster position="bottom-right" richColors />
      </ThemeProvider>
    </StrictMode>,
  )
}

bootstrap()
