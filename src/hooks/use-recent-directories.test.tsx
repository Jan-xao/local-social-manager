import { act, renderHook, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { toast } from "sonner"

import { useRecentDirectories } from "@/hooks/use-recent-directories"
import type { DesktopApi, RecentDirectoryRecord } from "@/types/desktop"
import type { ScanSummary } from "@/types/media"

vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}))

const sampleSummary: ScanSummary = {
  totalWorks: 2,
  totalImages: 4,
  totalVideos: 0,
  totalFiles: 5,
  activeDays: 1,
  longestStreak: 1,
  earliestDate: "2026-09-09",
  latestDate: "2026-09-09",
}

describe("useRecentDirectories", () => {
  const originalDesktop = window.desktop
  let recentRecords: RecentDirectoryRecord[]
  let loadMock: ReturnType<typeof vi.fn>
  let rememberMock: ReturnType<typeof vi.fn>
  let removeMock: ReturnType<typeof vi.fn>
  let getLastIdMock: ReturnType<typeof vi.fn>

  beforeEach(() => {
    recentRecords = [
      { id: "/tmp/lib-a", name: "库A", path: "/tmp/lib-a", selectedAt: 200 },
      { id: "/tmp/lib-b", name: "库B", path: "/tmp/lib-b", selectedAt: 100 },
    ]
    loadMock = vi.fn().mockImplementation(async () => recentRecords)
    rememberMock = vi.fn().mockImplementation(async ({ path, name }: { path: string; name: string }) => {
      recentRecords = [
        { id: path, name, path, selectedAt: 999 },
        ...recentRecords.filter((item) => item.id !== path),
      ]
      return recentRecords
    })
    removeMock = vi.fn().mockImplementation(async (id: string) => {
      recentRecords = recentRecords.filter((item) => item.id !== id)
      return recentRecords
    })
    getLastIdMock = vi.fn().mockResolvedValue("/tmp/lib-a")
    ;(window as { desktop: DesktopApi }).desktop = {
      recent: {
        load: loadMock,
        remember: rememberMock,
        remove: removeMock,
        getLastId: getLastIdMock,
      },
    } as unknown as DesktopApi
    vi.clearAllMocks()
  })

  afterEach(() => {
    ;(window as { desktop?: DesktopApi }).desktop = originalDesktop
  })

  it("挂载时自动打开上次使用的目录，并支持切换与移除历史记录", async () => {
    const chooseLibraryDirectory = vi.fn().mockResolvedValue({
      path: "/tmp/lib-c",
      name: "库C",
      summary: sampleSummary,
    })
    const openDirectory = vi.fn().mockImplementation(async (path: string, name: string) => ({
      path,
      name,
      summary: sampleSummary,
    }))

    const { result } = renderHook(() =>
      useRecentDirectories({ chooseLibraryDirectory, openDirectory }),
    )

    await waitFor(() => {
      expect(result.current.currentRecentId).toBe("/tmp/lib-a")
    })
    expect(openDirectory).toHaveBeenCalledWith("/tmp/lib-a", "库A")
    expect(toast.success).toHaveBeenCalled()

    // 点击当前已打开的目录不重复触发切换
    await act(() => result.current.openRecentDirectory("/tmp/lib-a"))
    expect(openDirectory).toHaveBeenCalledTimes(1)

    // 切换到另一个历史目录
    await act(() => result.current.openRecentDirectory("/tmp/lib-b"))
    expect(openDirectory).toHaveBeenCalledWith("/tmp/lib-b", "库B")
    expect(result.current.currentRecentId).toBe("/tmp/lib-b")
    expect(result.current.libraryPopoverOpen).toBe(false)

    // 选择新目录并写入最近记录
    await act(() => result.current.chooseDirectory())
    expect(rememberMock).toHaveBeenCalledWith({ path: "/tmp/lib-c", name: "库C" })
    expect(result.current.currentRecentId).toBe("/tmp/lib-c")

    // 移除历史记录
    await act(() => result.current.removeRecentRecord("/tmp/lib-b"))
    expect(removeMock).toHaveBeenCalledWith("/tmp/lib-b")
    expect(result.current.recentDirectories.some((item) => item.id === "/tmp/lib-b")).toBe(false)
  })

  it("自动打开失败或选择目录报错时通过 toast 提示", async () => {
    const openDirectory = vi.fn().mockRejectedValue(new Error("目录已不存在"))
    const chooseLibraryDirectory = vi.fn().mockRejectedValue(new Error("读取失败"))

    const { result } = renderHook(() =>
      useRecentDirectories({ chooseLibraryDirectory, openDirectory }),
    )

    await waitFor(() => {
      expect(toast.error).toHaveBeenCalledWith("自动打开失败：目录已不存在")
    })

    await act(() => result.current.chooseDirectory())
    expect(toast.error).toHaveBeenCalledWith("读取失败")
  })
})
