/**
 * 作品库纯显示与统计逻辑单元测试。
 *
 * 运行：node --test tests
 */
import test from "node:test"
import assert from "node:assert/strict"

import {
  abbreviatePath,
  pickFolderAvatarColor,
  formatScanSummaryLine,
  computeScanSummary,
} from "../src/lib/library-display.ts"

function makeWork(overrides = {}) {
  return {
    id: "2026-09-09/demo",
    title: "demo",
    path: "2026-09-09/demo",
    absolutePath: "/tmp/2026-09-09/demo",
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

test("abbreviatePath：正确缩写 POSIX、Windows 用户目录，保留非用户路径", () => {
  assert.equal(abbreviatePath("/Users/alice/Pictures/works"), "~/Pictures/works")
  assert.equal(abbreviatePath("/Users/alice"), "~")
  assert.equal(abbreviatePath("/home/bob/social"), "~/social")
  assert.equal(abbreviatePath("C:\\Users\\Alice\\Documents\\lib"), "~\\Documents\\lib")
  assert.equal(abbreviatePath("D:/Data/works"), "D:/Data/works")
  assert.equal(abbreviatePath("   "), "")
})

test("pickFolderAvatarColor：同名文件夹哈希稳定且返回合法配色", () => {
  const first = pickFolderAvatarColor("小红书作品库")
  const second = pickFolderAvatarColor("小红书作品库")
  assert.deepEqual(first, second)
  assert.ok(first.bg.startsWith("bg-"))
  assert.equal(first.fg, "text-white")
})

test("formatScanSummaryLine：按存在项拼接简报，连更小于等于 1 天不显示", () => {
  assert.equal(
    formatScanSummaryLine({ totalWorks: 3, totalImages: 10, totalVideos: 0, activeDays: 2, longestStreak: 1 }),
    "📦 3 个作品 · 🖼️ 10 图 · 📆 2 天活跃",
  )
  assert.equal(
    formatScanSummaryLine({ totalWorks: 5, totalImages: 4, totalVideos: 2, activeDays: 3, longestStreak: 3 }),
    "📦 5 个作品 · 🖼️ 4 图 · 🎬 2 视频 · 📆 3 天活跃 · 🔥 连更 3 天",
  )
})

test("computeScanSummary：空库、连更计算与起止日期正确", () => {
  assert.deepEqual(computeScanSummary([]), {
    totalWorks: 0,
    totalImages: 0,
    totalVideos: 0,
    totalFiles: 0,
    activeDays: 0,
    longestStreak: 0,
    earliestDate: "",
    latestDate: "",
  })

  const works = [
    makeWork({ dateKey: "2026-09-01", imageFiles: [{}, {}], files: [{}, {}] }),
    makeWork({ dateKey: "2026-09-02", videoFiles: [{}], files: [{}, {}] }),
    makeWork({ dateKey: "2026-09-03", imageFiles: [{}], files: [{}] }),
    makeWork({ dateKey: "2026-09-03", imageFiles: [{}], files: [{}] }), // 同日第二个作品不重复计天数
    makeWork({ dateKey: "2026-09-10", imageFiles: [{}], files: [{}] }), // 断更后新区间
    makeWork({ dateKey: null, files: [{}] }),
  ]

  assert.deepEqual(computeScanSummary(works), {
    totalWorks: 6,
    totalImages: 5,
    totalVideos: 1,
    totalFiles: 8,
    activeDays: 4,
    longestStreak: 3,
    earliestDate: "2026-09-01",
    latestDate: "2026-09-10",
  })
})
