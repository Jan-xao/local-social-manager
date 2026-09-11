/**
 * 主进程安全校验与健壮性基础设施（零 Electron 依赖，便于在 Node 单元测试中直接验证）。
 *
 * 覆盖：
 * 1) 路径段合法性与目录越界判定（含 Win32 大小写兼容、同前缀误匹配防护）；
 * 2) media:// 协议媒体扩展名与粘贴图片扩展名白名单；
 * 3) 已授权作品库根目录注册表与系统目录误删保护；
 * 4) 远程图片下载 SSRF 防护（IPv4/IPv6 内网与保留地址段拦截、重定向逐跳复检、超时与流式体积限制）。
 */

import * as dns from "node:dns/promises"
import * as fs from "node:fs"
import * as http from "node:http"
import * as https from "node:https"
import { isIP } from "node:net"
import * as path from "node:path"
import { Readable } from "node:stream"

/** media:// 协议允许读取的文件扩展名白名单 */
export const MEDIA_PROTOCOL_EXTENSIONS = new Set([
  ".jpg",
  ".jpeg",
  ".jfif",
  ".png",
  ".webp",
  ".gif",
  ".bmp",
  ".avif",
  ".svg",
  ".ico",
  ".mp4",
  ".m4v",
  ".mov",
  ".webm",
  ".avi",
  ".mkv",
])

/** 粘贴图片保存接口允许的扩展名（不含点） */
export const PASTED_IMAGE_EXTENSIONS = new Set([
  "png",
  "jpg",
  "jpeg",
  "jfif",
  "webp",
  "gif",
  "bmp",
  "avif",
  "svg",
  "ico",
])

const MAX_REMOTE_IMAGE_BYTES = 40 * 1024 * 1024
const REMOTE_FETCH_TIMEOUT_MS = 20_000
const REMOTE_MAX_REDIRECTS = 5

function normalizeForCompare(resolvedPath: string): string {
  return process.platform === "win32" ? resolvedPath.toLowerCase() : resolvedPath
}

/** 校验单个文件名或目录名段是否安全（禁止空值、`.`/`..`、路径分隔符与控制字符） */
export function isSafePathSegment(segment: string): boolean {
  if (typeof segment !== "string" || segment.length === 0) return false
  if (segment === "." || segment === "..") return false
  if (segment.includes("/") || segment.includes("\\")) return false
  for (let index = 0; index < segment.length; index += 1) {
    const code = segment.charCodeAt(index)
    if (code <= 0x1f || code === 0x7f) return false
  }
  return true
}

/** 校验绝对路径字符串不含空字节且格式合法 */
export function assertValidFilePath(targetPath: unknown, label = "路径"): string {
  if (typeof targetPath !== "string" || targetPath.trim().length === 0) {
    throw new Error(`${label}不能为空`)
  }
  if (targetPath.includes("\0")) {
    throw new Error(`${label}包含非法字符`)
  }
  return path.resolve(targetPath)
}

/**
 * 判断 `targetPath` 是否位于 `rootDir` 内部（通过边界分隔符判定，杜绝 `/tmp/lib` 误匹配 `/tmp/lib-2`）。
 */
export function isPathInside(rootDir: string, targetPath: string, allowEqual = false): boolean {
  if (typeof rootDir !== "string" || typeof targetPath !== "string") return false
  if (!rootDir || !targetPath || rootDir.includes("\0") || targetPath.includes("\0")) return false

  const resolvedRoot = path.resolve(rootDir)
  const resolvedTarget = path.resolve(targetPath)
  const normRoot = normalizeForCompare(resolvedRoot)
  const normTarget = normalizeForCompare(resolvedTarget)

  if (normTarget === normRoot) return allowEqual
  const prefix = normRoot.endsWith(path.sep) ? normRoot : `${normRoot}${path.sep}`
  return normTarget.startsWith(prefix)
}

/** 断言 `targetPath` 位于 `rootDir` 内部并返回规范化绝对路径，越界直接抛出中文错误 */
export function assertPathInside(
  rootDir: string,
  targetPath: string,
  label = "目标路径",
  allowEqual = false,
): string {
  const resolved = assertValidFilePath(targetPath, label)
  if (!isPathInside(rootDir, resolved, allowEqual)) {
    throw new Error(`${label}超出允许的目录范围`)
  }
  return resolved
}

/**
 * 判断目标路径是否为受保护的作品库系统目录（库根目录本身、或直属的 `works` / `data` 目录），
 * 防止删除类操作把整个库或库级数据目录移入废纸篓。
 */
export function isProtectedLibrarySystemPath(rootDir: string, targetPath: string): boolean {
  if (!rootDir || !targetPath || rootDir.includes("\0") || targetPath.includes("\0")) return false
  const resolvedRoot = path.resolve(rootDir)
  const resolvedTarget = normalizeForCompare(path.resolve(targetPath))
  const protectedTargets = [
    resolvedRoot,
    path.join(resolvedRoot, "works"),
    path.join(resolvedRoot, "data"),
  ].map(normalizeForCompare)
  return protectedTargets.includes(resolvedTarget)
}

/** 校验文件路径是否属于 `media://` 允许读取的媒体扩展名 */
export function isAllowedMediaExtension(filePath: string): boolean {
  if (typeof filePath !== "string" || !filePath || filePath.includes("\0")) return false
  const ext = path.extname(filePath).toLowerCase()
  return MEDIA_PROTOCOL_EXTENSIONS.has(ext)
}

/** 解析规范化路径及符号链接真实路径（用于兼容 macOS /var -> /private/var 等别名） */
function resolveWithRealpath(targetPath: string): string[] {
  const resolved = path.resolve(targetPath)
  const results = [resolved]
  try {
    const real = fs.realpathSync(resolved)
    if (normalizeForCompare(real) !== normalizeForCompare(resolved)) {
      results.push(real)
    }
  } catch {
    // 路径尚不存在或不可访问时，仅保留规范化路径
  }
  return results
}

/** 为 media:// 响应生成安全头（含 .svg 的沙箱隔离头） */
export function getMediaSecurityHeaders(filePath: string): Record<string, string> {
  const headers: Record<string, string> = {
    "X-Content-Type-Options": "nosniff",
  }
  if (path.extname(filePath).toLowerCase() === ".svg") {
    headers["Content-Security-Policy"] = "sandbox; default-src 'none'; img-src data:; style-src 'unsafe-inline'"
  }
  return headers
}

/**
 * 已授权作品库根目录注册表：
 * - roots：用户主动打开过的可读写作品库根目录；
 * - allowedReadDirs / allowedReadFiles：仅限只读媒体读取（粘贴临时目录、文件选择器或拖拽入窗的媒体文件）。
 */
export class AuthorizedRootsRegistry {
  private readonly roots = new Set<string>()
  private readonly allowedReadDirs = new Set<string>()
  private readonly allowedReadFiles = new Set<string>()

  authorize(rootPath: unknown): string {
    const resolved = assertValidFilePath(rootPath, "作品库路径")
    for (const candidate of resolveWithRealpath(resolved)) {
      this.roots.add(candidate)
    }
    return resolved
  }

  authorizeMany(paths: string[]): void {
    for (const item of paths) {
      if (typeof item === "string" && item.trim() && !item.includes("\0")) {
        for (const candidate of resolveWithRealpath(item)) {
          this.roots.add(candidate)
        }
      }
    }
  }

  /** 登记只读目录（例如粘贴临时图片目录） */
  authorizeReadDir(dirPath: unknown): string {
    const resolved = assertValidFilePath(dirPath, "只读目录")
    for (const candidate of resolveWithRealpath(resolved)) {
      this.allowedReadDirs.add(candidate)
    }
    return resolved
  }

  /** 登记单个只读媒体文件（仅允许白名单内的图片/视频扩展名） */
  authorizeReadFile(filePath: unknown): string {
    const resolved = assertValidFilePath(filePath, "媒体文件")
    if (!isAllowedMediaExtension(resolved)) {
      throw new Error("不支持的媒体文件类型")
    }
    for (const candidate of resolveWithRealpath(resolved)) {
      this.allowedReadFiles.add(normalizeForCompare(candidate))
    }
    return resolved
  }

  /** 批量登记只读媒体文件（忽略非法或非媒体项） */
  authorizeReadFiles(paths: string[]): void {
    for (const item of paths) {
      if (typeof item !== "string" || !item.trim() || item.includes("\0")) continue
      if (!isAllowedMediaExtension(item)) continue
      try {
        this.authorizeReadFile(item)
      } catch {
        // 忽略无效路径，避免影响同批合法文件
      }
    }
  }

  /** 判断媒体文件是否允许被 media:// 或导入/打包/导出只读访问 */
  canReadMediaFile(targetPath: string): boolean {
    if (typeof targetPath !== "string" || !targetPath.trim() || targetPath.includes("\0")) return false
    const candidates = resolveWithRealpath(targetPath)
    for (const candidate of candidates) {
      if (this.isWithinAny(candidate, false)) return true
      for (const dir of this.allowedReadDirs) {
        if (isPathInside(dir, candidate, false)) return true
      }
      if (this.allowedReadFiles.has(normalizeForCompare(candidate))) return true
    }
    return false
  }

  /** 断言文件位于可读取范围（已授权作品库、只读临时目录或已登记媒体文件） */
  assertReadableMediaPath(targetPath: unknown, label = "媒体文件"): string {
    const resolved = assertValidFilePath(targetPath, label)
    if (!this.canReadMediaFile(resolved)) {
      throw new Error(`${label}未获得读取授权`)
    }
    return resolved
  }

  list(): string[] {
    return [...this.roots]
  }

  isWithinAny(targetPath: string, allowEqual = false): boolean {
    if (typeof targetPath !== "string" || !targetPath || targetPath.includes("\0")) return false
    const candidates = resolveWithRealpath(targetPath)
    for (const candidate of candidates) {
      for (const root of this.roots) {
        if (isPathInside(root, candidate, allowEqual)) return true
      }
    }
    return false
  }

  assertWithinAny(targetPath: unknown, label = "目标路径", allowEqual = false): string {
    const resolved = assertValidFilePath(targetPath, label)
    if (!this.isWithinAny(resolved, allowEqual)) {
      throw new Error(`${label}不在已授权的作品库范围内`)
    }
    return resolved
  }

  isProtectedInAny(targetPath: string): boolean {
    if (typeof targetPath !== "string" || !targetPath || targetPath.includes("\0")) return false
    const candidates = resolveWithRealpath(targetPath)
    for (const candidate of candidates) {
      for (const root of this.roots) {
        if (isProtectedLibrarySystemPath(root, candidate)) return true
      }
    }
    return false
  }
}

function parseIpv4Octets(ip: string): [number, number, number, number] | null {
  const parts = ip.split(".")
  if (parts.length !== 4) return null
  const octets: number[] = []
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null
    const value = Number(part)
    if (value < 0 || value > 255) return null
    octets.push(value)
  }
  return [octets[0], octets[1], octets[2], octets[3]]
}

function isPrivateIpv4Octets(a: number, b: number, c: number): boolean {
  if (a === 0) return true // 0.0.0.0/8 本机网络
  if (a === 10) return true // 10.0.0.0/8 私网
  if (a === 100 && b >= 64 && b <= 127) return true // 100.64.0.0/10 CGNAT
  if (a === 127) return true // 127.0.0.0/8 回环
  if (a === 169 && b === 254) return true // 169.254.0.0/16 链路本地与云元数据
  if (a === 172 && b >= 16 && b <= 31) return true // 172.16.0.0/12 私网
  if (a === 192 && b === 0 && c === 0) return true // 192.0.0.0/24 IETF 协议保留
  if (a === 192 && b === 0 && c === 2) return true // 192.0.2.0/24 TEST-NET-1
  if (a === 192 && b === 168) return true // 192.168.0.0/16 私网
  if (a === 198 && (b === 18 || b === 19)) return true // 198.18.0.0/15 基准测试段
  if (a === 198 && b === 51 && c === 100) return true // 198.51.100.0/24 TEST-NET-2
  if (a === 203 && b === 0 && c === 113) return true // 203.0.113.0/24 TEST-NET-3
  if (a >= 224) return true // 多播与保留段 (224.0.0.0 - 255.255.255.255)
  return false
}

function expandIpv6(rawIp: string): number[] | null {
  const zoneIndex = rawIp.indexOf("%")
  const ip = zoneIndex >= 0 ? rawIp.slice(0, zoneIndex) : rawIp
  const doubleColonIndex = ip.indexOf("::")
  if (doubleColonIndex >= 0 && ip.indexOf("::", doubleColonIndex + 2) >= 0) return null

  const [leftRaw, rightRaw] = doubleColonIndex >= 0 ? ip.split("::") : [ip, ""]
  const parseSide = (side: string, allowIpv4Tail: boolean): number[] | null => {
    if (!side) return []
    const tokens = side.split(":")
    const values: number[] = []
    for (let i = 0; i < tokens.length; i += 1) {
      const token = tokens[i]
      if (allowIpv4Tail && i === tokens.length - 1 && token.includes(".")) {
        const octets = parseIpv4Octets(token)
        if (!octets) return null
        values.push((octets[0] << 8) | octets[1], (octets[2] << 8) | octets[3])
      } else {
        if (!/^[0-9a-fA-F]{1,4}$/.test(token)) return null
        values.push(Number.parseInt(token, 16))
      }
    }
    return values
  }

  const hasCompressed = doubleColonIndex >= 0
  const left = parseSide(leftRaw, !hasCompressed)
  const right = hasCompressed ? parseSide(rightRaw, true) : []
  if (!left || !right) return null

  if (!hasCompressed) {
    return left.length === 8 ? left : null
  }
  const missing = 8 - (left.length + right.length)
  if (missing < 1) return null
  return [...left, ...new Array<number>(missing).fill(0), ...right]
}

/**
 * 判断 IP 地址是否属于回环、内网、链路本地、多播或文档/保留地址段。
 * 非法 IP 字符串按不安全处理返回 true。
 */
export function isPrivateOrReservedIp(rawIp: string): boolean {
  if (typeof rawIp !== "string" || !rawIp.trim()) return true
  const zoneIndex = rawIp.indexOf("%")
  const cleanIp = (zoneIndex >= 0 ? rawIp.slice(0, zoneIndex) : rawIp).trim()
  const version = isIP(cleanIp)
  if (version === 4) {
    const octets = parseIpv4Octets(cleanIp)
    return !octets || isPrivateIpv4Octets(octets[0], octets[1], octets[2])
  }
  if (version === 6) {
    const hextets = expandIpv6(cleanIp)
    if (!hextets) return true
    const isAllZeroExceptLast = hextets.slice(0, 7).every((value) => value === 0)
    // :: (未指定) 与 ::1 (回环)
    if (isAllZeroExceptLast && (hextets[7] === 0 || hextets[7] === 1)) return true
    // ::ffff:a.b.c.d (IPv4-mapped) 或 ::a.b.c.d (IPv4-compatible)
    if (hextets.slice(0, 5).every((v) => v === 0) && (hextets[5] === 0xffff || hextets[5] === 0)) {
      const a = (hextets[6] >> 8) & 0xff
      const b = hextets[6] & 0xff
      const c = (hextets[7] >> 8) & 0xff
      return isPrivateIpv4Octets(a, b, c)
    }
    // fc00::/7 (唯一本地地址 ULA)
    if ((hextets[0] & 0xfe00) === 0xfc00) return true
    // fe80::/10 (链路本地)
    if ((hextets[0] & 0xffc0) === 0xfe80) return true
    // ff00::/8 (多播)
    if ((hextets[0] & 0xff00) === 0xff00) return true
    // 2001:db8::/32 (文档示例段)
    if (hextets[0] === 0x2001 && hextets[1] === 0x0db8) return true
    return false
  }
  return true
}

export interface ResolvedSafeRemoteUrl {
  url: URL
  address: string
  family: 4 | 6
}

/** 校验并解析远程图片 URL：返回校验通过后的固定公网 IP 与地址族，供防 DNS Rebinding 请求绑定使用 */
export async function resolveSafeRemoteUrl(rawUrl: string): Promise<ResolvedSafeRemoteUrl> {
  let url: URL
  try {
    url = new URL(String(rawUrl || "").trim())
  } catch {
    throw new Error("链接格式不正确")
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("仅支持 http / https 图片链接")
  }

  const rawHost = url.hostname.replace(/^\[|\]$/g, "").toLowerCase()
  if (!rawHost) throw new Error("链接缺少主机名")
  if (
    rawHost === "localhost" ||
    rawHost.endsWith(".localhost") ||
    rawHost.endsWith(".local") ||
    rawHost.endsWith(".internal")
  ) {
    throw new Error("不允许访问本地或内网地址")
  }

  const ipVersion = isIP(rawHost)
  if (ipVersion !== 0) {
    if (isPrivateOrReservedIp(rawHost)) {
      throw new Error("不允许访问内网或保留 IP 地址")
    }
    return { url, address: rawHost, family: ipVersion === 6 ? 6 : 4 }
  }

  let resolved: Array<{ address: string; family: number }>
  try {
    resolved = await dns.lookup(rawHost, { all: true })
  } catch {
    throw new Error("域名解析失败，请检查图片链接")
  }
  if (resolved.length === 0) {
    throw new Error("域名未解析到有效地址")
  }
  for (const record of resolved) {
    if (isPrivateOrReservedIp(record.address)) {
      throw new Error("目标域名解析到了受限的本地或内网地址")
    }
  }
  const first = resolved[0]
  return {
    url,
    address: first.address,
    family: first.family === 6 ? 6 : 4,
  }
}

/** 校验远程图片 URL：仅允许公网 http/https，解析并拒绝内网/本机/保留地址（防 SSRF） */
export async function assertSafeRemoteUrl(rawUrl: string): Promise<URL> {
  const { url } = await resolveSafeRemoteUrl(rawUrl)
  return url
}

/** 创建固定 IP 连接的 HTTP/HTTPS fetch：在 socket 建连阶段强制使用已校验 IP，消除 DNS Rebinding TOCTOU 风险 */
export function createPinnedHttpFetch(pinned: { address: string; family: 4 | 6 }): typeof fetch {
  return (input: Parameters<typeof fetch>[0], init?: RequestInit): Promise<Response> => {
    const targetUrl =
      typeof input === "string"
        ? new URL(input)
        : input instanceof URL
          ? input
          : new URL((input as Request).url)
    const isHttps = targetUrl.protocol === "https:"
    const transport = isHttps ? https : http

    return new Promise<Response>((resolve, reject) => {
      const lookupFn: http.RequestOptions["lookup"] = (_hostname, options, callback) => {
        if (options && typeof options === "object" && options.all) {
          ;(callback as unknown as (err: NodeJS.ErrnoException | null, addresses: Array<{ address: string; family: number }>) => void)(
            null,
            [{ address: pinned.address, family: pinned.family }],
          )
          return
        }
        callback(null, pinned.address, pinned.family)
      }

      const req = transport.request(
        targetUrl,
        {
          method: init?.method || "GET",
          signal: init?.signal ?? undefined,
          lookup: lookupFn,
          headers: init?.headers as http.OutgoingHttpHeaders | undefined,
        },
        (res) => {
          const status = res.statusCode ?? 500
          const headers = new Headers()
          for (const [key, value] of Object.entries(res.headers)) {
            if (value === undefined) continue
            if (Array.isArray(value)) {
              for (const item of value) headers.append(key, item)
            } else {
              headers.set(key, value)
            }
          }
          // 3xx/204/304 响应不带 body，避免 Node Response 构造报无效 body 错误
          const hasBody = status !== 204 && status !== 304 && !(status >= 300 && status < 400)
          const body = hasBody ? (Readable.toWeb(res) as unknown as ReadableStream) : null
          if (!hasBody) res.resume()
          resolve(new Response(body, { status, statusText: res.statusMessage || "", headers }))
        },
      )

      req.on("error", (error) => reject(error))
      req.end()
    })
  }
}

/** 以字节上限安全读取 Fetch 响应流：即使用户端未返回 Content-Length 也不会打爆内存 */
export async function readResponseWithByteLimit(response: Response, maxBytes: number): Promise<Buffer> {
  const reader = response.body?.getReader()
  if (!reader) {
    const fallback = Buffer.from(await response.arrayBuffer())
    if (fallback.length > maxBytes) {
      throw new Error("图片超过 40MB 上限")
    }
    return fallback
  }

  const chunks: Buffer[] = []
  let totalBytes = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      if (!value || value.byteLength === 0) continue
      totalBytes += value.byteLength
      if (totalBytes > maxBytes) {
        await reader.cancel("response-size-exceeded").catch(() => undefined)
        throw new Error("图片超过 40MB 上限")
      }
      chunks.push(Buffer.from(value.buffer, value.byteOffset, value.byteLength))
    }
  } finally {
    reader.releaseLock()
  }
  return Buffer.concat(chunks, totalBytes)
}

/** 安全拉取远程图片（支持固定 IP 防 DNS Rebinding、逐跳重定向 SSRF 复检、超时与流式体积限制） */
export async function fetchSafeRemoteImage(
  rawUrl: string,
  fetcher?: typeof fetch,
  options: { maxBytes?: number; timeoutMs?: number; maxRedirects?: number } = {},
): Promise<{ finalUrl: URL; buffer: Buffer; contentType: string }> {
  const maxBytes = options.maxBytes ?? MAX_REMOTE_IMAGE_BYTES
  const timeoutMs = options.timeoutMs ?? REMOTE_FETCH_TIMEOUT_MS
  const maxRedirects = options.maxRedirects ?? REMOTE_MAX_REDIRECTS

  let resolved = await resolveSafeRemoteUrl(rawUrl)

  for (let hop = 0; hop <= maxRedirects; hop += 1) {
    const activeFetcher = fetcher ?? createPinnedHttpFetch(resolved)
    const response = await activeFetcher(resolved.url.toString(), {
      redirect: "manual",
      signal: AbortSignal.timeout(timeoutMs),
    })

    if (response.status >= 300 && response.status < 400) {
      const location = response.headers.get("location")
      await response.body?.cancel().catch(() => undefined)
      if (!location) throw new Error(`下载失败（HTTP ${response.status}）`)
      if (hop >= maxRedirects) throw new Error("图片链接重定向次数过多")
      const nextRaw = new URL(location, resolved.url).toString()
      resolved = await resolveSafeRemoteUrl(nextRaw)
      continue
    }

    if (!response.ok) {
      await response.body?.cancel().catch(() => undefined)
      throw new Error(`下载失败（HTTP ${response.status}）`)
    }

    const contentType = (response.headers.get("content-type") || "").split(";")[0].trim().toLowerCase()
    if (!contentType.startsWith("image/")) {
      await response.body?.cancel().catch(() => undefined)
      throw new Error("链接返回的内容不是图片")
    }

    const declaredLength = Number(response.headers.get("content-length") || 0)
    if (Number.isFinite(declaredLength) && declaredLength > maxBytes) {
      await response.body?.cancel().catch(() => undefined)
      throw new Error("图片超过 40MB 上限")
    }

    const buffer = await readResponseWithByteLimit(response, maxBytes)
    return { finalUrl: resolved.url, buffer, contentType }
  }

  throw new Error("图片链接重定向次数过多")
}
