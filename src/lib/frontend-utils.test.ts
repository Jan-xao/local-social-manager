import { afterEach, describe, expect, it, vi } from "vitest"

import {
  canExportWorkToPdf,
  desktopApi,
  displayTitleOfFolderName,
  mediaThumbUrl,
  mediaTypeOf,
  mediaUrl,
  parseDateFolderName,
  scanWorkLibrary,
} from "@/lib/file-system"
import { formatBytes, formatDate, mediaTypeLabel, parentPath } from "@/lib/format"
import { captureViewAnchor, scrollToWorkAtRatio } from "@/lib/view-focus"
import type { DesktopApi } from "@/types/desktop"
import type { MediaItem, WorkItem } from "@/types/media"

function makeMedia(overrides: Partial<MediaItem> = {}): MediaItem {
  return {
    id: "works/2026-09-09/demo/1.png",
    name: "1.png",
    path: "works/2026-09-09/demo/1.png",
    absolutePath: "/tmp/lib/works/2026-09-09/demo/1.png",
    type: "image",
    size: 100,
    modified: 1000,
    text: "",
    ...overrides,
  }
}

function makeWork(overrides: Partial<WorkItem> = {}): WorkItem {
  return {
    id: "works/2026-09-09/demo",
    title: "demo",
    path: "works/2026-09-09/demo",
    absolutePath: "/tmp/lib/works/2026-09-09/demo",
    dateLabel: "2026-09-09",
    dateKey: "2026-09-09",
    directoryName: "demo",
    files: [],
    imageFiles: [],
    videoFiles: [],
    textFiles: [],
    primaryText: "",
    size: 0,
    modified: 0,
    ...overrides,
  }
}

describe("format.ts", () => {
  it("按 B/KB/MB/GB 单位与有效位数格式化字节", () => {
    expect(formatBytes(0)).toBe("0 B")
    expect(formatBytes(512)).toBe("512 B")
    expect(formatBytes(1024)).toBe("1.00 KB")
    expect(formatBytes(15 * 1024)).toBe("15.0 KB")
    expect(formatBytes(150 * 1024)).toBe("150 KB")
    expect(formatBytes(2.5 * 1024 * 1024)).toBe("2.50 MB")
    expect(formatBytes(3 * 1024 * 1024 * 1024)).toBe("3.00 GB")
  })

  it("格式化时间戳、媒体类型标签和父路径", () => {
    expect(formatDate(new Date(2026, 8, 9, 12, 30, 0).getTime())).toContain("2026")
    expect(mediaTypeLabel("image")).toBe("图片")
    expect(mediaTypeLabel("video")).toBe("视频")
    expect(mediaTypeLabel("text")).toBe("TXT")
    expect(parentPath("single.png")).toBe("根目录")
    expect(parentPath("works/2026-09-09/demo/1.png")).toBe("works/2026-09-09/demo")
  })
})

describe("view-focus.ts", () => {
  it("记录首条可见卡片锚点并支持按比例滚动定位", () => {
    expect(captureViewAnchor(null)).toBeNull()

    const container = document.createElement("div")
    vi.spyOn(container, "getBoundingClientRect").mockReturnValue({
      top: 100,
      bottom: 500,
      height: 400,
      left: 0,
      right: 800,
      width: 800,
      x: 0,
      y: 100,
      toJSON: () => ({}),
    })
    Object.defineProperty(container, "clientHeight", { value: 400, configurable: true })
    container.scrollTop = 250

    const hiddenAbove = document.createElement("div")
    hiddenAbove.setAttribute("data-work-id", "above")
    vi.spyOn(hiddenAbove, "getBoundingClientRect").mockReturnValue({
      top: 20,
      bottom: 90,
      height: 70,
      left: 0,
      right: 100,
      width: 100,
      x: 0,
      y: 20,
      toJSON: () => ({}),
    })

    const partiallyVisible = document.createElement("div")
    partiallyVisible.setAttribute("data-work-id", "w1")
    vi.spyOn(partiallyVisible, "getBoundingClientRect").mockReturnValue({
      top: 60,
      bottom: 180,
      height: 120,
      left: 0,
      right: 100,
      width: 100,
      x: 0,
      y: 60,
      toJSON: () => ({}),
    })

    container.append(hiddenAbove, partiallyVisible)
    // 部分滚出顶部（top=60 < 100）应夹取为 0
    expect(captureViewAnchor(container)).toEqual({ workId: "w1", ratio: 0 })

    // 正常处于容器中间（top=200，距顶 100 / 高 400 = 0.25）
    vi.spyOn(partiallyVisible, "getBoundingClientRect").mockReturnValue({
      top: 200,
      bottom: 320,
      height: 120,
      left: 0,
      right: 100,
      width: 100,
      x: 0,
      y: 200,
      toJSON: () => ({}),
    })
    expect(captureViewAnchor(container)).toEqual({ workId: "w1", ratio: 0.25 })

    // 将目标节点定位到 0.1 处（期望偏移 40px，当前 delta=100px => scrollTop += 60）
    scrollToWorkAtRatio(partiallyVisible, container, 0.1)
    expect(container.scrollTop).toBe(310)
  })
})

describe("file-system.ts", () => {
  const originalDesktop = window.desktop

  afterEach(() => {
    ;(window as { desktop?: DesktopApi }).desktop = originalDesktop
    vi.restoreAllMocks()
  })

  it("mediaUrl / mediaThumbUrl 正确编码路径并夹取缩略图宽度", () => {
    const absPath = "/Users/demo/作品/1.png"
    const electronUrl = mediaUrl(absPath, 12345)
    expect(electronUrl).toMatch(/^media:\/\/f\/[A-Za-z0-9_-]+\?v=12345$/)

    const encoded = electronUrl.slice("media://f/".length, electronUrl.indexOf("?"))
    const padded = encoded.replaceAll("-", "+").replaceAll("_", "/")
    const decodedBytes = Uint8Array.from(atob(padded), (ch) => ch.charCodeAt(0))
    expect(new TextDecoder().decode(decodedBytes)).toBe(absPath)

    expect(mediaThumbUrl(absPath, 20, 99)).toBe(`media://f/${encoded}?v=99&w=64`)
    expect(mediaThumbUrl(absPath, 480)).toBe(`media://f/${encoded}?w=480`)
  })

  it("同路径的不同内容版本产生不同 URL，保留 Unicode、空格和标点的原始路径", () => {
    const pieces = ["作品", "a b", "🙂", "x#1", "x?2", "%20", "e\u0301"]
    for (const first of pieces) for (const second of pieces) for (const version of [0, 1, 1700000000000]) {
      const path = `/tmp/${first}/${second}.png`
      const url = new URL(mediaUrl(path, version))
      const thumb = new URL(mediaThumbUrl(path, 128, version))
      expect(thumb.pathname).toBe(url.pathname)
      expect(Buffer.from(url.pathname.slice(1), "base64url").toString()).toBe(path)
      expect(url.searchParams.get("v")).toBe(String(version))
      expect(mediaUrl(path, version + 1)).not.toBe(url.href)
    }
  })

  it("解析日期目录、显示标题、扫描聚合作物文件及校验 PDF 导出能力", async () => {
    expect(mediaTypeOf("cover.WEBP")).toBe("image")
    expect(mediaTypeOf("clip.mov")).toBe("video")
    expect(mediaTypeOf("文案.TXT")).toBe("text")
    expect(mediaTypeOf("notes.md")).toBeNull()

    expect(parseDateFolderName("20260909")).toBe("2026-09-09")
    expect(parseDateFolderName("2026年9月9日")).toBe("2026-09-09")
    expect(parseDateFolderName("9月9日", 2025)).toBe("2025-09-09")
    expect(parseDateFolderName("2026-02-30")).toBeNull()
    expect(parseDateFolderName("随手拍")).toBeNull()

    expect(displayTitleOfFolderName("秋日露营__20260914-153012")).toBe("秋日露营")
    expect(displayTitleOfFolderName("秋日露营__20260914-153012_2")).toBe("秋日露营")
    expect(displayTitleOfFolderName("__20260914-153012")).toBe("__20260914-153012")
    expect(displayTitleOfFolderName("老目录无后缀")).toBe("老目录无后缀")

    ;(window as { desktop?: DesktopApi }).desktop = {
      scanLibrary: vi.fn().mockResolvedValue([
        {
          dateLabel: "2026-09-09",
          dateKey: "2026-09-09",
          directoryName: "demo",
          title: "demo",
          path: "works/2026-09-09/demo",
          absolutePath: "/tmp/lib/works/2026-09-09/demo",
          files: [
            makeMedia({ id: "10", name: "10.png", type: "image", size: 200, modified: 3000 }),
            makeMedia({ id: "2", name: "2.png", type: "image", size: 150, modified: 5000 }),
            makeMedia({ id: "t1", name: "文案.txt", type: "text", size: 30, modified: 2000, text: "  第一段文案  " }),
          ],
        },
      ]),
    } as unknown as DesktopApi

    const [work] = await scanWorkLibrary("/tmp/lib")
    expect(work.files.map((item) => item.name)).toEqual(["2.png", "10.png", "文案.txt"])
    expect(work.imageFiles.map((item) => item.name)).toEqual(["2.png", "10.png"])
    expect(work.textFiles).toHaveLength(1)
    expect(work.primaryText).toBe("第一段文案")
    expect(work.size).toBe(380)
    expect(work.modified).toBe(5000)

    expect(canExportWorkToPdf(work)).toBe(true)
    expect(canExportWorkToPdf(makeWork())).toBe(false)
    expect(
      canExportWorkToPdf({
        ...work,
        videoFiles: [makeMedia({ id: "v", name: "clip.mp4", type: "video", size: 500, modified: 6000 })],
      }),
    ).toBe(false)

    delete (window as { desktop?: DesktopApi }).desktop
    expect(() => desktopApi()).toThrow("当前为网页预览模式，无法访问本地文件夹")
  })
})
