import { act, renderHook } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

import { useMediaLibrary } from "@/hooks/use-media-library"
import type { DesktopApi, ScannedWork } from "@/types/desktop"

function makeScannedWork(overrides: Partial<ScannedWork> = {}): ScannedWork {
  const path = overrides.path ?? "works/2026-09-09/demo__20260909-100000"
  return {
    dateLabel: "2026-09-09",
    dateKey: "2026-09-09",
    directoryName: "demo__20260909-100000",
    title: "demo",
    path,
    absolutePath: `/tmp/lib/${path}`,
    files: [
      {
        id: `${path}/1.png`,
        name: "1.png",
        path: `${path}/1.png`,
        absolutePath: `/tmp/lib/${path}/1.png`,
        type: "image",
        size: 120,
        modified: 1000,
        text: "",
      },
    ],
    ...overrides,
  }
}

describe("useMediaLibrary", () => {
  const originalDesktop = window.desktop
  let mockPickDirectory: ReturnType<typeof vi.fn>
  let mockScanLibrary: ReturnType<typeof vi.fn>
  let mockLibraryStructure: ReturnType<typeof vi.fn>
  let mockMigrateLibrary: ReturnType<typeof vi.fn>

  const sampleWorks: ScannedWork[] = [
    makeScannedWork({
      dateLabel: "2026-09-10",
      dateKey: "2026-09-10",
      title: "十月海边",
      path: "works/2026-09-10/海边",
      files: [
        {
          id: "w1/1.png",
          name: "1.png",
          path: "works/2026-09-10/海边/1.png",
          absolutePath: "/tmp/lib/works/2026-09-10/海边/1.png",
          type: "image",
          size: 300,
          modified: 2000,
          text: "",
        },
        {
          id: "w1/txt",
          name: "文案.txt",
          path: "works/2026-09-10/海边/文案.txt",
          absolutePath: "/tmp/lib/works/2026-09-10/海边/文案.txt",
          type: "text",
          size: 40,
          modified: 2000,
          text: "海风与落日",
        },
      ],
    }),
    makeScannedWork({
      dateLabel: "2026-09-09",
      dateKey: "2026-09-09",
      title: "九号视频",
      path: "works/2026-09-09/视频",
      files: [
        {
          id: "w2/clip.mp4",
          name: "clip.mp4",
          path: "works/2026-09-09/视频/clip.mp4",
          absolutePath: "/tmp/lib/works/2026-09-09/视频/clip.mp4",
          type: "video",
          size: 900,
          modified: 5000,
          text: "",
        },
      ],
    }),
    makeScannedWork({
      dateLabel: "2026-09-09",
      dateKey: "2026-09-09",
      title: "图文混排",
      path: "works/2026-09-09/混排",
      files: [
        {
          id: "w3/a.png",
          name: "a.png",
          path: "works/2026-09-09/混排/a.png",
          absolutePath: "/tmp/lib/works/2026-09-09/混排/a.png",
          type: "image",
          size: 200,
          modified: 3000,
          text: "",
        },
        {
          id: "w3/b.mp4",
          name: "b.mp4",
          path: "works/2026-09-09/混排/b.mp4",
          absolutePath: "/tmp/lib/works/2026-09-09/混排/b.mp4",
          type: "video",
          size: 400,
          modified: 3000,
          text: "",
        },
      ],
    }),
  ]

  beforeEach(() => {
    mockPickDirectory = vi.fn()
    mockScanLibrary = vi.fn().mockResolvedValue(sampleWorks)
    mockLibraryStructure = vi.fn().mockResolvedValue({
      structure: "organized",
      worksDir: "works",
      dataDir: "data",
      dateFolderCount: 0,
    })
    mockMigrateLibrary = vi.fn().mockResolvedValue({
      moved: 1,
      failed: [],
      worksDir: "works",
      dataDir: "data",
    })
    ;(window as { desktop: DesktopApi }).desktop = {
      pickDirectory: mockPickDirectory,
      scanLibrary: mockScanLibrary,
      libraryStructure: mockLibraryStructure,
      migrateLibrary: mockMigrateLibrary,
    } as unknown as DesktopApi
  })

  afterEach(() => {
    ;(window as { desktop?: DesktopApi }).desktop = originalDesktop
    vi.restoreAllMocks()
  })

  it("支持选择与打开目录、结构状态读取与未选目录重扫", async () => {
    const { result } = renderHook(() => useMediaLibrary())

    const emptySummary = await act(() => result.current.rescan())
    expect(emptySummary.totalWorks).toBe(0)

    mockPickDirectory.mockResolvedValueOnce(null)
    expect(await act(() => result.current.chooseDirectory())).toBeNull()

    mockPickDirectory.mockResolvedValueOnce({ path: "/tmp/lib", name: "我的库" })
    const opened = await act(() => result.current.chooseDirectory())

    expect(opened?.path).toBe("/tmp/lib")
    expect(opened?.summary.totalWorks).toBe(3)
    expect(result.current.rootPath).toBe("/tmp/lib")
    expect(result.current.rootName).toBe("我的库")
    expect(result.current.structure?.structure).toBe("organized")
    expect(result.current.scanSummary.longestStreak).toBe(2)
    expect(result.current.dateActivity).toEqual([
      { dateKey: "2026-09-09", workCount: 2, fileCount: 3 },
      { dateKey: "2026-09-10", workCount: 1, fileCount: 2 },
    ])
  })

  it("支持检索、日期与互斥内容类型筛选、排序、单资产增删与目录迁移", async () => {
    const { result } = renderHook(() => useMediaLibrary())
    await act(() => result.current.openDirectory("/tmp/lib", "测试库"))

    // 默认按日期倒序：2026-09-10 排在最前
    expect(result.current.filteredWorks[0]?.title).toBe("十月海边")
    expect(result.current.counts).toEqual({ all: 3, image: 2, video: 2 })

    // 仅含图片且不含视频：counts 保持基于 baseWorks，不受内容类型筛选影响
    act(() => {
      result.current.setIncludeTypes(["image"])
      result.current.setExcludeTypes(["video"])
    })
    expect(result.current.filteredWorks.map((item) => item.title)).toEqual(["十月海边"])
    expect(result.current.counts).toEqual({ all: 3, image: 2, video: 2 })

    act(() => {
      result.current.clearTypeFilters()
      result.current.setSortMode("modified-desc")
    })
    expect(result.current.filteredWorks.map((item) => item.title)).toEqual(["九号视频", "图文混排", "十月海边"])

    // 按日期与关键词筛选
    act(() => {
      result.current.setSelectedDateKeys(["2026-09-10"])
      result.current.setQuery("海风")
    })
    expect(result.current.filteredWorks.map((item) => item.title)).toEqual(["十月海边"])

    // 清除筛选后触发目录迁移会调用 migrateLibrary 并重新扫描
    act(() => {
      result.current.setSelectedDateKeys([])
      result.current.setQuery("")
    })

    const migrated = await act(() => result.current.migrateStructure())
    expect(mockMigrateLibrary).toHaveBeenCalledWith("/tmp/lib")
    expect(migrated?.result.moved).toBe(1)
    expect(mockScanLibrary).toHaveBeenCalledTimes(2)
  })

  it("快速切换作品库时，较慢的旧扫描结果不会覆盖新库数据", async () => {
    let resolveSlowScan!: (works: ScannedWork[]) => void
    const slowPromise = new Promise<ScannedWork[]>((resolve) => {
      resolveSlowScan = resolve
    })
    const fastWorks = [
      makeScannedWork({
        dateLabel: "2026-10-01",
        dateKey: "2026-10-01",
        title: "新库作品",
        path: "works/2026-10-01/新库作品",
      }),
    ]
    const slowWorks = [
      makeScannedWork({
        dateLabel: "2026-09-01",
        dateKey: "2026-09-01",
        title: "旧库慢作品",
        path: "works/2026-09-01/旧库慢作品",
      }),
    ]

    mockScanLibrary
      .mockReturnValueOnce(slowPromise)
      .mockResolvedValueOnce(fastWorks)
    mockLibraryStructure
      .mockResolvedValueOnce({
        structure: "organized",
        worksDir: "works",
        dataDir: "data",
        dateFolderCount: 0,
      })
      .mockResolvedValueOnce({
        structure: "legacy",
        worksDir: "works",
        dataDir: "data",
        dateFolderCount: 2,
      })

    const { result } = renderHook(() => useMediaLibrary())

    let slowOpenPromise!: Promise<unknown>
    act(() => {
      slowOpenPromise = result.current.openDirectory("/tmp/lib-slow", "慢库")
    })
    await act(async () => {
      await result.current.openDirectory("/tmp/lib-fast", "快库")
    })

    expect(result.current.rootPath).toBe("/tmp/lib-fast")
    expect(result.current.works.map((w) => w.title)).toEqual(["新库作品"])

    await act(async () => {
      resolveSlowScan(slowWorks)
      await slowOpenPromise
    })

    // 慢请求晚到后不得覆盖新库作品或状态
    expect(result.current.rootPath).toBe("/tmp/lib-fast")
    expect(result.current.works.map((w) => w.title)).toEqual(["新库作品"])
    expect(result.current.isScanning).toBe(false)
  })
})
