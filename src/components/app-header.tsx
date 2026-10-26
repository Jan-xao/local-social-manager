import { Check, ChevronDown, FolderOpen, FolderTree, Loader2, Monitor, Moon, Plus, RefreshCw, Sun, Trash2 } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Separator } from "@/components/ui/separator"
import { useTheme } from "@/contexts/theme-context"
import { useWorkspaceLibrary, useWorkspaceRecent, useWorkspaceTasks } from "@/contexts/workspace-context"
import { abbreviatePath, pickFolderAvatarColor } from "@/lib/library-display"
import { cn } from "@/lib/utils"

const THEME_META = {
  light: { label: "浅色主题（点击切换）", icon: Sun },
  dark: { label: "深色主题（点击切换）", icon: Moon },
  system: { label: "跟随系统主题（点击切换）", icon: Monitor },
} as const

/**
 * 顶部导航栏：标题、新增作品、作品库切换（含最近记录）、目录整理、重新扫描与主题切换入口。
 */
export function AppHeader() {
  const library = useWorkspaceLibrary()
  const recent = useWorkspaceRecent()
  const tasks = useWorkspaceTasks()
  const { theme, cycleTheme } = useTheme()
  const ThemeIcon = THEME_META[theme].icon
  const themeLabel = THEME_META[theme].label

  const isMacDesktop =
    typeof window !== "undefined" &&
    Boolean(window.desktop) &&
    /Mac|Darwin/i.test(navigator.platform || navigator.userAgent)

  return (
    <header
      className={cn(
        "flex items-center gap-3 border-b bg-background px-4 select-none sm:px-5",
        // macOS hidden 标题栏：左侧预留红绿灯安全区，空白区域支持拖拽窗口
        isMacDesktop && "pl-[76px] sm:pl-[76px] [-webkit-app-region:drag]",
      )}
    >
      <div className="min-w-0">
        <h1 className="truncate text-sm font-bold sm:text-base">本地作品管理器</h1>
        <p className="hidden text-[11px] text-muted-foreground sm:block">日期 → 作品标题 → TXT 文案 + 图片/视频</p>
      </div>
      <div className={cn("ml-auto flex items-center gap-2", isMacDesktop && "[-webkit-app-region:no-drag]")}>
        <Button variant="outline" onClick={tasks.openNewWork} disabled={!library.rootPath || library.isScanning}>
          <Plus />
          新增作品
        </Button>
        <Popover open={recent.libraryPopoverOpen} onOpenChange={recent.setLibraryPopoverOpen}>
          <PopoverTrigger
            render={
              <Button variant="outline" className="min-w-[140px] justify-between sm:min-w-[200px]" disabled={library.isScanning} />
            }
          >
            <span className="flex min-w-0 items-center gap-2">
              <FolderOpen className="size-4 shrink-0" />
              <span className="truncate">{library.rootName || "选择作品库"}</span>
            </span>
            <ChevronDown className="size-4 shrink-0 opacity-50" />
          </PopoverTrigger>
          <PopoverContent align="end" className="w-[320px] overflow-hidden p-0" sideOffset={4}>
            <div className="flex flex-col">
              {/* 打开文件夹选项：点击触发系统目录选择器 */}
              <button
                type="button"
                onClick={() => {
                  void recent.chooseDirectory()
                  recent.setLibraryPopoverOpen(false)
                }}
                className="flex items-center gap-3 px-3 py-2.5 text-left text-sm hover:bg-accent hover:text-accent-foreground"
              >
                <FolderOpen className="size-4" />
                <span>从文件夹中导入作品库</span>
              </button>

              {/* 最近使用列表（有内容时才显示分割线和"最近"标签） */}
              {recent.recentDirectories.length > 0 ? (
                <>
                  <Separator />
                  <div className="px-3 py-1.5 text-xs text-muted-foreground">最近</div>
                  <div className="max-h-[280px] overflow-auto">
                    {recent.recentDirectories.map((entry) => {
                      // Electron 下记录本身即带真实绝对路径，直接缩写为 ~ 前缀展示
                      const absPath = entry.path ?? ""
                      const displayPath = absPath ? abbreviatePath(absPath) : ""
                      const isActive = entry.id === recent.currentRecentId
                      // 按文件夹名稳定选取一个柔和的浅色系（同文件夹每次都一样）
                      const avatarColor = pickFolderAvatarColor(entry.name)
                      return (
                        <button
                          key={entry.id}
                          type="button"
                          onClick={() => {
                            if (isActive) return // 已是当前库时不做任何操作
                            void recent.openRecentDirectory(entry.id)
                          }}
                          // active 项保持 hover 高亮但不出现指针，视觉提示"我已选中"
                          className={[
                            "group flex w-full items-center gap-3 px-3 py-2 text-left text-sm hover:bg-accent hover:text-accent-foreground",
                            isActive ? "cursor-default" : "",
                          ].join(" ")}
                        >
                          {/* 左侧：文件夹首字母占位块（每个文件夹按名称稳定分配不同浅色系） */}
                          <span
                            aria-hidden
                            className={`flex size-7 shrink-0 items-center justify-center rounded-md text-xs font-semibold uppercase ${avatarColor.bg} ${avatarColor.fg}`}
                          >
                            {entry.name.slice(0, 2)}
                          </span>
                          {/* 中间：文件夹名 + 路径（灰色小字） */}
                          <span className="flex min-w-0 flex-1 flex-col">
                            <span className="truncate font-medium leading-5">{entry.name}</span>
                            {displayPath ? (
                              <span className="truncate text-[11px] leading-4 text-muted-foreground">{displayPath}</span>
                            ) : null}
                          </span>
                          {/* 右侧：
                              - 当前选中的文件夹始终显示绿色 ✓
                              - 非当前项：hover 时显示 X 删除按钮（stopPropagation 防止触发 item 切换） */}
                          {isActive ? (
                            <Check className="size-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                          ) : (
                            <span
                              onClick={(event) => {
                                event.stopPropagation()
                                recent.setRecordToRemove(entry)
                              }}
                              role="button"
                              tabIndex={0}
                              aria-label={`移除最近记录：${entry.name}`}
                              className="inline-flex size-6 shrink-0 items-center justify-center rounded p-1 text-rose-400 opacity-0 transition-colors hover:bg-rose-100 hover:text-rose-500 focus:opacity-100 group-hover:opacity-100 dark:hover:bg-rose-500/20"
                            >
                              <Trash2 className="size-3.5" />
                            </span>
                          )}
                        </button>
                      )
                    })}
                  </div>
                </>
              ) : null}
            </div>
          </PopoverContent>
        </Popover>
        {/* 旧库才展示「整理目录」：把根目录下的日期文件夹移入 works/ */}
        {tasks.legacyStructure ? (
          <Button variant="outline" onClick={() => tasks.setMigrateOpen(true)} disabled={library.isScanning || tasks.migrating}>
            {tasks.migrating ? <Loader2 className="animate-spin" /> : <FolderTree />}
            <span className="hidden sm:inline">整理目录</span>
          </Button>
        ) : null}
        <Button variant="outline" onClick={() => void tasks.rescanLibrary()} disabled={!library.rootPath || library.isScanning}>
          <RefreshCw className={library.isScanning ? "animate-spin" : ""} />
          <span className="hidden sm:inline">重新扫描</span>
        </Button>
        <Button
          variant="outline"
          size="icon"
          onClick={cycleTheme}
          title={themeLabel}
          aria-label={themeLabel}
        >
          <ThemeIcon />
        </Button>
      </div>
    </header>
  )
}
