/**
 * 性能与大数据量优化模块单元测试：
 * 1) 虚拟网格几何计算（列数、可见切片、滚动夹取、跨视图定位目标偏移）
 * 2) 作品检索索引与高频过滤/排序（包含预建索引、日期 O(1) 过滤、中文自然排序、单遍 facet 计数）
 * 3) 主进程并发限流器、LRU 双上限缓存与缩略图宽度解析
 * 4) 并发目录扫描集成验证（多日期、多作品、子目录及文本读取上限）
 *
 * 运行：npm test
 */
import test from "node:test"
import assert from "node:assert/strict"
import { createRequire } from "node:module"
import * as fsp from "node:fs/promises"
import * as os from "node:os"
import * as path from "node:path"

import {
  computeGridColumns,
  computeTargetScrollTopForIndex,
  computeVirtualGridSlice,
  estimateCardHeight,
} from "../src/lib/virtual-grid.ts"
import {
  buildWorkSearchIndex,
  computeWorkCounts,
  filterAndSortWorks,
  filterBaseWorks,
} from "../src/lib/work-query.ts"

const require = createRequire(import.meta.url)
const {
  ByteLruCache,
  createConcurrencyLimiter,
  parseThumbnailWidth,
} = require("../dist-electron/concurrency.cjs")
const { scanLibrary } = require("../dist-electron/library.cjs")

function makeWork(overrides = {}) {
  return {
    id: "works/2026-09-09/demo",
    title: "demo",
    path: "works/2026-09-09/demo",
    absolutePath: "/tmp/works/2026-09-09/demo",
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

test("virtual-grid：列数计算、高度估算与空白/中部/越界切片正确", () => {
  assert.equal(computeGridColumns(0, 230, 14), 1)
  assert.equal(computeGridColumns(230, 230, 14), 1)
  // 230 + 14 + 230 = 474
  assert.equal(computeGridColumns(474, 230, 14), 2)
  assert.equal(estimateCardHeight(240, 112), 432)

  const empty = computeVirtualGridSlice({
    itemCount: 0,
    columns: 4,
    rowHeight: 400,
    gap: 14,
    scrollTop: 0,
    viewportHeight: 800,
  })
  assert.equal(empty.totalHeight, 0)
  assert.equal(empty.endIndex, 0)

  // 共 100 项，每行 4 列 -> 25 行，行距 414，总高 25*400 + 24*14 = 10336
  const middle = computeVirtualGridSlice({
    itemCount: 100,
    columns: 4,
    rowHeight: 400,
    gap: 14,
    scrollTop: 2070,
    viewportHeight: 800,
    overscanRows: 1,
  })
  assert.equal(middle.totalRows, 25)
  assert.equal(middle.totalHeight, 10336)
  // scrollTop=2070 落在第 5 行（5*414=2070）到第 6 行（2870/414=6），前后各过扫 1 行 => [4, 7]
  assert.equal(middle.startRow, 4)
  assert.equal(middle.endRow, 7)
  assert.equal(middle.startIndex, 16)
  assert.equal(middle.endIndex, 32)
  assert.equal(middle.offsetY, 4 * 414)

  // 当列表突然缩减、原 scrollTop 超出最大可滚动高度时，应夹取并保证仍能挂载切片
  const shrunk = computeVirtualGridSlice({
    itemCount: 3,
    columns: 4,
    rowHeight: 400,
    gap: 14,
    scrollTop: 8000,
    viewportHeight: 800,
    overscanRows: 1,
  })
  assert.equal(shrunk.startIndex, 0)
  assert.equal(shrunk.endIndex, 3)

  const targetTop = computeTargetScrollTopForIndex({
    itemCount: 100,
    index: 40,
    columns: 4,
    rowHeight: 400,
    gap: 14,
    viewportHeight: 800,
    ratio: 0.25,
  })
  // 第 40 项在第 10 行（rowTop=4140），目标距顶 0.25*800=200 => 3940
  assert.equal(targetTop, 3940)
})

test("work-query：检索索引隔离字段、单遍统计与三种排序一致", () => {
  const w1 = makeWork({
    id: "w1",
    title: "第10期封面",
    path: "works/2026-09-01/第10期封面",
    primaryText: "秋日露营攻略",
    dateKey: "2026-09-01",
    modified: 100,
    imageFiles: [{ id: "i1" }],
  })
  const w2 = makeWork({
    id: "w2",
    title: "第2期vlog",
    path: "works/2026-09-03/第2期vlog",
    primaryText: "夜景拍摄",
    dateKey: "2026-09-03",
    modified: 300,
    videoFiles: [{ id: "v1" }],
  })
  const w3 = makeWork({
    id: "w3",
    title: "混合图集",
    path: "works/2026-09-03/混合图集",
    primaryText: "露营清单",
    dateKey: "2026-09-03",
    modified: 200,
    imageFiles: [{ id: "i2" }],
    videoFiles: [{ id: "v2" }],
  })
  const works = [w1, w2, w3]
  const index = buildWorkSearchIndex(works)

  // 日期 + 关键词过滤
  const campWorks = filterBaseWorks(works, index, [], "露营")
  assert.deepEqual(campWorks.map((w) => w.id), ["w1", "w3"])

  const sep3Camp = filterBaseWorks(works, index, ["2026-09-03"], "露营")
  assert.deepEqual(sep3Camp.map((w) => w.id), ["w3"])

  // 单遍 facet 统计
  assert.deepEqual(computeWorkCounts(works), { all: 3, image: 2, video: 2 })

  // 包含+排除组合过滤 + 日期倒序
  const onlyImage = filterAndSortWorks(works, ["image"], ["video"], "date-desc")
  assert.deepEqual(onlyImage.map((w) => w.id), ["w1"])

  // 日期倒序同日按 modified 倒序
  const byDateDesc = filterAndSortWorks(works, [], [], "date-desc")
  assert.deepEqual(byDateDesc.map((w) => w.id), ["w2", "w3", "w1"])

  // 中文自然排序：第2期 排在 第10期 前
  const byTitle = filterAndSortWorks(works, [], [], "title")
  assert.deepEqual(byTitle.map((w) => w.id), ["w2", "w1", "w3"])
})

test("concurrency：限流器严格遵守并发上限并在异常后释放槽位", async () => {
  const limit = createConcurrencyLimiter(3)
  let running = 0
  let peak = 0
  const results = await Promise.all(
    Array.from({ length: 12 }, (_, idx) =>
      limit(async () => {
        running += 1
        peak = Math.max(peak, running)
        await new Promise((resolve) => setTimeout(resolve, 10))
        running -= 1
        if (idx === 4) throw new Error("boom")
        return idx
      }).catch((err) => err.message),
    ),
  )

  assert.ok(peak <= 3, `峰值并发 ${peak} 不应超过 3`)
  assert.equal(running, 0)
  assert.equal(results[4], "boom")
  assert.equal(results[11], 11)
})

test("ByteLruCache 与 parseThumbnailWidth：双上限 LRU 淘汰与宽度对齐", () => {
  const cache = new ByteLruCache(2, 10)
  const item = (len) => ({ byteLength: len })

  assert.equal(cache.set("oversize", item(11)), false)
  assert.equal(cache.size, 0)

  assert.equal(cache.set("a", item(4)), true)
  assert.equal(cache.set("b", item(4)), true)
  // 命中 a 使其比 b 更新
  assert.ok(cache.get("a"))
  // 写入 c（4 字节），总字节超 10，应淘汰最久未用的 b 而非 a
  assert.equal(cache.set("c", item(4)), true)
  assert.equal(cache.get("b"), undefined)
  assert.ok(cache.get("a"))
  assert.ok(cache.get("c"))
  assert.equal(cache.bytes, 8)

  assert.equal(parseThumbnailWidth(null), null)
  assert.equal(parseThumbnailWidth("abc"), null)
  assert.equal(parseThumbnailWidth("-10"), null)
  assert.equal(parseThumbnailWidth("160"), 160)
  assert.equal(parseThumbnailWidth("480"), 480)
  assert.equal(parseThumbnailWidth("200"), 224)
  assert.equal(parseThumbnailWidth("5000"), 1600)
})

test("scanLibrary：并发扫描多日期、多作品与子目录结果完整", async () => {
  const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), "lsm-scan-test-"))
  try {
    const workA = path.join(tmpRoot, "works", "2026-10-01", "秋日记录__20261001-120000")
    const workB = path.join(tmpRoot, "works", "2026-10-02", "纯图片")
    await fsp.mkdir(path.join(workA, "sub"), { recursive: true })
    await fsp.mkdir(workB, { recursive: true })
    await fsp.writeFile(path.join(workA, "文案.txt"), "hello 并发扫描", "utf8")
    await fsp.writeFile(path.join(workA, "sub", "cover.jpg"), Buffer.from([1, 2, 3, 4]))
    await fsp.writeFile(path.join(workB, "01.png"), Buffer.from([5, 6, 7]))
    // 不支持的扩展名应被忽略
    await fsp.writeFile(path.join(workB, "notes.md"), "ignored", "utf8")

    const scanned = await scanLibrary(tmpRoot)
    assert.equal(scanned.length, 2)
    const byPath = new Map(scanned.map((w) => [w.path, w]))
    const a = byPath.get("works/2026-10-01/秋日记录__20261001-120000")
    const b = byPath.get("works/2026-10-02/纯图片")
    assert.ok(a && b)
    assert.equal(a.title, "秋日记录")
    assert.equal(a.files.length, 2)
    assert.equal(a.files.find((f) => f.type === "text")?.text, "hello 并发扫描")
    assert.equal(b.files.length, 1)
    assert.equal(b.files[0].name, "01.png")
  } finally {
    await fsp.rm(tmpRoot, { recursive: true, force: true })
  }
})
