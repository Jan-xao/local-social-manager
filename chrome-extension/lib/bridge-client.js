/**
 * 本地 Electron Bridge HTTP 客户端（供侧边栏使用）。
 * 所有鉴权请求统一通过 X-LSM-Token 请求头传递令牌，绝不把令牌拼接到 URL 查询串中。
 */

export const DEFAULT_BRIDGE_PORTS = Array.from({ length: 10 }, (_, index) => 17321 + index)

export function normalizeBridgeUrl(rawUrl) {
  const trimmed = typeof rawUrl === "string" ? rawUrl.trim() : ""
  if (!trimmed) return ""
  return trimmed.replace(/\/+$/, "")
}

async function fetchJson(url, options = {}) {
  const controller = new AbortController()
  const timeoutMs = options.timeoutMs ?? 6000
  const timer = setTimeout(() => controller.abort(), timeoutMs)
  try {
    const response = await fetch(url, {
      method: "GET",
      headers: options.headers ?? {},
      signal: controller.signal,
    })
    const payload = await response.json().catch(() => null)
    if (!response.ok) {
      const errorMessage =
        payload && typeof payload.error === "string" ? payload.error : `请求失败 (${response.status})`
      const error = new Error(errorMessage)
      error.status = response.status
      throw error
    }
    return payload
  } finally {
    clearTimeout(timer)
  }
}

export async function checkHealth(baseUrl) {
  const normalized = normalizeBridgeUrl(baseUrl)
  if (!normalized) return null
  try {
    const data = await fetchJson(`${normalized}/api/health`, { timeoutMs: 1500 })
    if (data && data.ok && data.app === "local-social-manager") {
      return { url: normalized, ...data }
    }
    return null
  } catch {
    return null
  }
}

/** 优先探测指定地址，不可达时自动扫描 127.0.0.1:17321..17330 */
export async function discoverBridgeUrl(preferredUrl = "") {
  const candidates = []
  const normalizedPreferred = normalizeBridgeUrl(preferredUrl)
  if (normalizedPreferred) {
    candidates.push(normalizedPreferred)
  }
  for (const port of DEFAULT_BRIDGE_PORTS) {
    const candidate = `http://127.0.0.1:${port}`
    if (!candidates.includes(candidate)) {
      candidates.push(candidate)
    }
  }

  for (const candidate of candidates) {
    const health = await checkHealth(candidate)
    if (health) {
      return health
    }
  }
  return null
}

function authHeaders(token) {
  return {
    "X-LSM-Token": typeof token === "string" ? token.trim() : "",
  }
}

export async function fetchLibraries(config) {
  const baseUrl = normalizeBridgeUrl(config.baseUrl)
  return fetchJson(`${baseUrl}/api/libraries`, {
    headers: authHeaders(config.token),
  })
}

export async function fetchWorks(config, params = {}) {
  const baseUrl = normalizeBridgeUrl(config.baseUrl)
  const url = new URL(`${baseUrl}/api/works`)
  if (params.rootId) url.searchParams.set("root", params.rootId)
  if (params.query) url.searchParams.set("q", params.query)
  if (params.type && params.type !== "all") url.searchParams.set("type", params.type)
  if (params.refresh) url.searchParams.set("refresh", "1")
  return fetchJson(url.toString(), {
    headers: authHeaders(config.token),
    timeoutMs: 15000,
  })
}

export async function fetchMediaBlob(config, fileId, options = {}) {
  const baseUrl = normalizeBridgeUrl(config.baseUrl)
  const url = new URL(`${baseUrl}/api/media/${encodeURIComponent(fileId)}`)
  if (options.thumb) {
    url.searchParams.set("thumb", "1")
    if (options.width) {
      url.searchParams.set("w", String(options.width))
    }
  }
  const response = await fetch(url.toString(), {
    method: "GET",
    headers: authHeaders(config.token),
  })
  if (!response.ok) {
    throw new Error(`读取媒体失败 (${response.status})`)
  }
  return response.blob()
}

export async function blobToBase64(blob) {
  const buffer = await blob.arrayBuffer()
  const bytes = new Uint8Array(buffer)
  const chunkSize = 0x8000
  let binary = ""
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    const slice = bytes.subarray(offset, offset + chunkSize)
    binary += String.fromCharCode(...slice)
  }
  return btoa(binary)
}
