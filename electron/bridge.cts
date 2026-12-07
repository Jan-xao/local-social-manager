/**
 * 仅本机可见的只读 HTTP Bridge 服务（零 Electron 运行时依赖）。
 *
 * 职责：
 * 1) 向已配对的 Chrome 侧边栏插件暴露作品库列表、作品检索与媒体文件流；
 * 2) 严格绑定 127.0.0.1，只允许 chrome-extension://* Origin 或本机无 Origin 携带合法令牌访问；
 * 3) 所有文件读取均经过 realpath、扩展名白名单、授权根目录校验与体积上限保护。
 */

import * as crypto from "node:crypto"
import * as fs from "node:fs"
import * as fsp from "node:fs/promises"
import * as http from "node:http"
import * as path from "node:path"
import { getMediaSecurityHeaders, isAllowedMediaExtension } from "./security.cjs"

export const DEFAULT_BRIDGE_PORT = 17321
export const BRIDGE_PORT_RANGE = 10
export const MAX_BRIDGE_MEDIA_BYTES = 50 * 1024 * 1024
const WORKS_CACHE_TTL_MS = 5_000

const BRIDGE_MEDIA_MIME_TYPES: Record<string, string> = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".jfif": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".bmp": "image/bmp",
  ".avif": "image/avif",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".mp4": "video/mp4",
  ".m4v": "video/mp4",
  ".mov": "video/quicktime",
  ".webm": "video/webm",
  ".avi": "video/x-msvideo",
  ".mkv": "video/x-matroska",
}

export interface BridgeLibraryInfo {
  id: string
  name: string
  path: string
  isActive?: boolean
}

export interface BridgeMediaFile {
  fileId: string
  name: string
  type: "image" | "video"
  size: number
  modified: number
}

export interface BridgeWorkItem {
  id: string
  title: string
  dateLabel: string
  dateKey: string | null
  primaryText: string
  modified: number
  imageCount: number
  videoCount: number
  coverFileId: string | null
  files: BridgeMediaFile[]
}

export interface BridgeScannedFileInput {
  id: string
  name: string
  path: string
  absolutePath: string
  type: "image" | "video" | "text"
  size: number
  modified: number
  text: string
}

export interface BridgeScannedWorkInput {
  dateLabel: string
  dateKey: string | null
  directoryName: string
  title: string
  path: string
  absolutePath: string
  files: BridgeScannedFileInput[]
}

export interface BridgeServerOptions {
  /** 指定监听端口；传入 0 由系统分配随机可用端口（便于单测） */
  port?: number
  /** 尝试端口数量，默认 BRIDGE_PORT_RANGE */
  portRange?: number
  /** 初始鉴权令牌 */
  token: string
  /** 随健康检查返回的应用版本号 */
  appVersion?: string
  /** 获取可读作品库列表 */
  getLibraries: () => Promise<BridgeLibraryInfo[]> | BridgeLibraryInfo[]
  /** 获取当前界面正在使用的作品库绝对路径 */
  getActiveRootPath: () => string | null
  /** 校验作品库根路径是否在授权范围内 */
  canReadRoot: (rootPath: string) => boolean
  /** 扫描指定作品库内的全部作品 */
  scanWorks: (rootPath: string) => Promise<BridgeScannedWorkInput[]>
  /** 校验单个媒体文件是否在允许读取范围内 */
  canReadMediaFile: (filePath: string) => boolean
  /** 可选缩略图生成函数（通常由 protocol.cts 注入） */
  getThumbnail?: (
    filePath: string,
    requestedWidth: number,
    sourceStat?: fs.Stats,
  ) => Promise<{ data: Buffer; contentType: string } | null>
}

export interface BridgeServerHandle {
  port: number
  url: string
  getToken: () => string
  setToken: (nextToken: string) => void
  invalidateCache: (rootPath?: string) => void
  close: () => Promise<void>
}

interface BridgeConfigFileShape {
  token: string
  updatedAt?: number
}

/** 生成 48 位十六进制随机配对令牌 */
export function generateBridgeToken(): string {
  return crypto.randomBytes(24).toString("hex")
}

async function writeBridgeTokenFile(configPath: string, token: string): Promise<void> {
  await fsp.mkdir(path.dirname(configPath), { recursive: true })
  const temporary = `${configPath}.tmp`
  const payload: BridgeConfigFileShape = { token, updatedAt: Date.now() }
  await fsp.writeFile(temporary, JSON.stringify(payload, null, 2), "utf8")
  await fsp.rename(temporary, configPath)
}

/** 读取持久化的 Bridge 令牌；文件不存在或损坏时自动生成并原子落盘 */
export async function loadOrCreateBridgeToken(configPath: string): Promise<string> {
  try {
    const raw = await fsp.readFile(configPath, "utf8")
    const parsed = JSON.parse(raw) as Partial<BridgeConfigFileShape> | null
    if (typeof parsed?.token === "string" && /^[a-f0-9]{32,}$/i.test(parsed.token.trim())) {
      return parsed.token.trim()
    }
  } catch {
    // 首次启动或配置文件缺失/损坏时重新生成
  }
  const freshToken = generateBridgeToken()
  await writeBridgeTokenFile(configPath, freshToken)
  return freshToken
}

/** 轮换并持久化新的 Bridge 令牌 */
export async function rotateBridgeToken(configPath: string): Promise<string> {
  const nextToken = generateBridgeToken()
  await writeBridgeTokenFile(configPath, nextToken)
  return nextToken
}

function normalizeToken(value: string | string[] | undefined): string {
  if (typeof value !== "string") return ""
  return value.trim()
}

function extractRequestToken(req: http.IncomingMessage): string {
  const headerToken = normalizeToken(req.headers["x-lsm-token"])
  if (headerToken) return headerToken

  const authHeader = normalizeToken(req.headers.authorization)
  const bearerMatch = /^Bearer\s+(.+)$/i.exec(authHeader)
  return bearerMatch ? bearerMatch[1].trim() : ""
}

function timingSafeTokenMatch(expected: string, actual: string): boolean {
  if (!expected || !actual) return false
  const expectedBuf = Buffer.from(expected, "utf8")
  const actualBuf = Buffer.from(actual, "utf8")
  if (expectedBuf.length !== actualBuf.length) return false
  return crypto.timingSafeEqual(expectedBuf, actualBuf)
}

function isAllowedExtensionOrigin(origin: string): boolean {
  return /^chrome-extension:\/\/[a-p]{32}$/i.test(origin) || /^chrome-extension:\/\/[a-z0-9_-]+$/i.test(origin)
}

function buildCorsHeaders(origin: string | undefined): Record<string, string> {
  if (!origin) return {}
  return {
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Methods": "GET, OPTIONS",
    "Access-Control-Allow-Headers": "Authorization, X-LSM-Token, Content-Type",
    "Access-Control-Max-Age": "600",
    Vary: "Origin",
  }
}

function sendJson(
  res: http.ServerResponse,
  statusCode: number,
  payload: Record<string, unknown>,
  extraHeaders: Record<string, string> = {},
): void {
  const body = JSON.stringify(payload)
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": String(Buffer.byteLength(body)),
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
    ...extraHeaders,
  })
  res.end(body)
}

function encodeBase64Url(value: string): string {
  return Buffer.from(value, "utf8").toString("base64url")
}

function decodeBase64Url(encoded: string): string {
  if (!encoded || !/^[A-Za-z0-9_-]+$/.test(encoded)) return ""
  return Buffer.from(encoded, "base64url").toString("utf8")
}

function mimeTypeForMedia(filePath: string): string {
  return BRIDGE_MEDIA_MIME_TYPES[path.extname(filePath).toLowerCase()] ?? "application/octet-stream"
}

function summarizeWorks(scanned: BridgeScannedWorkInput[]): BridgeWorkItem[] {
  const items: BridgeWorkItem[] = scanned.map((work) => {
    const mediaFiles: BridgeMediaFile[] = []
    let primaryText = ""
    let imageCount = 0
    let videoCount = 0
    let latestModified = 0

    for (const file of work.files) {
      if (file.modified > latestModified) {
        latestModified = file.modified
      }
      if (file.type === "text") {
        if (!primaryText && file.text) {
          primaryText = file.text
        }
        continue
      }
      if (file.type === "image") imageCount += 1
      if (file.type === "video") videoCount += 1
      mediaFiles.push({
        fileId: encodeBase64Url(file.absolutePath),
        name: file.name,
        type: file.type,
        size: file.size,
        modified: file.modified,
      })
    }

    return {
      id: work.path,
      title: work.title,
      dateLabel: work.dateLabel,
      dateKey: work.dateKey,
      primaryText,
      modified: latestModified,
      imageCount,
      videoCount,
      coverFileId: mediaFiles[0]?.fileId ?? null,
      files: mediaFiles,
    }
  })

  items.sort((left, right) => {
    const leftDate = left.dateKey ?? ""
    const rightDate = right.dateKey ?? ""
    if (leftDate !== rightDate) return rightDate.localeCompare(leftDate)
    if (left.modified !== right.modified) return right.modified - left.modified
    return left.title.localeCompare(right.title, "zh-CN")
  })
  return items
}

function parseThumbnailWidthParam(raw: string | null): number {
  const parsed = Number(raw)
  if (!Number.isFinite(parsed) || parsed <= 0) return 360
  return Math.min(800, Math.max(120, Math.round(parsed)))
}

function listenOnPort(server: http.Server, port: number): Promise<number> {
  return new Promise((resolve, reject) => {
    const onError = (error: NodeJS.ErrnoException) => {
      server.off("listening", onListening)
      reject(error)
    }
    const onListening = () => {
      server.off("error", onError)
      const address = server.address()
      if (!address || typeof address === "string") {
        reject(new Error("无法获取 Bridge 监听端口"))
        return
      }
      resolve(address.port)
    }
    server.once("error", onError)
    server.once("listening", onListening)
    server.listen(port, "127.0.0.1")
  })
}

/** 启动仅监听 127.0.0.1 的本地只读 Bridge HTTP 服务 */
export async function createBridgeServer(options: BridgeServerOptions): Promise<BridgeServerHandle> {
  let currentToken = options.token
  const worksCache = new Map<string, { expiresAt: number; items: BridgeWorkItem[] }>()

  const resolveAuthorizedRoot = async (encodedRoot: string | null): Promise<string | null> => {
    if (encodedRoot) {
      const decoded = decodeBase64Url(encodedRoot)
      if (!decoded || decoded.includes("\0") || !path.isAbsolute(decoded)) {
        throw new Error("作品库路径参数无效")
      }
      if (!options.canReadRoot(decoded)) {
        throw new Error("FORBIDDEN_ROOT")
      }
      return decoded
    }

    const active = options.getActiveRootPath()
    if (active && options.canReadRoot(active)) return active

    const libraries = await options.getLibraries()
    const fallback = libraries.find((entry) => options.canReadRoot(entry.path))
    return fallback ? fallback.path : null
  }

  const getCachedWorks = async (rootPath: string, forceRefresh: boolean): Promise<BridgeWorkItem[]> => {
    const now = Date.now()
    const cached = worksCache.get(rootPath)
    if (!forceRefresh && cached && cached.expiresAt > now) {
      return cached.items
    }
    const scanned = await options.scanWorks(rootPath)
    const summarized = summarizeWorks(scanned)
    worksCache.set(rootPath, { expiresAt: now + WORKS_CACHE_TTL_MS, items: summarized })
    return summarized
  }

  const server = http.createServer(async (req, res) => {
    const origin = typeof req.headers.origin === "string" ? req.headers.origin.trim() : undefined
    if (origin && !isAllowedExtensionOrigin(origin)) {
      sendJson(res, 403, { ok: false, error: "不允许的请求来源 (Origin)" })
      return
    }
    const corsHeaders = buildCorsHeaders(origin)

    if (req.method === "OPTIONS") {
      res.writeHead(204, {
        ...corsHeaders,
        "X-Content-Type-Options": "nosniff",
      })
      res.end()
      return
    }

    if (req.method !== "GET") {
      sendJson(res, 405, { ok: false, error: "仅支持 GET 只读请求" }, corsHeaders)
      return
    }

    let requestUrl: URL
    try {
      requestUrl = new URL(req.url || "/", `http://${req.headers.host || "127.0.0.1"}`)
    } catch {
      sendJson(res, 400, { ok: false, error: "无效的请求地址" }, corsHeaders)
      return
    }

    const pathname = requestUrl.pathname

    if (pathname === "/api/health") {
      const address = server.address()
      const boundPort = address && typeof address !== "string" ? address.port : 0
      sendJson(
        res,
        200,
        {
          ok: true,
          app: "local-social-manager",
          version: options.appVersion ?? "0.0.0",
          port: boundPort,
          authRequired: true,
        },
        corsHeaders,
      )
      return
    }

    const providedToken = extractRequestToken(req)
    if (!timingSafeTokenMatch(currentToken, providedToken)) {
      sendJson(res, 401, { ok: false, error: "配对令牌无效或缺失" }, corsHeaders)
      return
    }

    if (pathname === "/api/libraries") {
      const activeRoot = options.getActiveRootPath()
      const rawLibraries = await options.getLibraries()
      const libraries = rawLibraries.map((entry) => ({
        id: encodeBase64Url(entry.path),
        name: entry.name,
        path: entry.path,
        isActive: Boolean(activeRoot && path.resolve(activeRoot) === path.resolve(entry.path)),
      }))
      sendJson(
        res,
        200,
        {
          ok: true,
          activeLibraryId: activeRoot ? encodeBase64Url(activeRoot) : null,
          libraries,
        },
        corsHeaders,
      )
      return
    }

    if (pathname === "/api/works") {
      let targetRoot: string | null = null
      try {
        targetRoot = await resolveAuthorizedRoot(requestUrl.searchParams.get("root"))
      } catch (error) {
        if (error instanceof Error && error.message === "FORBIDDEN_ROOT") {
          sendJson(res, 403, { ok: false, error: "作品库未获访问授权" }, corsHeaders)
          return
        }
        sendJson(res, 400, { ok: false, error: "作品库参数无效" }, corsHeaders)
        return
      }

      if (!targetRoot) {
        sendJson(res, 200, { ok: true, libraryId: null, total: 0, works: [] }, corsHeaders)
        return
      }

      const forceRefresh = requestUrl.searchParams.get("refresh") === "1"
      const query = (requestUrl.searchParams.get("q") || "").trim().toLowerCase()
      const typeFilter = requestUrl.searchParams.get("type") || "all"

      const allWorks = await getCachedWorks(targetRoot, forceRefresh)
      const filtered = allWorks.filter((work) => {
        if (typeFilter === "image" && work.imageCount === 0) return false
        if (typeFilter === "video" && work.videoCount === 0) return false
        if (query) {
          const haystack = `${work.title}\n${work.dateLabel}\n${work.primaryText}`.toLowerCase()
          if (!haystack.includes(query)) return false
        }
        return true
      })

      sendJson(
        res,
        200,
        {
          ok: true,
          libraryId: encodeBase64Url(targetRoot),
          total: filtered.length,
          works: filtered,
        },
        corsHeaders,
      )
      return
    }

    if (pathname.startsWith("/api/media/")) {
      const fileId = pathname.slice("/api/media/".length)
      const rawPath = decodeBase64Url(fileId)
      if (!rawPath || rawPath.includes("\0") || !path.isAbsolute(rawPath) || !isAllowedMediaExtension(rawPath)) {
        sendJson(res, 403, { ok: false, error: "不允许访问该文件" }, corsHeaders)
        return
      }

      let realPath: string
      try {
        realPath = await fsp.realpath(rawPath)
      } catch {
        sendJson(res, 404, { ok: false, error: "媒体文件不存在" }, corsHeaders)
        return
      }

      if (!isAllowedMediaExtension(realPath) || !options.canReadMediaFile(realPath)) {
        sendJson(res, 403, { ok: false, error: "媒体文件未获授权访问" }, corsHeaders)
        return
      }

      let stat: fs.Stats
      try {
        stat = await fsp.stat(realPath)
      } catch {
        sendJson(res, 404, { ok: false, error: "媒体文件不可读取" }, corsHeaders)
        return
      }

      if (!stat.isFile()) {
        sendJson(res, 404, { ok: false, error: "目标不是有效文件" }, corsHeaders)
        return
      }

      if (stat.size > MAX_BRIDGE_MEDIA_BYTES) {
        sendJson(res, 413, { ok: false, error: "媒体文件超过 50MB 传输上限" }, corsHeaders)
        return
      }

      const securityHeaders = getMediaSecurityHeaders(realPath)
      const wantThumb = requestUrl.searchParams.get("thumb") === "1"
      if (wantThumb && options.getThumbnail) {
        try {
          const width = parseThumbnailWidthParam(requestUrl.searchParams.get("w"))
          const thumb = await options.getThumbnail(realPath, width, stat)
          if (thumb) {
            res.writeHead(200, {
              "Content-Type": thumb.contentType,
              "Content-Length": String(thumb.data.byteLength),
              "Cache-Control": "private, max-age=60",
              ...securityHeaders,
              ...corsHeaders,
            })
            res.end(thumb.data)
            return
          }
        } catch {
          // 缩略图生成失败时自动回退直出原文件
        }
      }

      res.writeHead(200, {
        "Content-Type": mimeTypeForMedia(realPath),
        "Content-Length": String(stat.size),
        "Cache-Control": "private, max-age=60",
        ...securityHeaders,
        ...corsHeaders,
      })

      const stream = fs.createReadStream(realPath)
      stream.on("error", () => {
        if (!res.headersSent) {
          sendJson(res, 500, { ok: false, error: "读取媒体流失败" }, corsHeaders)
        } else {
          res.destroy()
        }
      })
      stream.pipe(res)
      return
    }

    sendJson(res, 404, { ok: false, error: "未找到对应接口" }, corsHeaders)
  })

  const requestedPort = options.port
  let boundPort: number
  if (typeof requestedPort === "number") {
    boundPort = await listenOnPort(server, requestedPort)
  } else {
    const range = Math.max(1, options.portRange ?? BRIDGE_PORT_RANGE)
    let lastError: unknown = null
    let resolvedPort: number | null = null
    for (let offset = 0; offset < range; offset += 1) {
      try {
        resolvedPort = await listenOnPort(server, DEFAULT_BRIDGE_PORT + offset)
        break
      } catch (error) {
        lastError = error
        const code = (error as NodeJS.ErrnoException)?.code
        if (code !== "EADDRINUSE") {
          throw error
        }
      }
    }
    if (resolvedPort === null) {
      throw lastError ?? new Error("无法绑定本地 Bridge 端口")
    }
    boundPort = resolvedPort
  }

  return {
    port: boundPort,
    url: `http://127.0.0.1:${boundPort}`,
    getToken: () => currentToken,
    setToken: (nextToken: string) => {
      currentToken = nextToken
    },
    invalidateCache: (rootPath?: string) => {
      if (rootPath) {
        worksCache.delete(rootPath)
      } else {
        worksCache.clear()
      }
    },
    close: () =>
      new Promise<void>((resolve) => {
        worksCache.clear()
        server.close(() => resolve())
      }),
  }
}
