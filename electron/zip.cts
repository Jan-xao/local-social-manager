/**
 * 多选打包：把若干作品按「作品标题/文件」的目录结构流式写入一个 zip 包（不含日期层级）。
 *
 * 这段逻辑原先是跑在渲染进程里的（依赖 showSaveFilePicker 拿磁盘可写流），
 * 现在平移到主进程：用 dialog.showSaveDialog 拿目标路径 + Node 可写流，
 * 其余规则与网页版完全一致：
 * - 媒体文件本身已是压缩格式，使用 fflate 的 store 模式（零压缩）边读边写，速度最快
 * - 不同日期下的同名作品，目录名统一追加日期后缀去重，仍撞名再用 _2/_3 兜底
 * - onProgress 按「已处理源文件字节」回调，用于界面展示进度百分比
 */

import { app, BrowserWindow, dialog } from "electron"
import { Zip, ZipPassThrough } from "fflate"
import * as fs from "node:fs"
import * as fsp from "node:fs/promises"
import { once } from "node:events"
import * as path from "node:path"
import { assertValidFilePath } from "./security.cjs"

/** 清洗 ZIP 条目单段名称（目录名或文件名），防止路径分隔符与 .. 造成目录穿越 */
export function sanitizeZipEntrySegment(raw: string, fallback: string): string {
  const cleaned = String(raw ?? "")
    // eslint-disable-next-line no-control-regex
    .replace(/[\\/:*?"<>|\u0000-\u001f\u007f]/g, "_")
    .replace(/\.{2,}/g, "_")
    .replace(/^[. ]+|[. ]+$/g, "")
    .trim()
  return cleaned || fallback
}

function uniqueEntryFileName(used: Set<string>, sanitizedName: string): string {
  if (!used.has(sanitizedName.toLowerCase())) {
    used.add(sanitizedName.toLowerCase())
    return sanitizedName
  }
  const ext = path.extname(sanitizedName)
  const stem = ext ? sanitizedName.slice(0, -ext.length) : sanitizedName
  let suffix = 2
  let candidate = `${stem}_(${suffix})${ext}`
  while (used.has(candidate.toLowerCase())) {
    suffix += 1
    candidate = `${stem}_(${suffix})${ext}`
  }
  used.add(candidate.toLowerCase())
  return candidate
}

export interface ZipWorkInput {
  title: string
  dateLabel: string
  files: Array<{ name: string; absolutePath: string; size: number }>
}

export interface ZipResult {
  fileName: string
  fileCount: number
  totalBytes: number
}

export type ZipProgressReporter = (processedBytes: number, totalBytes: number) => void

/**
 * 打包所选作品。用户取消保存时返回 null（由渲染层按「取消」静默处理）。
 */
export async function packageWorksToZip(
  works: ZipWorkInput[],
  onProgress?: ZipProgressReporter,
  parentWindow?: BrowserWindow | null,
  signal?: AbortSignal,
): Promise<ZipResult | null> {
  if (signal?.aborted) {
    const err = new Error("[ABORTED] 已取消打包。")
    err.name = "AbortError"
    throw err
  }
  if (works.length === 0) throw new Error("请先选择要打包的作品。")

  // —— 计算每个作品在 zip 内的顶层目录名 ——
  // 需求：zip 内不要「日期」这一层，结构为「作品标题/文件」。
  // 但不同日期下可能存在同名作品，目录名重复会导致 zip 内路径互相覆盖，需去重：
  // 1) 用清洗后的作品标题作为期望目录名
  const desiredNames = works.map((work, index) => sanitizeZipEntrySegment(work.title, `作品_${index + 1}`))
  // 2) 统计期望名出现次数，同名组内的作品全部追加日期后缀（如 日常_2026-09-10）
  const nameFrequency = new Map<string, number>()
  for (const name of desiredNames) nameFrequency.set(name, (nameFrequency.get(name) ?? 0) + 1)
  // 3) 逐个落定最终目录名；追加日期后若仍撞名（极小概率），再用 _2/_3 序号兜底
  const usedNames = new Set<string>()
  const dirNames = works.map((work, index) => {
    let candidate = desiredNames[index]
    if ((nameFrequency.get(candidate) ?? 0) > 1) {
      const safeDate = sanitizeZipEntrySegment(work.dateLabel, "未标日期")
      candidate = `${candidate}_${safeDate}`
    }
    let unique = candidate
    let suffix = 2
    while (usedNames.has(unique)) unique = `${candidate}_${suffix++}`
    usedNames.add(unique)
    return unique
  })

  // 展开为「zip 内路径 → 源文件」清单：作品目录名/文件名，不含日期文件夹
  const entries: Array<{ name: string; absolutePath: string; size: number }> = []
  works.forEach((work, workIndex) => {
    const dirName = dirNames[workIndex]
    const usedFiles = new Set<string>()
    for (let fileIndex = 0; fileIndex < work.files.length; fileIndex += 1) {
      const file = work.files[fileIndex]
      const safeSourcePath = assertValidFilePath(file.absolutePath, "待打包文件")
      const safeFileName = uniqueEntryFileName(
        usedFiles,
        sanitizeZipEntrySegment(file.name, `file_${fileIndex + 1}`),
      )
      entries.push({ name: `${dirName}/${safeFileName}`, absolutePath: safeSourcePath, size: file.size })
    }
  })
  const totalBytes = entries.reduce((total, entry) => total + entry.size, 0)
  if (entries.length === 0) throw new Error("所选作品没有可打包的文件。")

  // 建议文件名：作品打包_3个作品_2026-09-13.zip（用户可在保存框里再改）
  const suggestedName = `作品打包_${works.length}个作品_${new Date().toISOString().slice(0, 10)}.zip`

  const dialogOptions: Electron.SaveDialogOptions = {
    title: "保存打包文件",
    defaultPath: path.join(app.getPath("downloads"), suggestedName),
    filters: [{ name: "ZIP 压缩包", extensions: ["zip"] }],
    properties: ["createDirectory"],
  }
  const { canceled, filePath } = parentWindow
    ? await dialog.showSaveDialog(parentWindow, dialogOptions)
    : await dialog.showSaveDialog(dialogOptions)
  if (canceled || !filePath) return null
  if (signal?.aborted) {
    const err = new Error("[ABORTED] 已取消打包。")
    err.name = "AbortError"
    throw err
  }

  // 已处理字节数，统一经由 reportProgress 回调给界面更新进度
  let processedBytes = 0
  let lastReportedPercent = -1
  const reportProgress = (final = false) => {
    if (!onProgress) return
    const percent = totalBytes > 0 ? Math.min(100, Math.floor((processedBytes / totalBytes) * 100)) : 100
    // 按整数百分比节流，避免每个分片都触发一次 IPC 通信
    if (final || percent !== lastReportedPercent) {
      lastReportedPercent = percent
      onProgress(processedBytes, totalBytes)
    }
  }

  const output = fs.createWriteStream(filePath)
  // 磁盘写入失败（磁盘满、无权限等）时记录下来，避免在等待背压时永久挂起
  let outputError: Error | null = null
  output.on("error", (error: Error) => { outputError = outputError ?? error })

  // fflate 压缩过程中的错误（读文件失败等）
  let zipError: Error | null = null

  // 背压控制：fflate 的输出回调是同步的，不能在其中 await；
  // 因此在这里同步登记 drain 等待，回到下面的异步读写循环后再 await 它
  let drainPromise: Promise<unknown> | null = null
  const writeChunk = (chunk: Uint8Array) => {
    if (zipError || outputError) return
    processedBytes += chunk.length
    // Buffer.from 会复制一份数据：fflate 可能复用底层缓冲区，直接交给流会有被覆盖的风险
    if (!output.write(Buffer.from(chunk))) {
      if (!drainPromise) {
        // 同时监听 drain 与 error：出错时立刻结束等待，不会死等 drain
        drainPromise = Promise.race([once(output, "drain"), once(output, "error")])
          .finally(() => { drainPromise = null })
      }
    }
    reportProgress()
  }

  // fflate 的 Zip：每个输出分片经由该回调交给磁盘流
  const zip = new Zip((error, chunk, final) => {
    if (error) {
      zipError = zipError ?? error
      return
    }
    writeChunk(chunk)
    if (final) reportProgress(true)
  })

  /** 每写完一块后等待背压释放；期间若磁盘出错则立即抛出 */
  const flushBackpressure = async () => {
    if (drainPromise) await drainPromise
    if (outputError) throw outputError
  }

  const throwIfAborted = () => {
    if (!signal?.aborted) return
    const err = new Error("[ABORTED] 已取消打包。")
    err.name = "AbortError"
    throw err
  }

  let activeSource: fs.ReadStream | null = null
  const onAbort = () => {
    activeSource?.destroy()
  }
  signal?.addEventListener("abort", onAbort, { once: true })

  try {
    reportProgress(true)
    for (const entry of entries) {
      throwIfAborted()
      if (zipError) break
      // store 模式直通流：数据原样进入 zip（不压缩），适合已压缩的图片/视频
      const passthrough = new ZipPassThrough(entry.name)
      zip.add(passthrough)
      // 逐块读取源文件，读一块压一块，内存占用恒定
      const source = fs.createReadStream(entry.absolutePath)
      activeSource = source
      for await (const chunk of source) {
        throwIfAborted()
        passthrough.push(chunk as Uint8Array)
        reportProgress()
        await flushBackpressure()
      }
      activeSource = null
      throwIfAborted()
      // 关键：每个文件读完必须以 final=true 的空块收尾，fflate 才会写入该文件的
      // 数据描述符（CRC/大小）并推进中央目录；缺少这一步 zip.end() 会静默跳过
      // 中央目录，产物只有本地头，系统解压时报「不适当的文件类型或格式」
      passthrough.push(new Uint8Array(0), true)
      reportProgress()
      await flushBackpressure()
    }
    throwIfAborted()
    zip.end()
    await flushBackpressure()
    // 等磁盘流真正落盘结束，确保返回值代表「已写完」
    await new Promise<void>((resolve, reject) => {
      output.once("error", reject)
      output.end(() => resolve())
    })
    if (outputError) throw outputError
  } catch (error) {
    // 读/写中途失败或被取消：销毁流并删掉半截文件（不留残包）
    activeSource?.destroy()
    output.destroy()
    await fsp.rm(filePath, { force: true }).catch(() => undefined)
    throw error
  } finally {
    signal?.removeEventListener("abort", onAbort)
  }

  if (zipError) {
    await fsp.rm(filePath, { force: true }).catch(() => undefined)
    throw zipError
  }

  reportProgress(true)
  return { fileName: path.basename(filePath), fileCount: entries.length, totalBytes }
}
