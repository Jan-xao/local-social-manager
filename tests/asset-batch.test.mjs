/**
 * 资产库批量操作回归测试。
 *
 * 覆盖两部分：
 * 1) 纯函数：分类 / 标签规范化、文件名清洗与重名处理；
 * 2) 导出集成：在临时目录中真实复制文件，验证重名追加序号、失败不中断、进度单调递增。
 *
 * 运行：npm run build:electron && npm test
 */
import test from "node:test"
import assert from "node:assert/strict"
import { createRequire } from "node:module"
import * as fs from "node:fs"
import * as os from "node:os"
import * as path from "node:path"

const require = createRequire(import.meta.url)
const {
  normalizeCategory,
  normalizeTagList,
  applyTagPatch,
  sanitizeExportBaseName,
  resolveUniqueFileName,
  MAX_TAGS_PER_ASSET,
} = require("../dist-electron/asset-utils.cjs")
const { exportAssetFiles } = require("../dist-electron/asset-export.cjs")

// —— 纯函数 ——

test("分类规范化：去空白、截断到 20 字符、空值视为未分类", () => {
  assert.equal(normalizeCategory("  品牌素材  "), "品牌素材")
  assert.equal(normalizeCategory(null), "")
  assert.equal(normalizeCategory("x".repeat(30)).length, 20)
})

test("标签规范化：去掉 # 前缀、去空、去重并限制数量", () => {
  assert.deepEqual(normalizeTagList(["#logo", " logo ", "", "二维码"]), ["logo", "二维码"])
  assert.equal(normalizeTagList(Array.from({ length: 20 }, (_, index) => `tag${index}`)).length, MAX_TAGS_PER_ASSET)
})

test("标签补丁：添加、移除、替换三种模式互斥且结果正确", () => {
  // 添加：保留原标签，追加新标签并去重
  assert.deepEqual(applyTagPatch(["a"], { addTags: ["b", "a"] }), ["a", "b"])
  // 移除：删除指定标签，其余保留
  assert.deepEqual(applyTagPatch(["a", "b", "c"], { removeTags: ["b"] }), ["a", "c"])
  // 替换：直接覆盖原标签
  assert.deepEqual(applyTagPatch(["a", "b"], { setTags: ["c"] }), ["c"])
  // setTags 优先于增删
  assert.deepEqual(applyTagPatch(["a"], { setTags: ["x"], addTags: ["y"], removeTags: ["a"] }), ["x"])
  // 空补丁：保持原标签的规范化结果
  assert.deepEqual(applyTagPatch([" a ", "a"], {}), ["a"])
})

test("导出文件名清洗：非法字符替换、去掉首尾点与空格、空名回落", () => {
  assert.equal(sanitizeExportBaseName('a/b:c*?"<>|d'), "a_b_c______d")
  assert.equal(sanitizeExportBaseName("  .hidden.  "), "hidden")
  assert.equal(sanitizeExportBaseName("   "), "素材")
  assert.equal(sanitizeExportBaseName("x".repeat(200)).length, 80)
})

test("重名处理：大小写不敏感，依次追加 (2)、(3)", () => {
  const used = new Set()
  assert.equal(resolveUniqueFileName(used, "logo", ".png"), "logo.png")
  assert.equal(resolveUniqueFileName(used, "logo", ".png"), "logo (2).png")
  assert.equal(resolveUniqueFileName(used, "LOGO", ".PNG"), "LOGO (3).PNG")
  // 扩展名不带点时自动补点
  assert.equal(resolveUniqueFileName(new Set(), "banner", "jpg"), "banner.jpg")
  // 没有扩展名时保持无扩展名
  assert.equal(resolveUniqueFileName(new Set(), "readme", ""), "readme")
})

// —— 导出集成 ——

/** 创建临时目录，返回目录路径与清理函数 */
function createTemporaryDirectory() {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "asset-batch-"))
  return {
    directory,
    cleanup: () => fs.rmSync(directory, { recursive: true, force: true }),
  }
}

test("导出集成：重名自动编号、内容完整、进度单调递增", async () => {
  const temp = createTemporaryDirectory()
  try {
    const sourceDirectory = path.join(temp.directory, "source")
    const targetDirectory = path.join(temp.directory, "target")
    fs.mkdirSync(sourceDirectory, { recursive: true })

    // 两个同名但内容不同的素材，验证重名处理
    const firstBuffer = Buffer.from("first-image")
    const secondBuffer = Buffer.from("second-image!!")
    const firstPath = path.join(sourceDirectory, "a.png")
    const secondPath = path.join(sourceDirectory, "b.png")
    fs.writeFileSync(firstPath, firstBuffer)
    fs.writeFileSync(secondPath, secondBuffer)

    const progress = []
    const result = await exportAssetFiles(
      [
        { name: "logo", fileName: "a.png", sourcePath: firstPath, size: firstBuffer.length },
        { name: "logo", fileName: "b.png", sourcePath: secondPath, size: secondBuffer.length },
      ],
      targetDirectory,
      (processed, total) => progress.push({ processed, total }),
    )

    assert.equal(result.exported, 2)
    assert.deepEqual(result.failed, [])
    // 第一个保持原名，第二个追加 (2)
    assert.equal(fs.readFileSync(path.join(targetDirectory, "logo.png"), "utf8"), "first-image")
    assert.equal(fs.readFileSync(path.join(targetDirectory, "logo (2).png"), "utf8"), "second-image!!")
    // 进度：总字节数正确，最终处理量等于总量，且单调不减
    const total = firstBuffer.length + secondBuffer.length
    assert.equal(progress[0].total, total)
    assert.equal(progress.at(-1).processed, total)
    for (let index = 1; index < progress.length; index += 1) {
      assert.ok(progress[index].processed >= progress[index - 1].processed, "进度不能回退")
    }
  } finally {
    temp.cleanup()
  }
})

test("导出集成：目标目录已有同名文件时自动追加序号，不覆盖原文件", async () => {
  const temp = createTemporaryDirectory()
  try {
    const targetDirectory = path.join(temp.directory, "target")
    fs.mkdirSync(targetDirectory, { recursive: true })
    // 目标目录里已经有一个 logo.png，导出时必须避让
    fs.writeFileSync(path.join(targetDirectory, "logo.png"), "existing")

    const sourceBuffer = Buffer.from("new-image")
    const sourcePath = path.join(temp.directory, "source.png")
    fs.writeFileSync(sourcePath, sourceBuffer)

    const result = await exportAssetFiles(
      [{ name: "logo", fileName: "source.png", sourcePath, size: sourceBuffer.length }],
      targetDirectory,
    )

    assert.equal(result.exported, 1)
    assert.equal(fs.readFileSync(path.join(targetDirectory, "logo.png"), "utf8"), "existing")
    assert.equal(fs.readFileSync(path.join(targetDirectory, "logo (2).png"), "utf8"), "new-image")
  } finally {
    temp.cleanup()
  }
})

test("导出集成：单个源文件缺失不中断其余文件，并记录失败原因", async () => {
  const temp = createTemporaryDirectory()
  try {
    const targetDirectory = path.join(temp.directory, "target")
    const goodBuffer = Buffer.from("ok")
    const goodPath = path.join(temp.directory, "good.png")
    fs.writeFileSync(goodPath, goodBuffer)

    const result = await exportAssetFiles(
      [
        { name: "missing", fileName: "missing.png", sourcePath: path.join(temp.directory, "missing.png"), size: 10 },
        { name: "good", fileName: "good.png", sourcePath: goodPath, size: goodBuffer.length },
      ],
      targetDirectory,
    )

    assert.equal(result.exported, 1)
    assert.equal(result.failed.length, 1)
    assert.equal(result.failed[0].name, "missing")
    assert.ok(fs.existsSync(path.join(targetDirectory, "good.png")))
    // 失败文件不应留下半截产物
    assert.ok(!fs.existsSync(path.join(targetDirectory, "missing.png")))
  } finally {
    temp.cleanup()
  }
})

test("并发与部分缺失的同名资产批次保持文件内容、逐批进度和失败计数", async () => {
  for (const batches of [1, 2, 5]) {
    const temp = createTemporaryDirectory()
    try {
      const dest = path.join(temp.directory, "out")
      fs.mkdirSync(dest)
      fs.writeFileSync(path.join(dest, "item.png"), "original")
      await Promise.all(Array.from({ length: batches }, async (_, id) => {
        const data = `asset-${id}`
        const sourcePath = path.join(temp.directory, String(id))
        fs.writeFileSync(sourcePath, data)
        const entry = { name: "item", fileName: "source.png", sourcePath, size: id + 1 }
        let last = 0
        const progress = []
        const result = await exportAssetFiles([entry, { ...entry, sourcePath: sourcePath + "-missing" }], dest,
          (value, total) => progress.push([value, total]))
        assert.equal(result.exported, 1)
        assert.equal(result.failed.length, 1)
        for (const [value, total] of progress) {
          assert.ok(last <= value && value <= total)
          last = value
        }
        assert.equal(last, entry.size * 2)
      }))
      const files = fs.readdirSync(dest)
      assert.deepEqual(files.map(name => fs.readFileSync(path.join(dest, name), "utf8")).sort(),
        ["original", ...Array.from({ length: batches }, (_, i) => `asset-${i}`)].sort())
      assert.equal(fs.readFileSync(path.join(dest, "item.png"), "utf8"), "original")
    } finally { temp.cleanup() }
  }
})
