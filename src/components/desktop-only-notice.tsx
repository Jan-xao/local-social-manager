/**
 * 纯桌面模式启动提示页：仅当用户在普通浏览器中误打开 Vite 页面（缺少 Electron preload 桥接）时展示。
 */
export function DesktopOnlyNotice() {
  return (
    <div className="flex min-h-svh items-center justify-center bg-background p-6 text-foreground">
      <div className="w-full max-w-md rounded-xl border bg-card p-6 text-card-foreground shadow-sm">
        <h1 className="text-lg font-semibold">请使用桌面版运行本地作品管理器</h1>
        <p className="mt-2 text-sm leading-6 text-muted-foreground">
          本应用依赖 Electron 主进程安全读写本地作品目录、生成缩略图与导出原生 PDF，无法在普通浏览器标签页中直接运行。
        </p>
        <div className="mt-4 rounded-lg bg-muted p-3 font-mono text-xs text-foreground">
          <div>开发模式：npm run electron:dev</div>
          <div className="mt-1">本地构建：npm run electron:start</div>
        </div>
      </div>
    </div>
  )
}
