/**
 * 自定义协议处理。
 *
 * 1) media:// —— 直接以磁盘文件为数据源，供 <img> / <video> 直接引用。
 *    URL 形如 media://f/<base64url(绝对路径)>。
 *    用 base64url 承载路径，可以彻底规避中文、空格、#、?、| 等在 URL 里需要转义的字符，
 *    字符集只有 [A-Za-z0-9_-]，在 URL 的 pathname 中完全安全。
 *    必须支持 Range 请求：视频拖动进度条、部分格式起播都依赖 206 分段响应。
 *    缩略图请求（?w=...）由后台 Worker 线程池异步解码缩放，不阻塞主进程事件循环。
 *
 * 2) app:// —— 生产环境加载渲染层构建产物（dist/）：
 *    app://bundle/index.html，其余静态资源按相对路径解析到同一 origin 下。
 */

import { protocol } from "electron"
import * as fs from "node:fs"
import * as fsp from "node:fs/promises"
import * as path from "node:path"
import { Readable } from "node:stream"
import { Worker } from "node:worker_threads"
import { ByteLruCache, createConcurrencyLimiter, parseThumbnailWidth } from "./concurrency.cjs"
import { getMediaSecurityHeaders, isAllowedMediaExtension } from "./security.cjs"

interface CachedThumbnail {
  data: Buffer
  byteLength: number
  contentType: string
}

/** 缩略图支持的源文件扩展名：避免破坏 GIF/AVIF/WebP 等可能含动画或透明特性图 */
const THUMBNAIL_SOURCE_EXTENSIONS = new Set([".jpg", ".jpeg", ".png", ".bmp"])
const THUMBNAIL_MIN_SOURCE_BYTES = 120 * 1024
const THUMBNAIL_WORKER_TIMEOUT_MS = 12_000
const THUMBNAIL_POOL_SIZE = 2
const thumbnailCache = new ByteLruCache<CachedThumbnail>(200, 32 * 1024 * 1024)
// 并发上限与 Worker 池大小严格对齐，避免池满时误判降级
const thumbnailLimiter = createConcurrencyLimiter(THUMBNAIL_POOL_SIZE)

interface ThumbnailWorkerResponse {
  id: number
  ok: boolean
  result?: { data: Uint8Array; contentType: string } | null
  error?: string
}

interface WorkerSlot {
  worker: Worker
  busy: boolean
}

const workerPool: WorkerSlot[] = []
let nextWorkerTaskId = 1

function getWorkerEntryPath(): string {
  return path.join(__dirname, "thumbnail-worker.cjs")
}

function acquireWorkerSlot(): WorkerSlot | null {
  for (const slot of workerPool) {
    if (!slot.busy) {
      slot.busy = true
      return slot
    }
  }
  if (workerPool.length < THUMBNAIL_POOL_SIZE) {
    const worker = new Worker(getWorkerEntryPath())
    const slot: WorkerSlot = { worker, busy: true }
    worker.once("exit", () => {
      const idx = workerPool.indexOf(slot)
      if (idx >= 0) workerPool.splice(idx, 1)
    })
    workerPool.push(slot)
    return slot
  }
  return null
}

function runThumbnailInWorker(filePath: string, requestedWidth: number): Promise<CachedThumbnail | null> {
  return thumbnailLimiter(
    () =>
      new Promise<CachedThumbnail | null>((resolve) => {
        const slot = acquireWorkerSlot()
        if (!slot) {
          resolve(null)
          return
        }

        const taskId = nextWorkerTaskId++
        let settled = false
        const finish = (value: CachedThumbnail | null) => {
          if (settled) return
          settled = true
          clearTimeout(timer)
          slot.worker.off("message", onMessage)
          slot.worker.off("error", onError)
          slot.worker.off("exit", onExit)
          slot.busy = false
          resolve(value)
        }

        const timer = setTimeout(() => {
          void slot.worker.terminate()
          finish(null)
        }, THUMBNAIL_WORKER_TIMEOUT_MS)

        const onMessage = (message: ThumbnailWorkerResponse) => {
          if (!message || message.id !== taskId) return
          if (!message.ok || !message.result) {
            finish(null)
            return
          }
          const buf = Buffer.from(
            message.result.data.buffer,
            message.result.data.byteOffset,
            message.result.data.byteLength,
          )
          finish({
            data: buf,
            byteLength: buf.byteLength,
            contentType: message.result.contentType,
          })
        }

        const onError = () => finish(null)
        const onExit = () => finish(null)

        slot.worker.on("message", onMessage)
        slot.worker.once("error", onError)
        slot.worker.once("exit", onExit)
        slot.worker.postMessage({ id: taskId, filePath, requestedWidth })
      }),
  )
}

/** 应用退出前销毁全部缩略图 Worker 线程 */
export async function disposeThumbnailWorkers(): Promise<void> {
  const slots = workerPool.splice(0, workerPool.length)
  await Promise.all(slots.map((slot) => slot.worker.terminate().catch(() => undefined)))
}

const mimeTypes: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".txt": "text/plain; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".bmp": "image/bmp",
  ".avif": "image/avif",
  ".ico": "image/x-icon",
  ".mp4": "video/mp4",
  ".m4v": "video/mp4",
  ".mov": "video/quicktime",
  ".webm": "video/webm",
  ".avi": "video/x-msvideo",
  ".mkv": "video/x-matroska",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
}

/** 按扩展名推断 Content-Type，未知类型统一按二进制流处理 */
export function mimeTypeOf(filePath: string) {
  return mimeTypes[path.extname(filePath).toLowerCase()] ?? "application/octet-stream"
}

/**
 * 为指定图片文件生成或命中缓存的压缩缩略图；
 * 仅处理超过体积阈值的常规静态图，其余情况返回 null 由调用方直出原图。
 */
export async function getThumbnailForFile(
  filePath: string,
  requestedWidth: number,
  sourceStat?: fs.Stats,
): Promise<{ data: Buffer; contentType: string } | null> {
  const validWidth = parseThumbnailWidth(String(requestedWidth))
  if (!validWidth) return null

  const ext = path.extname(filePath).toLowerCase()
  if (!THUMBNAIL_SOURCE_EXTENSIONS.has(ext)) return null

  const stat = sourceStat ?? (await fsp.stat(filePath))
  if (!stat.isFile() || stat.size <= THUMBNAIL_MIN_SOURCE_BYTES) return null

  const cacheKey = `${filePath}|${stat.mtimeMs}|${validWidth}`
  const cached = thumbnailCache.get(cacheKey)
  if (cached) {
    return { data: cached.data, contentType: cached.contentType }
  }

  const generated = await runThumbnailInWorker(filePath, validWidth)
  if (!generated) return null

  thumbnailCache.set(cacheKey, generated)
  return { data: generated.data, contentType: generated.contentType }
}

/** 把 Node 可读流包装成 fetch 的 Response 可直接消费的 Web 流 */
function toWebStreamBody(stream: fs.ReadStream): ReadableStream {
  return Readable.toWeb(stream) as unknown as ReadableStream
}

/** 解析 Range 请求头，返回闭区间 [start, end]；无法解析或越界时返回 null */
function parseRange(rangeHeader: string, size: number): { start: number; end: number } | null {
  const matched = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim())
  if (!matched) return null

  const [, rawStart, rawEnd] = matched
  // 形如 bytes=-500：表示最后 500 字节
  if (!rawStart && rawEnd) {
    const suffixLength = Number(rawEnd)
    if (suffixLength <= 0) return null
    const start = Math.max(0, size - suffixLength)
    return { start, end: size - 1 }
  }

  const start = Number(rawStart)
  const end = rawEnd ? Math.min(Number(rawEnd), size - 1) : size - 1
  if (!Number.isFinite(start) || start < 0 || start > end || start >= size) return null
  return { start, end }
}

const APP_CSP_HEADER = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: media:",
  "media-src 'self' blob: media:",
  "font-src 'self' data:",
  "connect-src 'self' data: blob: media:",
  "object-src 'none'",
  "base-uri 'self'",
  "frame-ancestors 'none'",
].join("; ")

export interface MediaProtocolOptions {
  /** 可选读取授权校验：限制 media:// 只读已授权目录/文件，防止越权读取磁盘任意媒体 */
  canReadFile?: (filePath: string) => boolean
}

/** 注册 media:// 协议处理：把磁盘文件以流式（支持 Range）方式提供给渲染进程 */
export function registerMediaProtocol(options?: MediaProtocolOptions) {
  protocol.handle("media", async (request) => {
    try {
      const url = new URL(request.url)
      // media://f/<base64url> 中的路径部分即编码后的绝对路径
      const encoded = url.pathname.replace(/^\/+/, "")
      if (!encoded) return new Response("Bad Request", { status: 400 })

      const rawPath = Buffer.from(encoded, "base64url").toString("utf8")
      // 严格校验：禁止空字节、相对路径以及非图片/视频扩展名（防止读取任意敏感磁盘文件）
      if (!rawPath || rawPath.includes("\0") || !path.isAbsolute(rawPath) || !isAllowedMediaExtension(rawPath)) {
        return new Response("Forbidden", { status: 403 })
      }
      // 解析符号链接真实路径后二次校验扩展名与目录权限，避免通过符号链接绕过检查
      const filePath = await fsp.realpath(rawPath)
      if (!isAllowedMediaExtension(filePath)) {
        return new Response("Forbidden", { status: 403 })
      }
      if (options?.canReadFile && !options.canReadFile(filePath)) {
        return new Response("Forbidden", { status: 403 })
      }

      const stat = await fsp.stat(filePath)
      if (!stat.isFile()) return new Response("Not Found", { status: 404 })

      const contentType = mimeTypeOf(filePath)
      const securityHeaders = getMediaSecurityHeaders(filePath)
      const rangeHeader = request.headers.get("range")
      const cacheControl = url.searchParams.has("v")
        ? "private, max-age=31536000, immutable"
        : "no-cache"

      if (rangeHeader) {
        const range = parseRange(rangeHeader, stat.size)
        if (!range) {
          return new Response("Range Not Satisfiable", {
            status: 416,
            headers: { "Content-Range": `bytes */${stat.size}` },
          })
        }
        return new Response(toWebStreamBody(fs.createReadStream(filePath, { start: range.start, end: range.end })), {
          status: 206,
          headers: {
            "Content-Type": contentType,
            "Content-Length": String(range.end - range.start + 1),
            "Content-Range": `bytes ${range.start}-${range.end}/${stat.size}`,
            "Accept-Ranges": "bytes",
            "Cache-Control": cacheControl,
            ...securityHeaders,
          },
        })
      }

      // 网格/列表缩略图请求（?w=...）：按需通过 Worker 线程生成并缓存压缩缩略图
      const requestedWidth = parseThumbnailWidth(url.searchParams.get("w"))
      if (requestedWidth) {
        const generated = await getThumbnailForFile(filePath, requestedWidth, stat)
        if (generated) {
          return new Response(new Uint8Array(generated.data), {
            status: 200,
            headers: {
              "Content-Type": generated.contentType,
              "Content-Length": String(generated.data.byteLength),
              "Cache-Control": cacheControl,
              ...securityHeaders,
            },
          })
        }
      }

      return new Response(toWebStreamBody(fs.createReadStream(filePath)), {
        status: 200,
        headers: {
          "Content-Type": contentType,
          "Content-Length": String(stat.size),
          "Accept-Ranges": "bytes",
          "Cache-Control": cacheControl,
          ...securityHeaders,
        },
      })
    } catch {
      // 文件不存在/无权限等一律按 404 返回，避免渲染进程拿到未处理的异常
      return new Response("Not Found", { status: 404 })
    }
  })
}

/** 注册 app:// 协议处理：从 dist 目录提供渲染层构建产物 */
export function registerAppProtocol(distDirectory: string) {
  const normalizedRoot = path.resolve(distDirectory)

  protocol.handle("app", async (request) => {
    try {
      const url = new URL(request.url)
      const pathname = decodeURIComponent(url.pathname)
      const relativePath = pathname === "/" || pathname === "" ? "/index.html" : pathname
      const target = path.resolve(path.join(normalizedRoot, relativePath))

      // 防止 ../ 穿越到 dist 目录之外
      if (target !== normalizedRoot && !target.startsWith(normalizedRoot + path.sep)) {
        return new Response("Forbidden", { status: 403 })
      }

      const data = await fsp.readFile(target)
      return new Response(data, {
        status: 200,
        headers: {
          "Content-Type": mimeTypeOf(target),
          "X-Content-Type-Options": "nosniff",
          "Content-Security-Policy": APP_CSP_HEADER,
        },
      })
    } catch {
      return new Response("Not Found", { status: 404 })
    }
  })
}

/**
 * 必须在 app ready 之前调用：把两个自定义协议注册为「标准 + 安全」协议。
 * - standard: true  让 URL 具备正常的 origin 语义，Vite 产物的相对路径资源才能正确解析
 * - secure: true    使页面处于安全上下文（crypto.randomUUID 等 API 依赖该前提）
 * - stream: true    支持流式响应（大视频、Range 分段）
 */
export function registerCustomSchemes() {
  protocol.registerSchemesAsPrivileged([
    { scheme: "app", privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true } },
    { scheme: "media", privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true } },
  ])
}
