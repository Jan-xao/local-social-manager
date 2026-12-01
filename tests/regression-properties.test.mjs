import test from "node:test"
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { createRequire } from "node:module"
import * as fs from "node:fs/promises"
import { tmpdir } from "node:os"
import path from "node:path"
import { normalizeSelection, wrapRotation } from "../src/components/watermark-editor/math.ts"
import { normalizeTextDraftValue, countTextLines, computeTextPlacement, hasSavableText } from "../src/lib/text-editing.ts"

const require = createRequire(import.meta.url)
const assets = require("../dist-electron/asset-utils.cjs")
const { computeImageBox } = require("../dist-electron/geometry.cjs")
const { saveWorkDraft } = require("../dist-electron/library.cjs")
const { createConcurrencyLimiter, ByteLruCache, parseThumbnailWidth } = require("../dist-electron/concurrency.cjs")
const { computeNextRecentStateAfterRemove } = require("../dist-electron/store.cjs")

// 每个属性从同一可复现种子开始，断言失败时打印重放所需的用例编号。
function forCases(check, count = 400) {
  let state = 20261202
  const int = limit => {
    state = (Math.imul(1664525, state) + 1013904223) >>> 0
    return Math.floor(state / 2 ** 32 * limit)
  }
  for (let i = 0; i < count; i++) {
    try { check(int) } catch (error) {
      throw new Error(`seed=20261202 case=${i}`, { cause: error })
    }
  }
}

test("选区保持首选顺序，整组展开，去掉无效和重复选择", () => {
  forCases(int => {
    const elements = Array.from({ length: int(35) }, (_, i) => ({ id: String(i), groupId: int(3) ? String(int(7)) : undefined }))
    const ids = Array.from({ length: int(50) }, () => String(int(elements.length + 3)))
    const expected = ids.flatMap(id => {
      const hit = elements.find(e => e.id === id)
      return !hit ? [] : [id, ...elements.filter(e => hit.groupId && e.groupId === hit.groupId).map(e => e.id)]
    })
    const actual = normalizeSelection(ids, elements)
    assert.deepEqual(actual, [...new Set(expected)])
    assert.deepEqual(normalizeSelection(actual, elements), actual)
  })
})

test("角度在有限步内归一化，保持方向、边界符号与幂等性", () => {
  const values = [-540, -360, -180, -0, 0, 180, 360, 540]
  forCases(int => values.push((int(1000000) - 500000) / 8))
  for (const angle of values) {
    const result = wrapRotation(angle)
    assert.ok(result >= -180 && result <= 180)
    assert.equal((angle % 360 - result) % 360 === 0, true)
    assert.equal(wrapRotation(result), result)
    if (Math.abs(angle % 360) === 180) assert.equal(Math.sign(result), Math.sign(angle))
  }
  // 旧算法在大数上无法推进，子进程超时使回归成为明确失败。
  const moduleUrl = new URL("../src/components/watermark-editor/math.ts", import.meta.url).href
  const probe = spawnSync(process.execPath, ["--input-type=module", "-e", `
    import { wrapRotation } from ${JSON.stringify(moduleUrl)}
    import assert from "node:assert/strict"
    for (const value of [Infinity, -Infinity, NaN]) assert.equal(wrapRotation(value), 0)
    for (const value of [Number.MAX_VALUE, -Number.MAX_VALUE]) {
      const result = wrapRotation(value)
      assert.ok(Math.abs(result) <= 180 && (value % 360 - result) % 360 === 0)
    }
  `], { timeout: 3000, encoding: "utf8" })
  assert.ifError(probe.error)
  assert.equal(probe.status, 0, probe.stderr)
})

test("标签补丁保持规范顺序和数量上限，重复保存不改变元数据", () => {
  const { normalizeTagList, normalizeCategory, applyTagPatch, sanitizeExportBaseName } = assets
  const full = Array.from({ length: 10 }, (_, i) => String(i))
  assert.deepEqual(applyTagPatch(full, { addTags: ["new"] }), full)
  forCases(int => {
    const tag = () => ["# #", "  #", ""][int(3)] + "x".repeat(int(28)) + [" end", "", " "][int(3)]
    const list = () => Array.from({ length: int(25) }, tag)
    const current = list(), addTags = list(), removeTags = list()
    const canonical = normalizeTagList(current)
    assert.deepEqual(normalizeTagList(canonical), canonical)
    assert.ok(canonical.every(t => t === t.trim() && !t.startsWith("#") && t.length <= 20))
    const removed = normalizeTagList(removeTags)
    const expected = [...new Set([...canonical.filter(t => !removed.includes(t)), ...normalizeTagList(addTags)])].slice(0, 10)
    assert.deepEqual(applyTagPatch(current, { addTags, removeTags }), expected)
    assert.deepEqual(applyTagPatch(current, { addTags, removeTags, setTags: current }), canonical)
    const category = normalizeCategory(tag())
    assert.equal(normalizeCategory(category), category)
    const name = sanitizeExportBaseName(" a/b" + "x".repeat(int(91)) + ".  .end  ")
    assert.equal(sanitizeExportBaseName(name), name)
    assert.ok(name.length <= 80 && !/[.\s]$/.test(name))
  })
})

test("底图 contain 保留宽高比、贴合至少一边，缩放和偏移后的中心正确", () => {
  forCases(int => {
    const input = { pageWidth: 1 + int(4000), pageHeight: 1 + int(4000), imageWidth: 1 + int(8000),
      imageHeight: 1 + int(8000), scale: (1 + int(8)) / 2, offsetXPercent: int(201) - 100, offsetYPercent: int(201) - 100 }
    const box = computeImageBox(input)
    const close = (x, y) => assert.ok(Math.abs(x-y) < 1e-9 * Math.max(1, Math.abs(y)), JSON.stringify(input))
    close(Math.max(box.widthPercent, box.heightPercent), 100 * input.scale)
    close(box.widthPercent * input.pageWidth / (box.heightPercent * input.pageHeight), input.imageWidth / input.imageHeight)
    close(box.leftPercent + box.widthPercent / 2, 50 + input.offsetXPercent)
    close(box.topPercent + box.heightPercent / 2, 50 + input.offsetYPercent)
  })
})

test("任意行的编辑保留换行与内部空白；落笔反算回点击位置", () => {
  forCases(int => {
    const lines = Array.from({ length: 1 + int(16) }, () => ["", "  ", "  a b", "你好\t", "🙂"][int(5)])
    const raw = lines.join(int(2) ? "\n" : "\r\n")
    const normalized = normalizeTextDraftValue(raw)
    assert.equal(countTextLines(normalized), lines.length)
    assert.equal(normalizeTextDraftValue(normalized), normalized)
    assert.equal(hasSavableText(normalized), lines.some(s => s.trim().length > 0))
    assert.equal(normalized, raw.slice(0, raw.length - (raw.match(/[ \t]+$/)?.[0].length ?? 0)))
    const input = { clickX: int(400), clickY: int(400), textWidth: 1 + int(180), textHeight: 18 * lines.length,
      pageWidth: 100 + int(1200), pageHeight: 100 + int(1600) }
    const p = computeTextPlacement(input)
    for (const [pct, size, textSize, click] of [[p.xPercent, input.pageWidth, input.textWidth, input.clickX],
      [p.yPercent, input.pageHeight, input.textHeight, input.clickY]]) {
      assert.ok(Math.abs(pct * size / 100 - textSize / 2 - click) <= size * 0.00000051)
    }
  })
})

test("缩略图 LRU 对任意读写轨迹保持字节数、条目上限及淘汰顺序", () => {
  forCases(int => {
    const capacity = 1 + int(6), budget = 1 + int(30), model = []
    const cache = new ByteLruCache(capacity, budget)
    const bytes = () => model.reduce((sum, entry) => sum + entry.size, 0)
    for (let i = 0; i < 60; i++) {
      const key = String(int(9)), at = model.findIndex(e => e.key === key)
      if (int(3)) {
        const size = int(35)
        assert.equal(cache.set(key, { byteLength: size }), size > 0 && size <= budget)
        if (size > 0 && size <= budget) {
          if (at >= 0) model.splice(at, 1)
          model.push({ key, size })
          while (model.length > capacity || bytes() > budget) model.shift()
        }
      } else {
        assert.equal(cache.get(key)?.byteLength, model[at]?.size)
        if (at >= 0) model.push(...model.splice(at, 1))
      }
      assert.equal(cache.size, model.length)
      assert.equal(cache.bytes, bytes())
    }
    const width = parseThumbnailWidth(String(1 + int(5000)))
    assert.ok(width >= 64 && width <= 1600 && width % 32 === 0)
    assert.equal(parseThumbnailWidth(String(width)), width)
  }, 120)
})

test("最近目录删除后维持时间顺序与有效的选中项", () => {
  forCases(int => {
    const dirs = Array.from({ length: 1 + int(10) }, (_, i) => ({ id: String(i), selectedAt: int(30) }))
    const last = dirs[int(dirs.length)].id, remove = String(int(dirs.length + 1))
    const next = computeNextRecentStateAfterRemove(dirs, last, remove)
    const expected = dirs.filter(d => d.id !== remove).sort((a, b) => b.selectedAt - a.selectedAt)
    assert.deepEqual(next.directories, expected)
    assert.equal(next.lastId, last === remove ? expected[0]?.id ?? "" : last)
  })
})

test("槽位交接期间提交任务仍保持 FIFO 与并发上限，成功和失败都释放槽位", async () => {
  for (const cap of [1, 2, 3, 7]) for (const fail of [false, true]) {
    const limit = createConcurrencyLimiter(cap)
    const started = [], gates = []
    let running = 0, peak = 0
    function submit(id) {
      return limit(() => {
        started.push(id)
        peak = Math.max(peak, ++running)
        return new Promise((resolve, reject) => {
          gates[id] = () => {
            --running
            if (fail && id % 2 === 0) reject(new Error("fixture"))
            else resolve(id)
          }
        })
      }).catch(err => err.message)
    }
    const pending = Array.from({ length: cap + 1 }, (_, i) => submit(i))
    gates[0]()
    // release 的微任务先运行；排队任务的 continuation 此时在本微任务后面。
    await Promise.resolve()
    pending.push(submit(cap + 1))
    for (let i = 1; i < pending.length; i++) {
      await new Promise(resolve => setImmediate(resolve))
      assert.equal(typeof gates[i], "function")
      gates[i]()
    }
    const results = await Promise.all(pending)
    assert.deepEqual(started, pending.map((_, i) => i))
    assert.deepEqual(results, pending.map((_, i) => fail && i % 2 === 0 ? "fixture" : i))
    assert.equal(peak, cap)
  }
})

test("多文件保存失败时保留原字节与同名子目录媒体，并撤销已创建的文本", async () => {
  const rootPath = await fs.mkdtemp(path.join(tmpdir(), "draft-property-"))
  try {
    for (const nested of [false, true]) for (const failAt of [0, 1, 2, 3]) {
      const title = `fixture-${nested}-${failAt}`, dateKey = "2026-11-01"
      const workAbsPath = path.join(rootPath, "works", dateKey, title)
      const file = name => path.join(workAbsPath, name)
      await fs.mkdir(file("blocked.txt"), { recursive: true })
      await fs.writeFile(file("0.jpg"), "original-0")
      await fs.writeFile(file("a.txt"), "original-a")
      if (nested) {
        await fs.mkdir(file("sub"))
        await fs.writeFile(file("sub/0.jpg"), "original-sub")
      }
      const updates = ["a.txt", "new.txt", "a.txt"].slice(0, failAt)
      updates.push("blocked.txt")
      await assert.rejects(saveWorkDraft({ rootPath, workAbsPath, title, directoryName: title, currentTitle: title,
        dateKey, currentDateKey: dateKey, media: [{ name: "0.jpg", absolutePath: file(nested ? "sub/0.jpg" : "0.jpg") }],
        textUpdates: updates.map((name, i) => ({ absolutePath: file(name), text: String(i) })) }))
      assert.equal(await fs.readFile(file("a.txt"), "utf8"), "original-a")
      assert.equal(await fs.readFile(file("0.jpg"), "utf8"), "original-0")
      if (nested) assert.equal(await fs.readFile(file("sub/0.jpg"), "utf8"), "original-sub")
      assert.deepEqual((await fs.readdir(workAbsPath)).sort(), ["0.jpg", "a.txt", "blocked.txt", ...(nested ? ["sub"] : [])])
    }
    assert.deepEqual(await fs.readdir(rootPath), ["works"])
  } finally { await fs.rm(rootPath, { recursive: true, force: true }) }
})

test("媒体不动时只写文案；重排、重复来源、删减、连续保存均按草稿落盘", async () => {
  const rootPath = await fs.mkdtemp(path.join(tmpdir(), "draft-order-"))
  try {
    for (const order of [[0, 1], [1, 0], [1], [0, 0], []]) {
      const dateKey = "2026-12-01", title = "order-" + order.join("-")
      const workAbsPath = path.join(rootPath, dateKey, title)
      await fs.mkdir(workAbsPath, { recursive: true })
      const file = name => path.join(workAbsPath, name)
      for (const i of [0, 1]) await fs.writeFile(file(i + ".jpg"), String(i))
      const before = await fs.stat(file("0.jpg"))
      const payload = { rootPath, workAbsPath, title, directoryName: title, currentTitle: title, dateKey, currentDateKey: dateKey,
        media: order.map(i => ({ name: i + ".jpg", absolutePath: file(i + ".jpg") })),
        textUpdates: [{ absolutePath: file("note.txt"), text: "saved" }] }
      await saveWorkDraft(payload)
      assert.deepEqual((await fs.readdir(workAbsPath)).sort(), [...order.map((_, i) => i + ".jpg"), "note.txt"])
      for (const [i, original] of order.entries()) assert.equal(await fs.readFile(file(i + ".jpg"), "utf8"), String(original))
      if (order.join() === "0,1") {
        assert.equal((await fs.stat(file("0.jpg"))).ino, before.ino)
        await fs.mkdir(file("dir.txt"))
        const bad = { ...payload, textUpdates: [
          { absolutePath: file("note.txt"), text: "bad" }, { absolutePath: file("dir.txt"), text: "fail" }] }
        const good = { ...payload, textUpdates: [{ absolutePath: file("note.txt"), text: "good" }] }
        const both = await Promise.allSettled([saveWorkDraft(bad), saveWorkDraft(good)])
        assert.deepEqual(both.map(r => r.status), ["rejected", "fulfilled"])
        assert.equal(await fs.readFile(file("note.txt"), "utf8"), "good")
      }
    }
  } finally { await fs.rm(rootPath, { recursive: true, force: true }) }
})

test("ZIP 普通标题和空名称清洗后始终为非空单段；同名资产文件依次获得唯一名称", () => {
  const { sanitizeZipEntrySegment } = require("../dist-electron/zip.cjs")
  forCases(int => {
    const parts = ["中文", "A", ".", " ", "?", "#", "🙂", "-", ":", "/", "B"]
    const raw = Array.from({ length: int(45) }, () => parts[int(parts.length)]).join("")
    const segment = sanitizeZipEntrySegment(raw, "作品")
    assert.ok(segment.length > 0 && !/[\\/:*?"<>|]/.test(segment) && !segment.includes(".."))
    assert.equal(sanitizeZipEntrySegment(segment, "作品"), segment)
    const used = new Set()
    for (let i = 0; i < 1 + raw.length; i++) {
      const stem = int(2) ? "Logo" : "logo"
      const name = assets.resolveUniqueFileName(used, stem, "png")
      assert.equal(name, i ? `${stem} (${i + 1}).png` : stem + ".png")
      assert.equal(used.size, i + 1)
    }
  })
})

test("旧版文字样式覆盖所有装饰组合，并将生成的字重规范为合法档位", () => {
  const { buildTextInlineStyle } = require("../dist-electron/text-style.cjs")
  forCases(int => {
    const weight = int(2401) - 900, underline = !!int(2), strike = !!int(2), italic = !!int(2)
    const style = buildTextInlineStyle({ fontWeight: weight, underline, strike, italic })
    const fields = Object.fromEntries(style.split(";").map(s => s.split(":")))
    assert.equal(Number(fields["font-weight"]), Math.min(900, Math.max(100, Math.round(weight / 100) * 100)))
    assert.equal(fields["font-style"], italic ? "italic" : "normal")
    assert.equal(fields["text-decoration-line"], [underline && "underline", strike && "line-through"].filter(Boolean).join(" ") || undefined)
  })
})
