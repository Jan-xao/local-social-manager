import { fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it, vi } from "vitest"

import { AppErrorBoundary } from "@/components/app-error-boundary"
import { BatchActionBar } from "@/components/batch-action-bar"
import { EmptyState } from "@/components/empty-state"
import { WorkspaceContext, useWorkspace, type WorkspaceContextValue } from "@/contexts/workspace-context"
import type { WorkItem } from "@/types/media"

function makeWork(id: string): WorkItem {
  return {
    id,
    title: id,
    path: id,
    absolutePath: `/tmp/${id}`,
    dateLabel: "2026-09-09",
    dateKey: "2026-09-09",
    directoryName: id,
    files: [],
    imageFiles: [],
    videoFiles: [],
    textFiles: [],
    primaryText: "",
    size: 0,
    modified: 0,
  }
}

function ThrowingChild({ shouldThrow }: { shouldThrow: boolean }) {
  if (shouldThrow) throw new Error("画布渲染崩溃")
  return <div>正常内容</div>
}

describe("AppErrorBoundary", () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  it("捕获 page 与 inline 变体异常，支持点击恢复以及 resetKey 变更自动恢复", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined)
    const onReset = vi.fn()

    const { rerender } = render(
      <AppErrorBoundary variant="page" title="页面错误" resetKey="k1" onReset={onReset}>
        <ThrowingChild shouldThrow={true} />
      </AppErrorBoundary>,
    )

    expect(screen.getByRole("alert")).toHaveTextContent("页面错误")
    expect(screen.getByRole("alert")).toHaveTextContent("画布渲染崩溃")

    // resetKey 变化后自动重置错误状态
    rerender(
      <AppErrorBoundary variant="page" title="页面错误" resetKey="k2" onReset={onReset}>
        <ThrowingChild shouldThrow={false} />
      </AppErrorBoundary>,
    )
    expect(screen.getByText("正常内容")).toBeInTheDocument()

    // inline 弹窗错误兜底与手动点击恢复
    render(
      <AppErrorBoundary variant="inline" title="弹窗异常" onReset={onReset}>
        <ThrowingChild shouldThrow={true} />
      </AppErrorBoundary>,
    )
    expect(screen.getByText("弹窗异常")).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "关闭并恢复" }))
    expect(onReset).toHaveBeenCalledTimes(1)
  })
})

describe("BatchActionBar", () => {
  function makeContext(overrides: {
    selectMode?: boolean
    selectedWorks?: WorkItem[]
    allSelected?: boolean
    packaging?: { processed: number; total: number } | null
    packagingPct?: number
    batchDeleting?: boolean
    pdfExporting?: { processed: number; total: number; title: string } | null
  } = {}): WorkspaceContextValue {
    const selectedWorks = overrides.selectedWorks ?? [makeWork("w1"), makeWork("w2")]
    return {
      selection: {
        selectMode: overrides.selectMode ?? true,
        selectedWorkIds: new Set(selectedWorks.map((item) => item.id)),
        selectedWorks,
        allSelected: overrides.allSelected ?? false,
        toggleSelectMode: vi.fn(),
        exitSelectMode: vi.fn(),
        toggleWorkSelected: vi.fn(),
        toggleAllSelected: vi.fn(),
      },
      tasks: {
        packaging: overrides.packaging ?? null,
        packagingPct: overrides.packagingPct ?? 0,
        batchDeleting: overrides.batchDeleting ?? false,
        pdfExporting: overrides.pdfExporting ?? null,
        batchDownload: vi.fn(),
        requestBatchExportPdf: vi.fn(),
        requestBatchDelete: vi.fn(),
      },
    } as unknown as WorkspaceContextValue
  }

  it("非多选或未选中任何作品时不渲染", () => {
    const { container } = render(
      <WorkspaceContext.Provider value={makeContext({ selectMode: false })}>
        <BatchActionBar />
      </WorkspaceContext.Provider>,
    )
    expect(container).toBeEmptyDOMElement()

    const { container: emptySelected } = render(
      <WorkspaceContext.Provider value={makeContext({ selectMode: true, selectedWorks: [] })}>
        <BatchActionBar />
      </WorkspaceContext.Provider>,
    )
    expect(emptySelected).toBeEmptyDOMElement()
  })

  it("渲染已选数量、触发动作并在忙碌态展示进度且禁用按钮", () => {
    const ctx = makeContext({ allSelected: false })
    const { rerender } = render(
      <WorkspaceContext.Provider value={ctx}>
        <BatchActionBar />
      </WorkspaceContext.Provider>,
    )

    expect(screen.getByText("已选 2 个")).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "全选" }))
    fireEvent.click(screen.getByRole("button", { name: "打包下载" }))
    fireEvent.click(screen.getByRole("button", { name: "导出 PDF" }))
    fireEvent.click(screen.getByRole("button", { name: "删除" }))
    fireEvent.click(screen.getByRole("button", { name: "退出多选" }))

    expect(ctx.selection.toggleAllSelected).toHaveBeenCalledTimes(1)
    expect(ctx.tasks.batchDownload).toHaveBeenCalledWith(ctx.selection.selectedWorks)
    expect(ctx.tasks.requestBatchExportPdf).toHaveBeenCalledTimes(1)
    expect(ctx.tasks.requestBatchDelete).toHaveBeenCalledTimes(1)
    expect(ctx.selection.exitSelectMode).toHaveBeenCalledTimes(1)

    // 导出 PDF 忙碌态
    const busyCtx = makeContext({
      allSelected: true,
      pdfExporting: { processed: 1, total: 2, title: "demo" },
    })
    rerender(
      <WorkspaceContext.Provider value={busyCtx}>
        <BatchActionBar />
      </WorkspaceContext.Provider>,
    )
    expect(screen.getByRole("button", { name: "取消全选" })).toBeEnabled()
    expect(screen.getByText("导出中 1/2")).toBeInTheDocument()
    expect(screen.getByRole("button", { name: "删除" })).toBeDisabled()
    expect(screen.getByRole("button", { name: "退出多选" })).toBeDisabled()
  })
})

describe("EmptyState 与 useWorkspace", () => {
  it("未选择作品库与筛选为空两种形态交互正确", () => {
    const onChooseDirectory = vi.fn()
    const onClearTypeFilters = vi.fn()

    const { rerender } = render(
      <EmptyState hasDirectory={false} onChooseDirectory={onChooseDirectory} />,
    )
    fireEvent.click(screen.getByRole("button", { name: "选择你的作品文件夹" }))
    expect(onChooseDirectory).toHaveBeenCalledTimes(1)

    rerender(
      <EmptyState
        hasDirectory={true}
        filtered={true}
        hasTypeFilter={true}
        onChooseDirectory={onChooseDirectory}
        onClearTypeFilters={onClearTypeFilters}
      />,
    )
    expect(screen.getByText("没有符合当前筛选条件的作品")).toBeInTheDocument()
    fireEvent.click(screen.getByRole("button", { name: "清除内容类型筛选" }))
    expect(onClearTypeFilters).toHaveBeenCalledTimes(1)
  })

  it("在 WorkspaceProvider 外部调用 useWorkspace 时抛出明确错误", () => {
    vi.spyOn(console, "error").mockImplementation(() => undefined)
    function BrokenConsumer() {
      useWorkspace()
      return null
    }
    expect(() => render(<BrokenConsumer />)).toThrow("useWorkspace 必须在 WorkspaceProvider 内部使用。")
    vi.restoreAllMocks()
  })
})
