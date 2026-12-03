// node benchmarks/workflows.mjs [baseline directory with compiled dist-electron]
import assert from "node:assert/strict"
import { createHash, randomBytes } from "node:crypto"
import { createReadStream } from "node:fs"
import * as fs from "node:fs/promises"
import { createRequire } from "node:module"
import { tmpdir } from "node:os"
import path from "node:path"
import { isDeepStrictEqual } from "node:util"
import { performance } from "node:perf_hooks"
import { fileURLToPath, pathToFileURL } from "node:url"

const project = fileURLToPath(new URL("../", import.meta.url))
const roots = process.argv[2] ? [path.resolve(process.argv[2]), project] : [project]
const samples = 9
const scratch = await fs.mkdtemp(path.join(tmpdir(), "lsm-bench-"))

async function measure(label, operations, iterations = 1) {
  const timings = operations.map(() => [])
  // 两轮热身。轮换先后顺序，原始数据构造、断言和清理都在计时外。
  for (let round = 0; round < samples + 2; round++) {
    for (let offset = 0; offset < operations.length; offset++) {
      const i = (round + offset) % operations.length
      const start = performance.now()
      for (let j = 0; j < iterations; j++) await operations[i]()
      if (round >= 2) timings[i].push((performance.now() - start) / iterations)
    }
  }
  const medians = timings.map(values => values.sort((a, b) => a - b)[Math.floor(samples / 2)])
  console.log(label, medians.map(ms => ms.toFixed(4) + " ms").join(" → "),
    medians.length === 2 ? (medians[0] / medians[1]).toFixed(1) + "×" : "")
}

try {
  const versions = await Promise.all(roots.map(async root => ({
    ...await import(pathToFileURL(path.join(root, "src/components/watermark-editor/math.ts"))),
    ...createRequire(import.meta.url)(path.join(root, "dist-electron/library.cjs")),
    ...createRequire(import.meta.url)(path.join(root, "dist-electron/pdf-engine.cjs")),
  })))
  for (const size of [24, 512, 5000]) {
    const elements = Array.from({ length: size }, (_, i) => ({ id: "layer-" + i, groupId: "g-" + Math.floor(i / 4) }))
    const ids = elements.map(e => e.id)
    for (const v of versions) assert.deepEqual(v.normalizeSelection(ids, elements), ids)
    await measure("全选 / " + size + " 个图层", versions.map(v => () => v.normalizeSelection(ids, elements)),
      size === 24 ? 1000 : size === 512 ? 10 : 1)
  }

  const scanRoot = path.join(scratch, "scan")
  const imagePaths = []
  // 固定的 1×1 RGB PNG 用于隔离分页、资源复用及对象写出的成本。
  const png = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNgYGAAAAAEAAH2FzhVAAAAAElFTkSuQmCC", "base64")
  for (let i = 0; i < 60; i++) {
    const folder = path.join(scanRoot, "works", "2026-12-0" + (i % 5 + 1), "作品" + i)
    await fs.mkdir(folder, { recursive: true })
    await fs.writeFile(path.join(folder, "文案.txt"), "测试正文 " + i)
    const absolutePath = path.join(folder, "0.png")
    await fs.writeFile(absolutePath, png)
    imagePaths.push(absolutePath)
  }
  const scans = versions.map(v => () => v.scanLibrary(scanRoot))
  const reference = await scans[0]()
  assert.equal(reference.length, 60)
  for (const scan of scans) assert.ok(isDeepStrictEqual(await scan(), reference))
  await measure("扫描 / 60 个作品、120 个文件", scans)
  const work = { title: "分页", dateLabel: "", images: Array.from({ length: 12 }, (_, i) =>
    ({ name: "0.png", absolutePath: imagePaths[i % 3] })) }
  const exports = versions.map(v => () => v.generateWorkPdfBuffer(work, { enabled: false, elements: [], exportQuality: 100 }))
  for (const render of exports) {
    const pdf = await render()
    assert.equal(pdf.subarray(0, 8).toString(), "%PDF-1.7")
    assert.equal((pdf.toString("latin1").match(/\/Subtype \/Image\b/g) ?? []).length, 3)
  }
  await measure("导出 / 12 页微型 PNG，无水印", exports)

  for (const mebibytes of [1, 64, 256]) {
    const video = randomBytes(mebibytes * 1024 * 1024)
    const expectedHash = createHash("sha256").update(video).digest("hex")
    const fixtures = await Promise.all(versions.map(async (v, i) => {
      const rootPath = path.join(scratch, String(mebibytes), String(i))
      const dateKey = "2026-12-01"
      const title = "benchmark"
      const workAbsPath = path.join(rootPath, "works", dateKey, title)
      await fs.mkdir(workAbsPath, { recursive: true })
      const absolutePath = path.join(workAbsPath, "0.mp4")
      const textPath = path.join(workAbsPath, "文案.txt")
      await fs.writeFile(absolutePath, video)
      await fs.writeFile(textPath, "initial")
      let count = 0
      const save = () => v.saveWorkDraft({
        rootPath, workAbsPath, directoryName: title, currentTitle: title, title,
        currentDateKey: dateKey, dateKey, media: [{ name: "0.mp4", absolutePath }],
        textUpdates: [{ absolutePath: textPath, text: String(++count) }],
      })
      return { save, absolutePath, textPath }
    }))
    await measure(`保存文案 / 保留 ${mebibytes} MiB 视频`, fixtures.map(f => f.save))
    for (const f of fixtures) {
      assert.equal(await fs.readFile(f.textPath, "utf8"), String(samples + 2))
      const hash = createHash("sha256")
      for await (const chunk of createReadStream(f.absolutePath)) hash.update(chunk)
      assert.equal(hash.digest("hex"), expectedHash)
    }
  }
} finally {
  await fs.rm(scratch, { recursive: true, force: true })
}
