/**
 * 资产库（素材中心）主进程实现。
 *
 * 存储位置（随作品库一起迁移、备份）：
 *   作品库根目录 / data / assets / <uuid>.<ext>   图片文件本体
 *   作品库根目录 / data / assets / index.json     资产索引（名称、尺寸、哈希等）
 *
 * 设计要点：
 * 1) 资产归属于具体作品库，拷贝整个库即可完整备份素材；
 * 2) 用文件内容 sha256 去重，重复导入不会产生多份拷贝；
 * 3) 所有写操作串行执行，避免多次导入并发覆盖索引；
 * 4) 旧版本的全局资产（userData/assets）在首次读取时一次性复制进当前库，
 *    之后各库资产互不相关，后续新导入只写入当前库；
 * 5) 图片尺寸优先用 nativeImage 读取；SVG 等 nativeImage 不支持的类型记为 0，
 *    渲染层加载图片后会自行测量，不影响使用。
 */

import { app, clipboard, nativeImage, shell } from "electron"
import { createHash, randomUUID } from "node:crypto"
import * as fsp from "node:fs/promises"
import * as path from "node:path"

// 复用作品库的 data 目录约定：资产是库内数据的一部分
import { DATA_DIR_NAME } from "./library.cjs"
import { exportAssetFiles, type AssetExportFailure } from "./asset-export.cjs"
import { applyTagPatch, normalizeCategory, normalizeTagList } from "./asset-utils.cjs"
import { assertPathInside, fetchSafeRemoteImage, isSafePathSegment } from "./security.cjs"

/** 资产目录名（位于 <作品库>/data 下） */
const ASSETS_DIR_NAME = "assets"
/** 全局旧资产迁移标记：存在时不再重复尝试导入旧版 userData/assets */
const LEGACY_IMPORT_MARKER = ".imported-from-global"

/** 单个资产文件的大小上限（字节）：防止误导入超大图片拖慢界面 */
const MAX_ASSET_BYTES = 40 * 1024 * 1024

/** 支持的图片扩展名（与作品库扫描规则一致，额外支持 svg / ico） */
const IMAGE_EXTENSIONS = new Set(["jpg", "jpeg", "jfif", "png", "webp", "gif", "bmp", "avif", "svg", "ico"])

/** 网络图片 Content-Type → 文件扩展名映射 */
const MIME_EXTENSIONS: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/webp": "webp",
  "image/gif": "gif",
  "image/bmp": "bmp",
  "image/avif": "avif",
  "image/svg+xml": "svg",
  "image/x-icon": "ico",
  "image/vnd.microsoft.icon": "ico",
}

/** 索引文件中的单条记录（落盘结构，fileName 相对于 assets 目录） */
interface AssetRecord {
  /** 资产唯一 id（同时是磁盘文件名前缀） */
  id: string
  /** 展示名称（可重命名） */
  name: string
  /** 资产目录内的文件名 */
  fileName: string
  /** 原图宽度（像素）；无法解析时为 0 */
  width: number
  /** 原图高度（像素）；无法解析时为 0 */
  height: number
  /** 文件体积（字节） */
  size: number
  /** 文件内容 sha256，用于去重 */
  hash: string
  /** 分类名称；空字符串表示未分类 */
  category: string
  /** 标签列表（已规范化、去重） */
  tags: string[]
  /** 加入资产库的时间戳 */
  createdAt: number
}

/** 返回给渲染层的资产信息（path 为绝对路径，可直接交给 media:// 与画布元素） */
export interface AssetItem {
  id: string
  name: string
  path: string
  width: number
  height: number
  size: number
  /** 分类名称；空字符串表示未分类 */
  category: string
  /** 标签列表 */
  tags: string[]
  createdAt: number
}

/** 一次导入操作的结果 */
export interface AssetImportResult {
  /** 导入后的完整资产列表（按加入时间倒序） */
  assets: AssetItem[]
  /** 本次新增数量 */
  added: number
  /** 本次跳过数量（重复、格式不支持或文件不可读） */
  skipped: number
}

/** 批量修改分类 / 标签的补丁：标签三选一（setTags 优先） */
export interface AssetMetaPatch {
  /** 目标分类；留空表示未分类 */
  category?: string
  /** 追加标签 */
  addTags?: string[]
  /** 移除标签 */
  removeTags?: string[]
  /** 直接替换标签 */
  setTags?: string[]
}

/** 批量修改结果 */
export interface AssetMetaUpdateResult {
  assets: AssetItem[]
  updated: number
}

/** 批量删除失败条目 */
export interface AssetDeleteFailure {
  id: string
  name: string
  reason: string
}

/** 批量删除结果 */
export interface AssetBatchDeleteResult {
  assets: AssetItem[]
  deleted: number
  failed: AssetDeleteFailure[]
}

/** 批量导出结果 */
export interface AssetBatchExportResult {
  directory: string
  exported: number
  failed: AssetExportFailure[]
}

/** 批量操作进度：delete 为条目数，export 为字节数 */
export type AssetProgressCallback = (processed: number, total: number) => void

/** 校验作品库根路径：资产接口全部按库隔离，没有库就无法定位存储位置 */
function requireRootPath(rootPath: string) {
  const value = String(rootPath || "").trim()
  if (!value) throw new Error("尚未打开作品库，无法使用资产库")
  return value
}

/** 资产目录绝对路径：<库>/data/assets */
function assetsDirectory(rootPath: string) {
  return path.join(rootPath, DATA_DIR_NAME, ASSETS_DIR_NAME)
}

/** 索引文件绝对路径 */
function indexFilePath(rootPath: string) {
  return path.join(assetsDirectory(rootPath), "index.json")
}

/** 取小写扩展名（不含点） */
function extensionOf(name: string) {
  const index = name.lastIndexOf(".")
  return index < 0 ? "" : name.slice(index + 1).toLowerCase()
}

/** 把落盘记录转成渲染层可用的资产信息 */
function toItem(rootPath: string, record: AssetRecord): AssetItem {
  return {
    id: record.id,
    name: record.name,
    // 文件名由主进程生成，不含路径分隔符，直接拼接即可得到绝对路径
    path: path.join(assetsDirectory(rootPath), record.fileName),
    width: record.width,
    height: record.height,
    size: record.size,
    category: record.category,
    tags: record.tags,
    createdAt: record.createdAt,
  }
}

/** 按加入时间倒序排列 */
function sortItems(items: AssetItem[]) {
  return items.slice().sort((left, right) => right.createdAt - left.createdAt)
}

/** 读取索引；文件损坏或不存在时返回空数组，保证资产库可用 */
async function readRecords(rootPath: string): Promise<AssetRecord[]> {
  try {
    const raw = await fsp.readFile(indexFilePath(rootPath), "utf8")
    const parsed = JSON.parse(raw) as { items?: unknown } | null
    if (!Array.isArray(parsed?.items)) return []
    // 逐条校验必需字段，过滤历史脏数据；旧索引缺少分类/标签时补默认值
    return (parsed!.items as AssetRecord[])
      .filter(
        (record) =>
          Boolean(record) &&
          typeof record.id === "string" &&
          typeof record.name === "string" &&
          isSafePathSegment(record.fileName) &&
          typeof record.hash === "string",
      )
      .map((record) => ({
        ...record,
        category: normalizeCategory(record.category),
        tags: normalizeTagList(record.tags),
      }))
  } catch {
    return []
  }
}

/** 原子写入索引：先写临时文件再改名，避免写入中断留下半截 JSON */
async function writeRecords(rootPath: string, records: AssetRecord[]) {
  const directory = assetsDirectory(rootPath)
  await fsp.mkdir(directory, { recursive: true })
  const target = indexFilePath(rootPath)
  const temporary = `${target}.tmp`
  await fsp.writeFile(temporary, JSON.stringify({ items: records }, null, 2), "utf8")
  await fsp.rename(temporary, target)
}

/**
 * 串行队列：所有读写索引的操作按调用顺序执行。
 * 导入多张图片或同时点击多个按钮时，不会出现索引互相覆盖导致资产丢失。
 */
let taskQueue: Promise<unknown> = Promise.resolve()
function enqueue<T>(task: () => Promise<T>): Promise<T> {
  const next = taskQueue.then(task, task)
  // 单个任务失败不影响后续任务继续排队
  taskQueue = next.catch(() => undefined)
  return next
}

/** 内部使用：把记录列表转成资产列表，并剔除磁盘上已不存在的文件 */
async function resolveItems(rootPath: string, records: AssetRecord[]) {
  const checks = await Promise.all(
    records.map(async (record) => {
      try {
        // 索引存在但文件被手动删除时，同样视为失效记录
        await fsp.access(path.join(assetsDirectory(rootPath), record.fileName))
        return record
      } catch {
        return null
      }
    }),
  )
  const valid = checks.filter((record): record is AssetRecord => record !== null)
  // 有失效记录时顺带清理索引，避免每次列表都重复检查
  if (valid.length !== records.length) await writeRecords(rootPath, valid)
  return sortItems(valid.map((record) => toItem(rootPath, record)))
}

/**
 * 旧版本资产库位于 app.getPath("userData")/assets（全局）。
 * 首次读取某个作品库时把旧资产复制进 <库>/data/assets，并用标记文件保证只尝试一次。
 * 复制而不是移动：多个作品库都可以各自获得一份旧素材。
 */
async function importLegacyGlobalAssetsOnce(rootPath: string, records: AssetRecord[]) {
  const marker = path.join(assetsDirectory(rootPath), LEGACY_IMPORT_MARKER)
  try {
    // 已有标记：本次库已经处理过，直接返回
    await fsp.access(marker)
    return records
  } catch {
    // 没有标记：继续执行一次性导入
  }

  // 当前库已经有资产时不导入，避免把旧素材混进用户正在使用的库
  if (records.length === 0) {
    const legacyDirectory = path.join(app.getPath("userData"), "assets")
    try {
      const raw = await fsp.readFile(path.join(legacyDirectory, "index.json"), "utf8")
      const parsed = JSON.parse(raw) as { items?: AssetRecord[] } | null
      const legacyRecords = Array.isArray(parsed?.items) ? parsed.items : []
      await fsp.mkdir(assetsDirectory(rootPath), { recursive: true })
      for (const record of legacyRecords) {
        try {
          if (!record || !isSafePathSegment(record.fileName)) continue
          const sourceFile = assertPathInside(legacyDirectory, path.join(legacyDirectory, record.fileName), "旧资产文件")
          const targetFile = assertPathInside(assetsDirectory(rootPath), path.join(assetsDirectory(rootPath), record.fileName), "迁移资产文件")
          const buffer = await fsp.readFile(sourceFile)
          // 按内容哈希去重，避免与用户新导入的图片重复
          const hash = createHash("sha256").update(buffer).digest("hex")
          if (records.some((item) => item.hash === hash)) continue
          await fsp.writeFile(targetFile, buffer)
          records.push({
            ...record,
            hash,
            category: normalizeCategory(record.category),
            tags: normalizeTagList(record.tags),
          })
        } catch {
          // 单个旧文件缺失/不可读：跳过，不影响其余素材
        }
      }
      if (records.length > 0) await writeRecords(rootPath, records)
    } catch {
      // 没有旧资产或旧索引损坏：视为无需迁移
    }
  }

  // 写入标记：无论是否真的导入了内容，都不再重复尝试
  await fsp.mkdir(assetsDirectory(rootPath), { recursive: true })
  await fsp.writeFile(marker, String(Date.now()), "utf8")
  return records
}

/** 读取资产列表（按加入时间倒序）；首次读取会迁移旧版全局资产 */
export function listAssets(rootPath: string): Promise<AssetItem[]> {
  const root = requireRootPath(rootPath)
  return enqueue(async () => {
    const records = await readRecords(root)
    const merged = await importLegacyGlobalAssetsOnce(root, records)
    return resolveItems(root, merged)
  })
}

/**
 * 把一个图片 Buffer 追加到资产库。
 * 返回 null 表示重复（哈希已存在）。
 */
async function appendBuffer(rootPath: string, records: AssetRecord[], buffer: Buffer, name: string, extensionHint?: string) {
  // 内容哈希：同一张图片无论文件名/来源如何，只保留一份
  const hash = createHash("sha256").update(buffer).digest("hex")
  if (records.some((record) => record.hash === hash)) return null

  // 扩展名优先使用调用方给出的线索（网络图片用 Content-Type），其次看文件名
  const extension = (extensionHint || "png").replace(/[^a-z0-9]/gi, "").toLowerCase() || "png"
  const id = randomUUID()
  const fileName = `${id}.${extension}`
  await fsp.mkdir(assetsDirectory(rootPath), { recursive: true })
  await fsp.writeFile(path.join(assetsDirectory(rootPath), fileName), buffer)

  // nativeImage 无法解析的格式（如 SVG）宽度高度记 0，由渲染层加载后测量
  const image = nativeImage.createFromBuffer(buffer)
  const size = image.isEmpty() ? { width: 0, height: 0 } : image.getSize()

  const record: AssetRecord = {
    id,
    // 名称去掉扩展名并截断，避免过长名称撑坏列表
    name: (name || "未命名素材").trim().slice(0, 60),
    fileName,
    width: Math.max(0, Math.round(size.width)),
    height: Math.max(0, Math.round(size.height)),
    size: buffer.length,
    hash,
    // 新导入的资产默认未分类、无标签，可在批量操作里统一整理
    category: "",
    tags: [],
    createdAt: Date.now(),
  }
  records.push(record)
  return record
}

/** 把本地图片文件导入资产库（支持多选） */
export function importAssetFiles(rootPath: string, paths: string[]): Promise<AssetImportResult> {
  const root = requireRootPath(rootPath)
  return enqueue(async () => {
    const records = await readRecords(root)
    let added = 0
    let skipped = 0
    for (const filePath of paths) {
      try {
        const stat = await fsp.stat(filePath)
        // 只接受图片文件，并且不超过体积上限
        if (!stat.isFile() || stat.size > MAX_ASSET_BYTES || !IMAGE_EXTENSIONS.has(extensionOf(filePath))) {
          skipped += 1
          continue
        }
        const buffer = await fsp.readFile(filePath)
        const name = path.basename(filePath, path.extname(filePath))
        const record = await appendBuffer(root, records, buffer, name, extensionOf(filePath))
        if (record) added += 1
        else skipped += 1
      } catch {
        // 单个文件读取失败不影响其余文件导入
        skipped += 1
      }
    }
    if (added > 0) await writeRecords(root, records)
    return { assets: await resolveItems(root, records), added, skipped }
  })
}

/** 从网络链接导入图片（仅支持公网 http/https 图片，内置 SSRF 拦截、超时与流式体积限制） */
export function importAssetFromUrl(rootPath: string, rawUrl: string): Promise<AssetImportResult> {
  const root = requireRootPath(rootPath)
  return enqueue(async () => {
    const { finalUrl, buffer, contentType } = await fetchSafeRemoteImage(
      rawUrl,
      undefined,
      { maxBytes: MAX_ASSET_BYTES, timeoutMs: 20_000, maxRedirects: 5 },
    )

    // 从最终 URL 路径最后一段安全提取名称（防止畸形百分号编码抛出 URIError）
    const rawSegment = finalUrl.pathname.split("/").pop() || ""
    let decodedSegment = rawSegment
    try {
      decodedSegment = decodeURIComponent(rawSegment)
    } catch {
      decodedSegment = rawSegment
    }
    const name = decodedSegment ? path.basename(decodedSegment, path.extname(decodedSegment)) : "网络图片"

    const records = await readRecords(root)
    const record = await appendBuffer(root, records, buffer, name, MIME_EXTENSIONS[contentType])
    if (record) await writeRecords(root, records)
    return {
      assets: await resolveItems(root, records),
      added: record ? 1 : 0,
      skipped: record ? 0 : 1,
    }
  })
}

/** 从系统剪贴板导入图片 */
export function importAssetFromClipboard(rootPath: string): Promise<AssetImportResult> {
  const root = requireRootPath(rootPath)
  return enqueue(async () => {
    const image = clipboard.readImage()
    if (image.isEmpty()) throw new Error("剪贴板中没有可用的图片")
    const records = await readRecords(root)
    const record = await appendBuffer(root, records, image.toPNG(), "剪贴板图片", "png")
    if (record) {
      // 剪贴板图片可能被多次导入：去重命中时直接返回现有列表
      await writeRecords(root, records)
    }
    return {
      assets: await resolveItems(root, records),
      added: record ? 1 : 0,
      skipped: record ? 0 : 1,
    }
  })
}

/** 删除资产：同时移除磁盘文件与索引记录 */
export function deleteAsset(rootPath: string, id: string): Promise<AssetItem[]> {
  const root = requireRootPath(rootPath)
  return enqueue(async () => {
    const records = await readRecords(root)
    const target = records.find((record) => record.id === id)
    const next = records.filter((record) => record.id !== id)
    if (target) {
      const assetsDir = assetsDirectory(root)
      const targetFile = assertPathInside(assetsDir, path.join(assetsDir, target.fileName), "资产文件路径")
      // force: true 表示文件已不存在时也不报错
      await fsp.rm(targetFile, { force: true })
      await writeRecords(root, next)
    }
    return resolveItems(root, next)
  })
}

/** 重命名资产（仅改展示名称，磁盘文件名保持不变） */
export function renameAsset(rootPath: string, id: string, name: string): Promise<AssetItem[]> {
  const root = requireRootPath(rootPath)
  return enqueue(async () => {
    const trimmed = String(name || "").trim().slice(0, 60)
    if (!trimmed) throw new Error("资产名称不能为空")
    const records = await readRecords(root)
    const next = records.map((record) => (record.id === id ? { ...record, name: trimmed } : record))
    await writeRecords(root, next)
    return resolveItems(root, next)
  })
}

/** 在访达 / 资源管理器中定位资产文件 */
export function revealAsset(rootPath: string, id: string): Promise<void> {
  const root = requireRootPath(rootPath)
  return enqueue(async () => {
    const records = await readRecords(root)
    const target = records.find((record) => record.id === id)
    if (!target) return
    const assetsDir = assetsDirectory(root)
    const targetFile = assertPathInside(assetsDir, path.join(assetsDir, target.fileName), "资产文件路径")
    shell.showItemInFolder(targetFile)
  })
}

/**
 * 批量修改分类 / 标签。
 * - 只更新 ids 中仍然存在的资产；
 * - category 只在补丁里出现时才修改；
 * - 标签按 applyTagPatch 的规则处理（setTags 优先于增删）。
 */
export function updateAssetsMeta(
  rootPath: string,
  ids: string[],
  patch: AssetMetaPatch,
): Promise<AssetMetaUpdateResult> {
  const root = requireRootPath(rootPath)
  return enqueue(async () => {
    const records = await readRecords(root)
    const idSet = new Set(ids)
    let updated = 0
    const next = records.map((record) => {
      if (!idSet.has(record.id)) return record
      updated += 1
      return {
        ...record,
        category: patch.category !== undefined ? normalizeCategory(patch.category) : record.category,
        tags: applyTagPatch(record.tags, patch),
      }
    })
    if (updated > 0) await writeRecords(root, next)
    return { assets: await resolveItems(root, next), updated }
  })
}

/**
 * 批量删除资产：逐个删除磁盘文件并统计失败项。
 * onProgress 按「已处理条目 / 总数」回调，前端据此展示进度。
 */
export function deleteAssets(
  rootPath: string,
  ids: string[],
  onProgress?: AssetProgressCallback,
): Promise<AssetBatchDeleteResult> {
  const root = requireRootPath(rootPath)
  return enqueue(async () => {
    const records = await readRecords(root)
    const idSet = new Set(ids)
    const remaining: AssetRecord[] = []
    const failed: AssetDeleteFailure[] = []
    let deleted = 0
    let processed = 0
    // 进度总数只统计索引里真实存在的目标，避免传入失效 id 时进度永远到不了 100%
    const total = records.filter((record) => idSet.has(record.id)).length
    onProgress?.(0, total)

    for (const record of records) {
      // 不在本次删除范围内：原样保留
      if (!idSet.has(record.id)) {
        remaining.push(record)
        continue
      }
      try {
        const assetsDir = assetsDirectory(root)
        const targetFile = assertPathInside(assetsDir, path.join(assetsDir, record.fileName), "资产文件路径")
        // force: true 表示文件已不存在时也视为删除成功
        await fsp.rm(targetFile, { force: true })
        deleted += 1
      } catch (error) {
        failed.push({
          id: record.id,
          name: record.name,
          reason: error instanceof Error ? error.message : String(error),
        })
        // 删除失败的记录继续保留在索引里，避免界面把仍然存在的文件"删掉"
        remaining.push(record)
      }
      processed += 1
      onProgress?.(processed, total)
    }

    if (deleted > 0) await writeRecords(root, remaining)
    return { assets: await resolveItems(root, remaining), deleted, failed }
  })
}

/** 批量导出：把选中的资产复制到指定目录，onProgress 按字节数回调 */
export function exportAssetsToDirectory(
  rootPath: string,
  ids: string[],
  directory: string,
  onProgress?: AssetProgressCallback,
): Promise<AssetBatchExportResult> {
  const root = requireRootPath(rootPath)
  return enqueue(async () => {
    const records = await readRecords(root)
    const idSet = new Set(ids)
    const assetsDir = assetsDirectory(root)
    const entries = records
      .filter((record) => idSet.has(record.id))
      .map((record) => ({
        name: record.name,
        fileName: record.fileName,
        sourcePath: assertPathInside(assetsDir, path.join(assetsDir, record.fileName), "资产文件路径"),
        size: record.size,
      }))
    const outcome = await exportAssetFiles(entries, directory, onProgress)
    return { directory, exported: outcome.exported, failed: outcome.failed }
  })
}
