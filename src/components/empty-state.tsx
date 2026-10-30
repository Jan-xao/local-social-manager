import { CloudOff, FolderOpen, FolderTree, HardDrive, Zap } from "lucide-react"

import { Button } from "@/components/ui/button"

interface EmptyStateProps {
  hasDirectory: boolean
  onChooseDirectory: () => void
  filtered?: boolean
  /** 当前是否存在内容类型筛选（包含 / 不包含），用于展示一键清除入口 */
  hasTypeFilter?: boolean
  /** 清空全部内容类型筛选条件（包含 + 不包含） */
  onClearTypeFilters?: () => void
}

export function EmptyState({ hasDirectory, onChooseDirectory, filtered = false, hasTypeFilter = false, onClearTypeFilters }: EmptyStateProps) {
  // 已经选过作品库但筛选后为空 —— 保持简洁提示，不自动改动任何筛选条件
  if (hasDirectory) {
    return (
      <div className="grid min-h-[360px] place-items-center text-center">
        <div className="max-w-md">
          <FolderTree className="mx-auto mb-4 size-10 text-muted-foreground" />
          <h2 className="text-base font-semibold">{filtered ? "没有符合当前筛选条件的作品" : "没有识别到作品"}</h2>
          <p className="mt-2 text-sm leading-6 text-muted-foreground">
            {filtered
              ? "尝试调整搜索词或内容类型筛选。"
              : "请确认目录结构为：根目录 / works / 日期 / 作品标题 / TXT + 图片或视频（旧结构根目录 / 日期 也兼容）。"}
          </p>
          {/* 仅在存在内容类型条件时提供清除入口，点击后同时清空包含与不包含集合 */}
          {filtered && hasTypeFilter && onClearTypeFilters ? (
            <Button variant="outline" className="mt-4" onClick={onClearTypeFilters}>清除内容类型筛选</Button>
          ) : null}
        </div>
      </div>
    )
  }

  // 还没选过作品库 —— 展示产品价值主张 + 三个优势点
  return (
    <div className="grid min-h-[480px] place-items-center px-4">
      <div className="max-w-lg text-center">
        {/* 主图标 + 标题 */}
        <div className="mx-auto mb-5 grid size-16 place-items-center rounded-2xl bg-primary/10">
          <FolderOpen className="size-8 text-primary" />
        </div>
        <h2 className="text-xl font-bold sm:text-2xl">📚 本地作品库</h2>
        <p className="mt-2 text-sm leading-6 text-muted-foreground sm:text-base">
          读懂你磁盘上已有的"日期 / 作品 / TXT + 素材"文件夹结构，<br />
          也可自动整理为 works/ 与 data/ 的清晰结构，零配置、零上传。
        </p>

        {/* 三个核心优势点 */}
        <div className="mt-6 grid grid-cols-3 gap-2 text-left sm:gap-3">
          <div className="rounded-xl border bg-card p-3">
            <CloudOff className="mb-1.5 size-4 text-muted-foreground" />
            <p className="text-xs font-medium">不上云</p>
            <p className="mt-0.5 text-[11px] leading-4 text-muted-foreground">不读取、不传输你的文件内容</p>
          </div>
          <div className="rounded-xl border bg-card p-3">
            <Zap className="mb-1.5 size-4 text-muted-foreground" />
            <p className="text-xs font-medium">零配置</p>
            <p className="mt-0.5 text-[11px] leading-4 text-muted-foreground">直接选文件夹即可开始用</p>
          </div>
          <div className="rounded-xl border bg-card p-3">
            <HardDrive className="mb-1.5 size-4 text-muted-foreground" />
            <p className="text-xs font-medium">数据在你手里</p>
            <p className="mt-0.5 text-[11px] leading-4 text-muted-foreground">文件夹即数据库，换工具不丢</p>
          </div>
        </div>

        {/* CTA */}
        <Button className="mt-6" onClick={onChooseDirectory}><FolderOpen />选择你的作品文件夹</Button>
      </div>
    </div>
  )
}
