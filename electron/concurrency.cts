/**
 * 并发控制器：限制同时运行的异步任务数量，防止海量目录扫描或图片缩放耗尽文件句柄 / CPU。
 * 不依赖 Electron API，便于直接在 Node 单元测试中复用验证。
 */
export type ConcurrencyLimiter = <T>(task: () => Promise<T>) => Promise<T>

export function createConcurrencyLimiter(limit: number): ConcurrencyLimiter {
  const maxConcurrency = Math.max(1, Math.floor(limit))
  let active = 0
  const waiters: Array<() => void> = []

  return async <T,>(task: () => Promise<T>): Promise<T> => {
    if (active >= maxConcurrency) {
      await new Promise<void>((resolve) => {
        waiters.push(resolve)
      })
    } else {
      active += 1
    }
    try {
      return await task()
    } finally {
      // 直接移交占用的槽位，排队任务恢复前仍计入 active。
      const next = waiters.shift()
      if (next) next()
      else active -= 1
    }
  }
}

/**
 * 带条数与总字节双上限的内存 LRU 缓存，用于缓存近期生成的缩略图响应体。
 */
export class ByteLruCache<V extends { byteLength: number }> {
  private readonly maxEntries: number
  private readonly maxBytes: number
  private readonly store = new Map<string, V>()
  private totalBytes = 0

  constructor(maxEntries = 200, maxBytes = 32 * 1024 * 1024) {
    this.maxEntries = Math.max(1, Math.floor(maxEntries))
    this.maxBytes = Math.max(1, Math.floor(maxBytes))
  }

  get size() {
    return this.store.size
  }

  get bytes() {
    return this.totalBytes
  }

  get(key: string): V | undefined {
    const value = this.store.get(key)
    if (value === undefined) return undefined
    // 命中后移动到末尾，维持最近使用顺序
    this.store.delete(key)
    this.store.set(key, value)
    return value
  }

  set(key: string, value: V): boolean {
    if (value.byteLength <= 0 || value.byteLength > this.maxBytes) {
      return false
    }
    const existing = this.store.get(key)
    if (existing !== undefined) {
      this.totalBytes -= existing.byteLength
      this.store.delete(key)
    }
    while (this.store.size >= this.maxEntries || this.totalBytes + value.byteLength > this.maxBytes) {
      const oldestKey = this.store.keys().next().value
      if (oldestKey === undefined) break
      const oldest = this.store.get(oldestKey)
      this.store.delete(oldestKey)
      if (oldest !== undefined) {
        this.totalBytes -= oldest.byteLength
      }
    }
    this.store.set(key, value)
    this.totalBytes += value.byteLength
    return true
  }
}

/**
 * 解析并规范化 `media://` 查询参数 `w`：
 * 非法或非正数返回 `null`；合法宽度夹取到 [64, 1600] 并向上对齐到 32px 步进以提高缓存命中率。
 */
export function parseThumbnailWidth(raw: string | null): number | null {
  if (!raw) return null
  const parsed = Number(raw)
  if (!Number.isFinite(parsed) || parsed <= 0) return null
  const clamped = Math.min(1600, Math.max(64, Math.round(parsed)))
  return Math.ceil(clamped / 32) * 32
}
