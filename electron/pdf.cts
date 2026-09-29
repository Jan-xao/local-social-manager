/**
 * 作品导出 PDF（Electron 主进程对话框与文件落盘封装）。
 *
 * 底层已升级为原生 PDF 1.7 二进制直装引擎（electron/pdf-engine.cts），
 * 并通过 worker_threads（electron/pdf-worker.cts）在独立后台线程执行生成，
 * 支持单份与批量复用缓存、单作品容错及 AbortSignal 中途取消。
 */

import { app, BrowserWindow, dialog } from "electron"
import * as fsp from "node:fs/promises"
import * as path from "node:path"
import { Worker } from "node:worker_threads"

/** 单个水印元素的变换参数（与渲染层 src/types/desktop.d.ts 保持一致） */
export interface PdfWatermarkElement {
  id: string
  scope?: "all" | "pages"
  pagePaths?: string[]
  type: "text" | "image" | "shape" | "draw"
  shapeKind?: "rect" | "line" | "arrow" | "ellipse"
  points?: Array<{ x: number; y: number }>
  aspect?: number
  strokeColor?: string
  strokeWidth?: number
  text: string
  fontFamily?: string
  fontWeight?: number
  italic?: boolean
  underline?: boolean
  strike?: boolean
  color?: string
  align?: "left" | "center" | "right"
  imagePath: string
  opacity: number
  sizePercent: number
  scaleX: number
  scaleY: number
  xPercent: number
  yPercent: number
  rotation: number
  flipX?: boolean
  flipY?: boolean
  tile: boolean
  tileGap: number
  tileOffsets?: Array<{ xPercent: number; yPercent: number }>
  lockAspect: boolean
  textCase?: "none" | "upper"
  lineHeight?: number
  letterSpacing?: number
  dashStyle?: "solid" | "dashed" | "dotted" | "dotted-large"
  cornerRadius?: number
  fillColor?: string
}

/**
 * 水印设置（由渲染层的设置弹窗产出，localStorage 持久化）。
 */
export interface PdfWatermarkSettings {
  enabled: boolean
  elements: PdfWatermarkElement[]
  pageWidthInch: number
  pageHeightInch: number
  imageScale: number
  imageOffsetXPercent: number
  imageOffsetYPercent: number
  exportQuality: number
}

/** 单个作品的导出输入：只含图片，标题用于文件名 */
export interface PdfWorkInput {
  title: string
  dateLabel: string
  images: Array<{ name: string; absolutePath: string }>
}

/** 单个作品导出结果 */
export interface PdfExportResult {
  fileName: string
  filePath: string
  pageCount: number
  totalBytes: number
}

/** 批量导出失败项 */
export interface PdfBatchFailure {
  title: string
  reason: string
}

/** 批量导出结果 */
export interface PdfBatchExportResult {
  directory: string
  fileCount: number
  pageCount: number
  failed: PdfBatchFailure[]
}

/** 批量导出进度回调：processed 为已完成数量（含当前项），title 为正在处理的作品名 */
export type PdfProgressReporter = (processed: number, total: number, title: string) => void

/** 创建统一带 [ABORTED] 标识的取消错误，便于跨越 Electron IPC 后仍被前端准确识别 */
export function createAbortError(message = "操作已取消"): Error {
  const error = new Error(`[ABORTED] ${message}`)
  error.name = "AbortError"
  return error
}

export function isAbortError(error: unknown): boolean {
  if (!(error instanceof Error)) return false
  return error.name === "AbortError" || error.message.startsWith("[ABORTED]")
}

/**
 * 文件名清洗：去掉 Windows/macOS 不允许的字符，压缩连续空白，去掉首尾的点和空格。
 * 结果为空时回退为「作品」，保证一定能落盘。
 */
function sanitizeFileName(title: string) {
  const cleaned = title
    // eslint-disable-next-line no-control-regex
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^[. ]+|[. ]+$/g, "")
  return cleaned || "作品"
}

/** 在指定目录内为作品挑一个不冲突的文件名：同名时依次追加 (2)、(3)… */
function uniquePdfFileName(usedNames: Set<string>, title: string) {
  const base = sanitizeFileName(title).slice(0, 80)
  let fileName = `${base}.pdf`
  let suffix = 2
  while (usedNames.has(fileName.toLowerCase())) {
    fileName = `${base} (${suffix++}).pdf`
  }
  usedNames.add(fileName.toLowerCase())
  return fileName
}

interface PdfWorkerResponse {
  id: number
  ok: boolean
  buffer?: Uint8Array
  error?: string
}

/** 管理单个 PDF Worker 线程会话：支持单份/批量复用缓存及即时 terminate 取消 */
export class PdfWorkerSession {
  private worker: Worker | null = null
  private nextId = 1
  private disposed = false
  private readonly pending = new Map<
    number,
    { resolve: (buf: Buffer) => void; reject: (err: Error) => void }
  >()

  private ensureWorker(): Worker {
    if (this.worker) return this.worker
    const worker = new Worker(path.join(__dirname, "pdf-worker.cjs"))
    worker.on("message", (message: PdfWorkerResponse) => {
      const task = this.pending.get(message.id)
      if (!task) return
      this.pending.delete(message.id)
      if (message.ok && message.buffer) {
        task.resolve(
          Buffer.from(message.buffer.buffer, message.buffer.byteOffset, message.buffer.byteLength),
        )
      } else {
        task.reject(new Error(message.error || "PDF 生成失败"))
      }
    })
    worker.on("error", (error) => {
      this.rejectAll(error instanceof Error ? error : new Error(String(error)))
    })
    worker.on("exit", (code) => {
      if (this.pending.size > 0) {
        this.rejectAll(new Error(`PDF 工作线程异常退出（code ${code}）`))
      }
      if (this.worker === worker) this.worker = null
    })
    this.worker = worker
    return worker
  }

  private rejectAll(error: Error) {
    for (const task of this.pending.values()) {
      task.reject(error)
    }
    this.pending.clear()
  }

  generate(work: PdfWorkInput, settings: PdfWatermarkSettings, signal?: AbortSignal): Promise<Buffer> {
    if (this.disposed || signal?.aborted) {
      return Promise.reject(createAbortError("已取消 PDF 导出。"))
    }
    const worker = this.ensureWorker()
    const id = this.nextId++
    return new Promise<Buffer>((resolve, reject) => {
      const onAbort = () => {
        if (!this.pending.delete(id)) return
        signal?.removeEventListener("abort", onAbort)
        void this.dispose(true)
        reject(createAbortError("已取消 PDF 导出。"))
      }
      signal?.addEventListener("abort", onAbort, { once: true })

      this.pending.set(id, {
        resolve: (buf) => {
          signal?.removeEventListener("abort", onAbort)
          resolve(buf)
        },
        reject: (err) => {
          signal?.removeEventListener("abort", onAbort)
          reject(err)
        },
      })

      worker.postMessage({ id, type: "generate", work, settings })
    })
  }

  async dispose(aborted = false): Promise<void> {
    this.disposed = true
    if (aborted && this.pending.size > 0) {
      this.rejectAll(createAbortError("已取消 PDF 导出。"))
    }
    const active = this.worker
    this.worker = null
    if (active) {
      await active.terminate().catch(() => undefined)
    }
  }
}

async function writeFileAtomically(filePath: string, data: Buffer, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) throw createAbortError("已取消 PDF 导出。")
  const tmpPath = `${filePath}.tmp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
  try {
    await fsp.writeFile(tmpPath, data)
    if (signal?.aborted) throw createAbortError("已取消 PDF 导出。")
    await fsp.rename(tmpPath, filePath)
  } catch (error) {
    await fsp.rm(tmpPath, { force: true }).catch(() => undefined)
    throw error
  }
}

/**
 * 导出单个作品：弹保存框 → Worker 线程组装 PDF → 原子写入磁盘。
 * 用户在保存框点取消时返回 null；任务进行中触发 signal 中止时抛出 AbortError。
 */
export async function exportWorkToPdf(
  work: PdfWorkInput,
  settings: PdfWatermarkSettings,
  parentWindow?: BrowserWindow | null,
  signal?: AbortSignal,
): Promise<PdfExportResult | null> {
  if (work.images.length === 0) throw new Error("该作品没有图片，无法导出 PDF。")

  const defaultName = `${sanitizeFileName(work.title)}.pdf`
  const dialogOptions: Electron.SaveDialogOptions = {
    title: "导出 PDF",
    defaultPath: path.join(app.getPath("downloads"), defaultName),
    filters: [{ name: "PDF 文档", extensions: ["pdf"] }],
    properties: ["createDirectory"],
  }
  const result = parentWindow
    ? await dialog.showSaveDialog(parentWindow, dialogOptions)
    : await dialog.showSaveDialog(dialogOptions)
  if (result.canceled || !result.filePath) return null
  if (signal?.aborted) throw createAbortError("已取消 PDF 导出。")

  const session = new PdfWorkerSession()
  try {
    const buffer = await session.generate(work, settings, signal)
    await writeFileAtomically(result.filePath, buffer, signal)
    return {
      fileName: path.basename(result.filePath),
      filePath: result.filePath,
      pageCount: work.images.length,
      totalBytes: buffer.length,
    }
  } finally {
    await session.dispose(Boolean(signal?.aborted))
  }
}

/**
 * 批量导出：先让用户选一个目录，然后在单个 Worker 会话中为每个作品生成独立 PDF。
 * 多个作品之间共享水印图解码缓存，支持单作品容错与中途取消。
 */
export async function exportWorksToPdf(
  works: PdfWorkInput[],
  settings: PdfWatermarkSettings,
  parentWindow: BrowserWindow | null | undefined,
  onProgress?: PdfProgressReporter,
  signal?: AbortSignal,
): Promise<PdfBatchExportResult | null> {
  const eligibleWorks = works.filter((work) => work.images.length > 0)
  if (eligibleWorks.length === 0) throw new Error("所选作品都没有图片，无法导出 PDF。")

  const dialogOptions: Electron.OpenDialogOptions = {
    title: "选择 PDF 保存目录",
    buttonLabel: "保存到此处",
    properties: ["openDirectory", "createDirectory"],
  }
  const result = parentWindow
    ? await dialog.showOpenDialog(parentWindow, dialogOptions)
    : await dialog.showOpenDialog(dialogOptions)
  if (result.canceled || !result.filePaths[0]) return null
  if (signal?.aborted) throw createAbortError("已取消批量 PDF 导出。")
  const outputDirectory = result.filePaths[0]

  const session = new PdfWorkerSession()
  const usedNames = new Set<string>()
  const failed: PdfBatchFailure[] = []
  let successCount = 0
  let totalPages = 0

  try {
    for (let index = 0; index < eligibleWorks.length; index++) {
      if (signal?.aborted) throw createAbortError("已取消批量 PDF 导出。")
      const work = eligibleWorks[index]
      try {
        const buffer = await session.generate(work, settings, signal)
        const fileName = uniquePdfFileName(usedNames, work.title)
        await writeFileAtomically(path.join(outputDirectory, fileName), buffer, signal)
        successCount += 1
        totalPages += work.images.length
      } catch (error) {
        if (isAbortError(error) || signal?.aborted) {
          throw createAbortError("已取消批量 PDF 导出。")
        }
        failed.push({
          title: work.title,
          reason: error instanceof Error ? error.message : String(error),
        })
      }

      onProgress?.(index + 1, eligibleWorks.length, work.title)
    }
  } finally {
    await session.dispose(Boolean(signal?.aborted))
  }

  return { directory: outputDirectory, fileCount: successCount, pageCount: totalPages, failed }
}
