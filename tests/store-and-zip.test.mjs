/**
 * Store 最近目录状态回退 + ZIP 条目名清洗与取消信号回归测试。
 */
import test from "node:test"
import assert from "node:assert/strict"
import { createRequire } from "node:module"

const require = createRequire(import.meta.url)
const { computeNextRecentStateAfterRemove } = require("../dist-electron/store.cjs")
const { sanitizeZipEntrySegment, packageWorksToZip } = require("../dist-electron/zip.cjs")
const { isAbortError } = require("../dist-electron/pdf.cjs")

test("computeNextRecentStateAfterRemove：删除当前选中目录时回退到下一个最新目录", () => {
  const dirs = [
    { id: "/lib/a", name: "a", path: "/lib/a", selectedAt: 300 },
    { id: "/lib/b", name: "b", path: "/lib/b", selectedAt: 200 },
    { id: "/lib/c", name: "c", path: "/lib/c", selectedAt: 100 },
  ]

  // 删除非当前选中项：保持原 lastId 不变
  const keepLast = computeNextRecentStateAfterRemove(dirs, "/lib/a", "/lib/c")
  assert.equal(keepLast.lastId, "/lib/a")
  assert.deepEqual(keepLast.directories.map((d) => d.id), ["/lib/a", "/lib/b"])

  // 删除当前选中项：按 selectedAt 降序回退到次新目录
  const fallbackNext = computeNextRecentStateAfterRemove(dirs, "/lib/a", "/lib/a")
  assert.equal(fallbackNext.lastId, "/lib/b")
  assert.deepEqual(fallbackNext.directories.map((d) => d.id), ["/lib/b", "/lib/c"])

  // 删除最后一个目录：lastId 置为空字符串
  const emptyAfter = computeNextRecentStateAfterRemove([dirs[2]], "/lib/c", "/lib/c")
  assert.equal(emptyAfter.lastId, "")
  assert.equal(emptyAfter.directories.length, 0)
})

test("sanitizeZipEntrySegment 清洗非法路径段，packageWorksToZip 响应 AbortSignal", async () => {
  assert.equal(sanitizeZipEntrySegment("../../etc/passwd", "作品"), "____etc_passwd")
  assert.equal(sanitizeZipEntrySegment('bad<>:"/\\|?*name', "作品"), "bad_________name")
  assert.equal(sanitizeZipEntrySegment(". . . ", "默认名"), "默认名")
  assert.equal(sanitizeZipEntrySegment("  正常作品标题  ", "作品"), "正常作品标题")

  const controller = new AbortController()
  controller.abort()
  await assert.rejects(
    () =>
      packageWorksToZip(
        [{ title: "demo", dateLabel: "2026-10-01", files: [{ name: "1.png", absolutePath: "/tmp/1.png" }] }],
        undefined,
        null,
        controller.signal,
      ),
    (error) => isAbortError(error),
  )
})
