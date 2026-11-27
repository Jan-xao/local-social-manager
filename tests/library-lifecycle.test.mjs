/**
 * Electron 主进程作品库目录生命周期与迁移集成测试：
 * 1) 日期目录名 / 标题后缀 / 媒体类型解析边界
 * 2) getLibraryStructure 四种目录结构状态识别
 * 3) migrateLibrary 迁移行为、非日期目录保留、冲突跳过及迁移后 scanLibrary 兜底可见性
 * 4) appendLibraryRecord JSONL 追加与自定义 dataDir、writeTextFile 写入元数据
 *
 * 运行：npm run test:electron
 */
import test from "node:test"
import assert from "node:assert/strict"
import { createRequire } from "node:module"
import * as fsp from "node:fs/promises"
import * as os from "node:os"
import * as path from "node:path"

const require = createRequire(import.meta.url)
const {
  LIBRARY_META_FILE,
  appendLibraryRecord,
  displayTitleOfFolderName,
  getLibraryStructure,
  mediaTypeOf,
  migrateLibrary,
  parseDateFolderName,
  scanLibrary,
  writeTextFile,
} = require("../dist-electron/library.cjs")

async function withTempDir(fn) {
  const root = await fsp.mkdtemp(path.join(os.tmpdir(), "lsm-lifecycle-"))
  try {
    await fn(root)
  } finally {
    await fsp.rm(root, { recursive: true, force: true })
  }
}

test("parseDateFolderName / displayTitleOfFolderName / mediaTypeOf 边界解析正确", () => {
  assert.equal(parseDateFolderName("20260909"), "2026-09-09")
  assert.equal(parseDateFolderName("2026年9月9日"), "2026-09-09")
  assert.equal(parseDateFolderName("2026.09.09"), "2026-09-09")
  assert.equal(parseDateFolderName("9月9日", 2025), "2025-09-09")
  assert.equal(parseDateFolderName("9-9", 2024), "2024-09-09")
  assert.equal(parseDateFolderName("2026-02-30"), null)
  assert.equal(parseDateFolderName("2026-13-01"), null)
  assert.equal(parseDateFolderName("我的日记"), null)

  assert.equal(displayTitleOfFolderName("日常vlog__20260914-153012"), "日常vlog")
  assert.equal(displayTitleOfFolderName("日常vlog__20260914-153012_2"), "日常vlog")
  assert.equal(displayTitleOfFolderName("__20260914-120000"), "__20260914-120000")
  assert.equal(displayTitleOfFolderName("纯手工命名"), "纯手工命名")

  assert.equal(mediaTypeOf("cover.avif"), "image")
  assert.equal(mediaTypeOf("clip.MOV"), "video")
  assert.equal(mediaTypeOf("caption.txt"), "text")
  assert.equal(mediaTypeOf("README.md"), null)
})

test("getLibraryStructure 准确识别 empty / legacy / 无元信息 works / 有元信息与残留目录", async () => {
  await withTempDir(async (root) => {
    // 1. 空目录
    const emptyInfo = await getLibraryStructure(root)
    assert.deepEqual(emptyInfo, {
      structure: "empty",
      worksDir: "",
      dataDir: "data",
      dateFolderCount: 0,
    })

    // 2. 根目录存在日期文件夹 -> legacy
    await fsp.mkdir(path.join(root, "2026-09-09"))
    await fsp.mkdir(path.join(root, "2026年9月10日"))
    await fsp.mkdir(path.join(root, "个人备忘"))
    const legacyInfo = await getLibraryStructure(root)
    assert.deepEqual(legacyInfo, {
      structure: "legacy",
      worksDir: "",
      dataDir: "data",
      dateFolderCount: 2,
    })

    // 3. 仅有 works/ 目录但无 .library.json -> organized
    await fsp.mkdir(path.join(root, "works"))
    const worksOnlyInfo = await getLibraryStructure(root)
    assert.deepEqual(worksOnlyInfo, {
      structure: "organized",
      worksDir: "works",
      dataDir: "data",
      dateFolderCount: 2,
    })

    // 4. 存在自定义 .library.json 与根目录残留日期目录
    await fsp.writeFile(
      path.join(root, LIBRARY_META_FILE),
      JSON.stringify({
        kind: "local-social-manager-library",
        version: 2,
        worksDir: "custom-works",
        dataDir: "custom-data",
        createdAt: 1000,
      }),
      "utf8",
    )
    const customMetaInfo = await getLibraryStructure(root)
    assert.deepEqual(customMetaInfo, {
      structure: "organized",
      worksDir: "custom-works",
      dataDir: "custom-data",
      dateFolderCount: 2,
    })
  })
})

test("migrateLibrary 迁移日期目录、保留非日期目录、跳过冲突并在迁移后保持全量可扫描", async () => {
  await withTempDir(async (root) => {
    // 准备旧结构两个日期目录 + 一个用户普通目录
    const workA = path.join(root, "2026-09-09", "探店__20260909-100000")
    await fsp.mkdir(workA, { recursive: true })
    await fsp.writeFile(path.join(workA, "1.png"), "img-a")

    const conflictLegacyWork = path.join(root, "2026-09-10", "残留作品")
    await fsp.mkdir(conflictLegacyWork, { recursive: true })
    await fsp.writeFile(path.join(conflictLegacyWork, "legacy.txt"), "legacy-content")

    await fsp.mkdir(path.join(root, "个人笔记"), { recursive: true })
    await fsp.writeFile(path.join(root, "个人笔记", "todo.txt"), "keep me")

    // works/2026-09-10 已存在，制造同名冲突
    const conflictTargetWork = path.join(root, "works", "2026-09-10", "目标作品")
    await fsp.mkdir(conflictTargetWork, { recursive: true })
    await fsp.writeFile(path.join(conflictTargetWork, "existing.txt"), "existing-target")

    const result = await migrateLibrary(root)
    assert.equal(result.moved, 1)
    assert.deepEqual(result.failed, ["2026-09-10"])
    assert.equal(result.worksDir, "works")
    assert.equal(result.dataDir, "data")

    // 验证日期目录已移入 works/，目标冲突文件未被覆盖，非日期目录原地保留
    assert.equal(await fsp.readFile(path.join(root, "works", "2026-09-09", "探店__20260909-100000", "1.png"), "utf8"), "img-a")
    assert.equal(await fsp.readFile(path.join(conflictTargetWork, "existing.txt"), "utf8"), "existing-target")
    assert.equal(await fsp.readFile(path.join(root, "个人笔记", "todo.txt"), "utf8"), "keep me")

    // 元信息与 records 目录创建完毕
    const meta = JSON.parse(await fsp.readFile(path.join(root, LIBRARY_META_FILE), "utf8"))
    assert.equal(meta.kind, "local-social-manager-library")
    assert.equal((await fsp.stat(path.join(root, "data", "records"))).isDirectory(), true)

    // scanLibrary 能同时扫描 works/ 下作品和根目录冲突残留作品，且不会把 works/data/个人笔记 当成作品
    const scanned = await scanLibrary(root)
    const titles = scanned.map((item) => item.title).sort()
    assert.deepEqual(titles, ["探店", "残留作品", "目标作品"])
  })
})

test("appendLibraryRecord 顺序追加 JSONL（含自定义 dataDir）且 writeTextFile 返回准确元数据", async () => {
  await withTempDir(async (root) => {
    await fsp.writeFile(
      path.join(root, LIBRARY_META_FILE),
      JSON.stringify({
        kind: "local-social-manager-library",
        version: 2,
        worksDir: "works",
        dataDir: "store-data",
        createdAt: 123,
      }),
      "utf8",
    )

    await appendLibraryRecord(root, "create-work", { title: "第一篇" })
    await appendLibraryRecord(root, "delete-work", { title: "第二篇" })

    const recordsDir = path.join(root, "store-data", "records")
    const files = await fsp.readdir(recordsDir)
    assert.equal(files.length, 1)
    assert.match(files[0], /^\d{4}-\d{2}\.jsonl$/)

    const lines = (await fsp.readFile(path.join(recordsDir, files[0]), "utf8")).trim().split("\n")
    assert.equal(lines.length, 2)
    const parsed = lines.map((line) => JSON.parse(line))
    assert.equal(parsed[0].action, "create-work")
    assert.deepEqual(parsed[0].detail, { title: "第一篇" })
    assert.equal(parsed[1].action, "delete-work")
    assert.deepEqual(parsed[1].detail, { title: "第二篇" })

    const txtPath = path.join(root, "文案.txt")
    const content = "你好，本地作品库"
    const written = await writeTextFile(txtPath, content)
    assert.equal(written.size, Buffer.byteLength(content, "utf8"))
    assert.ok(written.modified > 0)
    assert.equal(await fsp.readFile(txtPath, "utf8"), content)
  })
})
