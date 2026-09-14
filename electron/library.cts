/**
 * 主进程侧的本地作品库操作实现。
 *
 * 目录结构（v2）：
 *   作品库根目录 / works / 日期文件夹 / 作品文件夹（磁盘名「标题__YYYYMMDD-HHmmss」） / 文案.txt + 图片、视频
 *   作品库根目录 / data / records / YYYY-MM.jsonl   操作记录（逐行 JSON，追加写入）
 *   作品库根目录 / .library.json                    结构版本与目录名配置
 *
 * 兼容旧结构（v1）：日期文件夹直接位于根目录。
 * 旧库不会自动迁移，由用户在界面点击「整理目录」触发一次性移动；
 * 迁移前新建作品仍写入根目录，迁移后统一写入 works/。
 *
 * 只有日期目录下的【子文件夹】才被识别为作品，直接散落在日期目录下的文件一律忽略。
 */

import { shell } from "electron"
import * as fs from "node:fs"
import * as fsp from "node:fs/promises"
import * as path from "node:path"
import { createConcurrencyLimiter, type ConcurrencyLimiter } from "./concurrency.cjs"
import { assertPathInside, assertValidFilePath, isSafePathSegment } from "./security.cjs"

import { mediaTypeOf, displayTitleOfFolderName, parseDateFolderName, type MediaType } from "./library-names.cjs"
export { mediaTypeOf, displayTitleOfFolderName, parseDateFolderName, type MediaType }

/** 作品库元信息文件名：记录目录结构版本与各分类目录名，便于后续升级 */
export const LIBRARY_META_FILE = ".library.json"
/** 新结构下的作品目录名（日期文件夹的父级） */
export const WORKS_DIR_NAME = "works"
/** 应用数据目录名：存放操作记录等数据，定位类似后端数据库 */
export const DATA_DIR_NAME = "data"
/** 操作记录目录名（位于 data 下） */
export const RECORDS_DIR_NAME = "records"
/** 当前目录结构版本 */
const LIBRARY_STRUCTURE_VERSION = 2

/** 超过该大小的 TXT 不再读入正文（与原实现一致，避免大文件拖慢扫描） */
const maxIndexedTextBytes = 2_000_000

/** 作品文案固定写入该文件名 */
export const TEXT_FILE_NAME = "文案.txt"

/** 取带点的扩展名（含点，用于拼接生成的文件名） */
function extensionWithDot(name: string) {
  const index = name.lastIndexOf(".")
  return index < 0 ? "" : name.slice(index).toLowerCase()
}

/**
 * —— 目录结构（v2）——
 * 作品：<根>/works/<日期>/<作品文件夹>
 * 数据：<根>/data/records/YYYY-MM.jsonl（操作记录，后续可扩展其它数据子目录）
 * 元信息：<根>/.library.json
 */
export interface LibraryMeta {
  /** 固定标识：避免把用户自己的 JSON 文件误认为作品库配置 */
  kind: "local-social-manager-library"
  /** 目录结构版本：后续升级时据此执行迁移逻辑 */
  version: number
  /** 作品目录名（相对根目录，便于未来改名） */
  worksDir: string
  /** 数据目录名（相对根目录） */
  dataDir: string
  /** 首次初始化时间 */
  createdAt: number
}

/** 作品库当前处于哪种目录结构 */
export type LibraryStructure = "organized" | "legacy" | "empty"

/** 渲染层需要的结构信息：用于展示「整理目录」入口与迁移说明 */
export interface LibraryStructureInfo {
  /** organized = 已是 works/ 新结构；legacy = 日期文件夹仍在根目录；empty = 还没有作品 */
  structure: LibraryStructure
  /** 作品目录相对根目录的路径；legacy / empty 时为空字符串 */
  worksDir: string
  /** 数据目录相对根目录的路径 */
  dataDir: string
  /** 根目录下可识别为日期的文件夹数量（迁移说明用） */
  dateFolderCount: number
}

/** 一键整理目录的结果 */
export interface LibraryMigrationResult {
  /** 成功移动到 works/ 的日期文件夹数量 */
  moved: number
  /** 因同名冲突或权限问题未能移动的文件夹名 */
  failed: string[]
  worksDir: string
  dataDir: string
}

/** 读取作品库元信息；不存在或内容不合法时返回 null */
export async function readLibraryMeta(rootPath: string): Promise<LibraryMeta | null> {
  try {
    const raw = await fsp.readFile(path.join(rootPath, LIBRARY_META_FILE), "utf8")
    const parsed = JSON.parse(raw) as Partial<LibraryMeta> | null
    if (parsed?.kind !== "local-social-manager-library") return null
    return {
      kind: "local-social-manager-library",
      version: Number(parsed.version) || LIBRARY_STRUCTURE_VERSION,
      worksDir: typeof parsed.worksDir === "string" && parsed.worksDir ? parsed.worksDir : WORKS_DIR_NAME,
      dataDir: typeof parsed.dataDir === "string" && parsed.dataDir ? parsed.dataDir : DATA_DIR_NAME,
      createdAt: Number(parsed.createdAt) || Date.now(),
    }
  } catch {
    return null
  }
}

/** 写入作品库元信息（原子写入）：先写临时文件再改名，防止中断导致 JSON 半截损坏 */
async function writeLibraryMeta(rootPath: string) {
  // 重复整理时保留首次创建时间
  const existing = await readLibraryMeta(rootPath)
  const meta: LibraryMeta = {
    kind: "local-social-manager-library",
    version: LIBRARY_STRUCTURE_VERSION,
    worksDir: WORKS_DIR_NAME,
    dataDir: DATA_DIR_NAME,
    createdAt: existing?.createdAt ?? Date.now(),
  }
  const target = path.join(rootPath, LIBRARY_META_FILE)
  const temporary = `${target}.tmp`
  await fsp.writeFile(temporary, JSON.stringify(meta, null, 2), "utf8")
  await fsp.rename(temporary, target)
}

/** 判断路径是否为已存在的目录 */
async function isDirectory(target: string) {
  try {
    return (await fsp.stat(target)).isDirectory()
  } catch {
    return false
  }
}

/** 统计根目录下可识别为日期的文件夹数量（用于判断旧结构与迁移说明） */
async function countRootDateFolders(rootPath: string) {
  try {
    const entries = await fsp.readdir(rootPath, { withFileTypes: true })
    return entries.filter((entry) => entry.isDirectory() && parseDateFolderName(entry.name)).length
  } catch {
    return 0
  }
}

/**
 * 检测作品库目录结构。
 * 优先级：元信息 > 已存在的 works/ > 根目录日期文件夹（旧结构）> 空库。
 */
export async function getLibraryStructure(rootPath: string): Promise<LibraryStructureInfo> {
  const meta = await readLibraryMeta(rootPath)
  if (meta) {
    // 已迁移的库也统计根目录残留：迁移部分失败时仍可再次点击「整理目录」补齐
    const leftovers = await countRootDateFolders(rootPath)
    return { structure: "organized", worksDir: meta.worksDir, dataDir: meta.dataDir, dateFolderCount: leftovers }
  }
  // 没有元信息但已经有 works/：视为新结构（兼容用户手动创建或早期版本）
  if (await isDirectory(path.join(rootPath, WORKS_DIR_NAME))) {
    const leftovers = await countRootDateFolders(rootPath)
    return { structure: "organized", worksDir: WORKS_DIR_NAME, dataDir: DATA_DIR_NAME, dateFolderCount: leftovers }
  }
  const dateFolderCount = await countRootDateFolders(rootPath)
  return {
    structure: dateFolderCount > 0 ? "legacy" : "empty",
    worksDir: "",
    dataDir: DATA_DIR_NAME,
    dateFolderCount,
  }
}

/**
 * 一键整理目录：创建 works/ 与 data/records/，把根目录下可识别为日期的文件夹移入 works/。
 * 同名目标已存在时不覆盖，记为失败返回，由界面提示用户手动处理。
 */
export async function migrateLibrary(rootPath: string): Promise<LibraryMigrationResult> {
  const worksAbsolutePath = path.join(rootPath, WORKS_DIR_NAME)
  await fsp.mkdir(worksAbsolutePath, { recursive: true })
  await fsp.mkdir(path.join(rootPath, DATA_DIR_NAME, RECORDS_DIR_NAME), { recursive: true })

  let moved = 0
  const failed: string[] = []
  let entries: fs.Dirent[] = []
  try {
    entries = await fsp.readdir(rootPath, { withFileTypes: true })
  } catch {
    entries = []
  }
  for (const entry of entries) {
    // 只移动日期文件夹；用户自己的其它文件夹一律不动
    if (!entry.isDirectory() || !parseDateFolderName(entry.name)) continue
    const source = path.join(rootPath, entry.name)
    const target = path.join(worksAbsolutePath, entry.name)
    // 目标已存在：不覆盖，交给用户决定
    if (await isDirectory(target)) {
      failed.push(entry.name)
      continue
    }
    try {
      // 同一父目录内 rename：不复制数据，速度快且可回滚
      await fsp.rename(source, target)
      moved += 1
    } catch {
      failed.push(entry.name)
    }
  }

  await writeLibraryMeta(rootPath)
  return { moved, failed, worksDir: WORKS_DIR_NAME, dataDir: DATA_DIR_NAME }
}

/**
 * 解析「写入作品」时应使用的作品目录：
 * - 新结构：返回 <根>/works；
 * - 旧结构：返回根目录（迁移前保持原状，避免两种结构混杂）；
 * - 空库：初始化 works/、data/records/ 与元信息后返回 <根>/works。
 */
async function resolveWorksDirectoryForWrite(rootPath: string) {
  const info = await getLibraryStructure(rootPath)
  if (info.structure === "organized") {
    return path.join(rootPath, info.worksDir || WORKS_DIR_NAME)
  }
  if (info.structure === "legacy") {
    return rootPath
  }
  // 全新作品库：第一次写入时创建完整结构
  const worksAbsolutePath = path.join(rootPath, WORKS_DIR_NAME)
  await fsp.mkdir(worksAbsolutePath, { recursive: true })
  await fsp.mkdir(path.join(rootPath, DATA_DIR_NAME, RECORDS_DIR_NAME), { recursive: true })
  await writeLibraryMeta(rootPath)
  return worksAbsolutePath
}

/** 把绝对路径换算成相对作品库根目录、统一用 “/” 分隔的路径（与扫描返回的 work.path 保持一致） */
function relativeToRoot(rootPath: string, absolutePath: string) {
  return path.relative(rootPath, absolutePath).split(path.sep).join("/")
}

/**
 * 追加一条操作记录到 <根>/data/records/YYYY-MM.jsonl。
 * 采用 JSONL（一行一条 JSON）便于追加写入与后续分析；文件按本地月份切分。
 */
export async function appendLibraryRecord(rootPath: string, action: string, detail?: Record<string, unknown>) {
  const meta = await readLibraryMeta(rootPath)
  const dataDir = meta?.dataDir || DATA_DIR_NAME
  const recordsDirectory = path.join(rootPath, dataDir, RECORDS_DIR_NAME)
  await fsp.mkdir(recordsDirectory, { recursive: true })
  const now = new Date()
  const monthKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`
  const line = `${JSON.stringify({ time: now.toISOString(), action, detail: detail ?? {} })}\n`
  await fsp.appendFile(path.join(recordsDirectory, `${monthKey}.jsonl`), line, "utf8")
}

/** 把 Date 格式化为本地时区的 YYYYMMDD-HHmmss（Windows 文件名不允许冒号，故不用冒号） */
function timestampForFolderName(date: Date) {
  const pad = (value: number) => String(value).padStart(2, "0")
  return `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
}

/** 主进程返回给渲染进程的单个媒体文件（相对路径统一用 “/” 分隔，保证与界面 id 一致） */
export interface ScannedFile {
  id: string
  name: string
  path: string
  absolutePath: string
  type: MediaType
  size: number
  modified: number
  text: string
}

/** 主进程返回给渲染进程的单个作品（只做原始罗列，聚合由渲染层的 buildWork 负责） */
export interface ScannedWork {
  dateLabel: string
  dateKey: string | null
  directoryName: string
  title: string
  path: string
  absolutePath: string
  files: ScannedFile[]
}

/** 并发读取单个作品文件夹下所有受支持的文件（所有磁盘 I/O 共用限流器避免描述符耗尽） */
async function scanSupportedFiles(
  directoryPath: string,
  currentRelativePath: string,
  limit: ConcurrencyLimiter = createConcurrencyLimiter(24),
): Promise<ScannedFile[]> {
  let entries: fs.Dirent[]
  try {
    entries = await limit(() => fsp.readdir(directoryPath, { withFileTypes: true }))
  } catch {
    // 子目录读取失败（权限/被删除）时跳过，不影响其余作品
    return []
  }

  const chunks = await Promise.all(
    entries.map(async (entry): Promise<ScannedFile[]> => {
      const nextRelativePath = `${currentRelativePath}/${entry.name}`
      const nextAbsolutePath = path.join(directoryPath, entry.name)

      if (entry.isDirectory()) {
        return scanSupportedFiles(nextAbsolutePath, nextRelativePath, limit)
      }
      // 只处理普通文件（符号链接等一律忽略，避免意外越界）
      if (!entry.isFile()) return []

      const type = mediaTypeOf(entry.name)
      if (!type) return []

      let stat: fs.Stats
      try {
        stat = await limit(() => fsp.stat(nextAbsolutePath))
      } catch {
        return []
      }

      let text = ""
      // 只对体积可控的 TXT 读取正文，用于搜索与卡片摘要展示
      if (type === "text" && stat.size < maxIndexedTextBytes) {
        try {
          text = await limit(() => fsp.readFile(nextAbsolutePath, "utf8"))
        } catch {
          text = ""
        }
      }

      return [
        {
          id: nextRelativePath,
          name: entry.name,
          path: nextRelativePath,
          absolutePath: nextAbsolutePath,
          type,
          size: stat.size,
          modified: stat.mtimeMs,
          text,
        },
      ]
    }),
  )

  return chunks.flat()
}

/**
 * 并发扫描一个作品目录下的「日期 / 作品」。
 * - pathPrefix：拼进 work.path 的前缀，保证 id 与库根相对路径一致；
 * - onlyDateFolders：为 true 时只接受能解析成日期的文件夹（扫描库根兜底时使用，
 *   避免把 works/、data/ 这类系统目录误当成日期目录）。
 */
async function scanWorksInDirectory(
  baseAbsolutePath: string,
  pathPrefix: string,
  onlyDateFolders: boolean,
  limit: ConcurrencyLimiter,
): Promise<ScannedWork[]> {
  let dateEntries: fs.Dirent[]
  try {
    dateEntries = await limit(() => fsp.readdir(baseAbsolutePath, { withFileTypes: true }))
  } catch {
    return []
  }

  const dateGroups = await Promise.all(
    dateEntries.map(async (dateEntry): Promise<ScannedWork[]> => {
      if (!dateEntry.isDirectory()) return []
      // 系统保留目录永远不当成作品日期目录
      if (dateEntry.name === WORKS_DIR_NAME || dateEntry.name === DATA_DIR_NAME) return []

      const dateLabel = dateEntry.name
      const dateKey = parseDateFolderName(dateLabel)
      if (onlyDateFolders && !dateKey) return []
      const dateAbsolutePath = path.join(baseAbsolutePath, dateLabel)

      let workEntries: fs.Dirent[]
      try {
        workEntries = await limit(() => fsp.readdir(dateAbsolutePath, { withFileTypes: true }))
      } catch {
        return []
      }

      const workList = await Promise.all(
        workEntries.map(async (workEntry): Promise<ScannedWork | null> => {
          // 只把子文件夹识别为作品，散文件直接跳过
          if (!workEntry.isDirectory()) return null

          const directoryName = workEntry.name
          const workPath = `${pathPrefix}${dateLabel}/${directoryName}`
          const workAbsolutePath = path.join(dateAbsolutePath, directoryName)
          const files = await scanSupportedFiles(workAbsolutePath, workPath, limit)
          if (files.length === 0) return null

          return {
            dateLabel,
            dateKey,
            directoryName,
            // 界面标题去掉磁盘时间戳后缀；directoryName 仍保留真实文件夹名供所有磁盘操作使用
            title: displayTitleOfFolderName(directoryName),
            path: workPath,
            absolutePath: workAbsolutePath,
            files,
          }
        }),
      )

      return workList.filter((item): item is ScannedWork => item !== null)
    }),
  )

  return dateGroups.flat()
}

/**
 * 扫描作品库。
 * - 旧结构 / 空库：扫描根目录下的「日期 / 作品」；
 * - 新结构：扫描 works/ 下的「日期 / 作品」，同时扫描根目录残留的日期文件夹，
 *   保证迁移部分失败时未移动的作品仍然可见（不会因为写入元信息而“消失”）。
 */
export async function scanLibrary(rootPath: string): Promise<ScannedWork[]> {
  // 全库扫描共享 24 路底层 I/O 并发控制器，兼顾扫描吞吐与文件句柄安全
  const limit = createConcurrencyLimiter(24)
  const info = await getLibraryStructure(rootPath)
  if (info.structure !== "organized") {
    // 与旧版保持一致：不强制日期格式，无法解析时 dateKey 为 null（仅影响按日期筛选）
    return scanWorksInDirectory(rootPath, "", false, limit)
  }
  const worksDir = info.worksDir || WORKS_DIR_NAME
  const [organized, leftovers] = await Promise.all([
    scanWorksInDirectory(path.join(rootPath, worksDir), `${worksDir}/`, false, limit),
    // 兜底扫描根目录：只认日期文件夹，且跳过 works/ 与 data/
    scanWorksInDirectory(rootPath, "", true, limit),
  ])
  return [...organized, ...leftovers]
}

/** 写入 TXT 文件，返回写入后的体积与修改时间 */
export async function writeTextFile(absolutePath: string, text: string) {
  await fsp.writeFile(absolutePath, text, "utf8")
  const stat = await fsp.stat(absolutePath)
  return { size: stat.size, modified: stat.mtimeMs }
}

/** 删除单个媒体文件（移入系统废纸篓，可从废纸篓找回） */
export async function deleteFile(absolutePath: string) {
  // trashItem 由系统搬进废纸篓；失败时直接抛错让界面提示，绝不退化成硬删除，避免误删无法挽回
  await shell.trashItem(absolutePath)
}

/** 删除整个作品文件夹（递归移入系统废纸篓，可从废纸篓找回） */
export async function deleteWorkFolder(absolutePath: string) {
  await shell.trashItem(absolutePath)
}

/** 判断路径是否已存在（相当于原实现的 directoryExists，NotFound 视为不存在） */
async function pathExists(target: string) {
  try {
    await fsp.access(target)
    return true
  } catch {
    return false
  }
}

/**
 * 解析出一个保证不冲突的磁盘作品文件夹名：标题__当前时间戳。
 * 同一秒内连建同名作品（或时间戳名意外已被占用）时，用 _2/_3… 序号兜底，
 * 因此「同标题重复创建」永远不会因为目录重名而失败。
 */
async function resolveUniqueWorkDirectoryName(parentAbsolutePath: string, title: string) {
  const baseName = `${title}__${timestampForFolderName(new Date())}`
  let candidate = baseName
  let suffix = 2
  while (await pathExists(path.join(parentAbsolutePath, candidate))) {
    candidate = `${baseName}_${suffix++}`
  }
  return candidate
}

export interface DraftMediaInput {
  name: string
  absolutePath: string
}

/**
 * 由草稿新建作品：目录名带隐藏时间戳后缀，从根本上允许同标题重复创建。
 * 写入失败时清掉本次新建的空壳目录，避免在磁盘上留垃圾文件夹。
 */
export async function createWork(
  rootPath: string,
  dateKey: string,
  title: string,
  orderedMedia: DraftMediaInput[],
  text: string,
): Promise<{ parentName: string; directoryName: string }> {
  const safeRoot = assertValidFilePath(rootPath, "作品库根路径")
  if (!isSafePathSegment(dateKey)) {
    throw new Error("日期目录名不合法")
  }
  if (!isSafePathSegment(title)) {
    throw new Error("作品标题不合法")
  }
  // 作品写入位置：新结构为 <根>/works，旧结构为根目录，空库会在本次写入时初始化新结构
  const worksDirectory = await resolveWorksDirectoryForWrite(safeRoot)
  const dateAbsolutePath = assertPathInside(worksDirectory, path.join(worksDirectory, dateKey), "日期目录")
  await fsp.mkdir(dateAbsolutePath, { recursive: true })

  const directoryName = await resolveUniqueWorkDirectoryName(dateAbsolutePath, title)
  const workAbsolutePath = assertPathInside(dateAbsolutePath, path.join(dateAbsolutePath, directoryName), "作品目录")
  await fsp.mkdir(workAbsolutePath)

  try {
    await fsp.writeFile(path.join(workAbsolutePath, TEXT_FILE_NAME), text, "utf8")
    for (let index = 0; index < orderedMedia.length; index += 1) {
      const source = orderedMedia[index]
      // 与新顺序对应地落盘成 0、1、2… 保证磁盘顺序与界面顺序一致
      await fsp.copyFile(source.absolutePath, path.join(workAbsolutePath, `${index}${extensionWithDot(source.name)}`))
    }
  } catch (error) {
    await fsp.rm(workAbsolutePath, { recursive: true, force: true })
    throw error
  }

  // 返回父目录相对根目录的路径（如「works/2026-11-19」）与文件夹名：
  // 调用方用「父路径/文件夹名」即可拼出与扫描结果一致的 work.id
  return { parentName: relativeToRoot(safeRoot, dateAbsolutePath), directoryName }
}

/** 递归复制目录（跨设备移动时的降级方案） */
async function copyDirectory(sourcePath: string, targetPath: string) {
  await fsp.mkdir(targetPath, { recursive: true })
  const entries = await fsp.readdir(sourcePath, { withFileTypes: true })
  for (const entry of entries) {
    const from = path.join(sourcePath, entry.name)
    const to = path.join(targetPath, entry.name)
    if (entry.isDirectory()) await copyDirectory(from, to)
    else await fsp.copyFile(from, to)
  }
}

/** 移动目录；跨设备（EXDEV）时降级为「复制 + 删除原目录」 */
async function moveDirectory(sourcePath: string, targetPath: string) {
  try {
    await fsp.rename(sourcePath, targetPath)
    return
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EXDEV") throw error
  }
  await copyDirectory(sourcePath, targetPath)
  await fsp.rm(sourcePath, { recursive: true, force: true })
}

export interface SaveWorkDraftPayload {
  /** 作品文件夹的当前绝对路径 */
  workAbsPath: string
  /** 作品文件夹的当前磁盘名（用于判断是否需要重命名） */
  directoryName: string
  /** 作品库根目录绝对路径 */
  rootPath: string
  /** 保存后的日期（规范化 YYYY-MM-DD） */
  dateKey: string
  /** 保存后的标题（界面显示标题） */
  title: string
  /** 保存前的日期与标题，用于判断是否需要重命名/移动 */
  currentDateKey: string | null
  currentTitle: string
  /** 保存后按顺序排列的媒体（已存在的文件与新挑入的文件统一用绝对路径表示） */
  media: DraftMediaInput[]
  /** 需要写回的 TXT 内容 */
  textUpdates: Array<{ absolutePath: string; text: string }>
}

/** 列出作品文件夹里现有的图片/视频（递归子目录，排除本次即将写入的临时文件）。
 *  扫描端（scanSupportedFiles）会递归子目录，删除端也必须同样递归，
 *  否则子目录里的旧媒体删不掉、保存后又会以新编号复制一份，出现重复图片 */
async function listExistingMedia(workAbsPath: string) {
  const scanned = await scanSupportedFiles(workAbsPath, "")
  return scanned
    // 排除路径中任何一段以「.__作品管理器-」开头的文件/目录：
    // 覆盖本次写入的临时文件和保存期间的备份目录，避免旧媒体清单混入中间产物
    .filter((file) => !file.absolutePath.split(path.sep).some((segment) => segment.startsWith(".__作品管理器-")))
    .filter((file) => file.type === "image" || file.type === "video")
    .map((file) => file.absolutePath)
}

// 同一作品的备份与回滚必须串行；不同作品可并行保存。
const pendingSaves = new Map<string, Promise<unknown>>()

export async function saveWorkDraft(payload: SaveWorkDraftPayload) {
  const key = await fsp.realpath(assertPathInside(payload.rootPath, payload.workAbsPath, "作品目录"))
  const previous = pendingSaves.get(key)
  const save = () => persistWorkDraft(payload)
  const pending = previous ? previous.then(save, save) : save()
  pendingSaves.set(key, pending)
  try {
    return await pending
  } finally {
    if (pendingSaves.get(key) === pending) pendingSaves.delete(key)
  }
}

async function persistWorkDraft(payload: SaveWorkDraftPayload) {
  const { workAbsPath, directoryName, rootPath, dateKey, title, currentDateKey, currentTitle, media, textUpdates } = payload

  const safeRoot = assertValidFilePath(rootPath, "作品库根路径")
  const safeWorkAbs = assertPathInside(safeRoot, workAbsPath, "作品目录")
  if (!isSafePathSegment(dateKey)) {
    throw new Error("目标日期目录名不合法")
  }
  if (!isSafePathSegment(title)) {
    throw new Error("目标作品标题不合法")
  }
  if (!isSafePathSegment(directoryName)) {
    throw new Error("原作品目录名不合法")
  }

  const verifiedTextUpdates = textUpdates.map((update) => {
    const safeTextPath = assertPathInside(safeWorkAbs, update.absolutePath, "文本文件路径")
    if (path.extname(safeTextPath).toLowerCase() !== ".txt") {
      throw new Error("仅允许更新 TXT 文案文件")
    }
    return { absolutePath: safeTextPath, text: update.text }
  })

  const parentAbsolutePath = path.dirname(safeWorkAbs)
  const stamp = `${Date.now()}-${Math.random().toString(36).slice(2)}`
  const temporaryNames: string[] = []
  // 保存期间的备份目录：原有媒体先改名移到这里（同库内 rename 瞬时完成），
  // 保存全部成功后才真正删除；中途失败则原路移回，作品回到保存前的完整状态。
  // 放在库根目录下而不是作品文件夹内：避免被 moveDirectory 连带搬运、也不污染作品扫描结果
  const backupDirectoryPath = await fsp.mkdtemp(path.join(safeRoot, ".__作品管理器-备份-"))
  // 记录「原绝对路径 → 备份后路径」，回滚时逆向还原
  const backedUpFiles: Array<{ originalPath: string; backupPath: string }> = []
  // 已成功按 0、1、2… 序号落位的文件名：只有这些是本次保存真正写入的成果，
  // 回滚时才允许删除（绝不能按目标序号盲删，否则步骤 1 失败时会误删同名旧媒体）
  const promotedNames: string[] = []
  const textBackups = new Map<string, string | null>()
  // 记录保存后作品的真实磁盘位置（默认不变；发生重命名/移动时更新），返回给调用方用于重新选中
  // savedParentName 使用相对库根的路径（新结构形如「works/2026-11-19」），与扫描得到的 work.id 前缀一致
  let savedParentName = relativeToRoot(safeRoot, parentAbsolutePath)
  let savedDirectoryName = directoryName

  try {
    // 先记录「原有的图片/视频」，必须在写临时文件之前取，否则会把临时文件也当成旧文件删掉
    const existingMedia = await listExistingMedia(safeWorkAbs)

    // 仅修改文案时，大视频已在最终位置。仍核对完整媒体集合，保证增删、重排和旧库扁平化走原流程。
    const existingPaths = new Set(existingMedia)
    const mediaInPlace = existingMedia.length === media.length && media.every((file, index) =>
      existingPaths.has(file.absolutePath) &&
      file.absolutePath === path.join(safeWorkAbs, `${index}${extensionWithDot(file.name)}`),
    )
    if (!mediaInPlace) {
      // 1) 把草稿媒体按顺序写成临时文件（做成两份，避免中途失败丢内容）
      for (let index = 0; index < media.length; index += 1) {
        const source = media[index]
        const temporaryName = `.__作品管理器-${stamp}-${index}${extensionWithDot(source.name)}`
        temporaryNames.push(temporaryName)
        await fsp.copyFile(source.absolutePath, path.join(safeWorkAbs, temporaryName))
      }

      // 2) 原有图片/视频改名移入备份目录（加序号前缀避免不同子目录下的同名文件互相覆盖）
      for (let index = 0; index < existingMedia.length; index += 1) {
        const mediaPath = existingMedia[index]
        const backupPath = path.join(backupDirectoryPath, `${index}-${path.basename(mediaPath)}`)
        await fsp.rename(mediaPath, backupPath)
        backedUpFiles.push({ originalPath: mediaPath, backupPath })
      }

      // 3) 临时文件按新顺序改名为 0、1、2…
      for (let index = 0; index < temporaryNames.length; index += 1) {
        const temporaryName = temporaryNames[index]
        const promotedName = `${index}${extensionWithDot(media[index].name)}`
        await fsp.rename(path.join(safeWorkAbs, temporaryName), path.join(safeWorkAbs, promotedName))
        promotedNames.push(promotedName)
      }
    }

    // 同一文案可能被编辑多次，只备份事务开始时的内容。
    for (const update of verifiedTextUpdates) {
      if (!textBackups.has(update.absolutePath)) {
        const backup = path.join(backupDirectoryPath, `text-${textBackups.size}`)
        try {
          await fsp.copyFile(update.absolutePath, backup)
          textBackups.set(update.absolutePath, backup)
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error
          textBackups.set(update.absolutePath, null)
        }
      }
      await writeTextFile(update.absolutePath, update.text)
    }

    // 5) 日期或标题发生变化时，重命名 / 移动作品文件夹。
    // 比较的是「界面显示标题」（已去掉时间戳后缀），否则每次保存都会因后缀差异被误判成需要重命名
    if (dateKey !== currentDateKey || title !== currentTitle) {
      // 日期目录的父级就是当前作品所在的作品目录（新结构为 works，旧结构为库根）
      const worksBaseAbsolutePath = path.dirname(parentAbsolutePath)
      const targetParentAbsolutePath = dateKey === currentDateKey
        ? parentAbsolutePath
        : assertPathInside(worksBaseAbsolutePath, path.join(worksBaseAbsolutePath, dateKey), "目标日期目录")
      if (dateKey !== currentDateKey) await fsp.mkdir(targetParentAbsolutePath, { recursive: true })

      // 标题被修改：磁盘名重新生成为「新标题__当前时间戳」（同目标日期下也保证唯一）；
      // 只改日期、标题不变：沿用原文件夹名，老文件夹（无后缀）也不会被强加后缀
      const targetDirectoryName = title !== currentTitle
        ? await resolveUniqueWorkDirectoryName(targetParentAbsolutePath, title)
        : directoryName
      const targetWorkAbsolutePath = assertPathInside(
        targetParentAbsolutePath,
        path.join(targetParentAbsolutePath, targetDirectoryName),
        "目标作品目录",
      )

      // 父目录和名字都没变就没有移动必要（底线兜底，避免无谓的复制删除）
      if (
        path.resolve(targetParentAbsolutePath) !== path.resolve(parentAbsolutePath)
        || targetDirectoryName !== directoryName
      ) {
        await moveDirectory(safeWorkAbs, targetWorkAbsolutePath)
        // 移动后父目录就是按规范化 dateKey 获取/创建的日期目录，记录其相对库根路径
        savedParentName = relativeToRoot(safeRoot, targetParentAbsolutePath)
        savedDirectoryName = targetDirectoryName
      }
    }
  } catch (error) {
    const restoreErrors: unknown[] = []
    // 回滚 1：清掉本次保存写入的中间产物——未改名提升的临时文件 + 已成功提升的序号文件。
    // 只删真实由本次写入的文件，绝不按目标序号盲删，避免误删同名旧媒体
    for (const name of [...temporaryNames, ...promotedNames]) {
      try {
        await fsp.rm(path.join(safeWorkAbs, name), { force: true })
      } catch (restoreError) {
        restoreErrors.push(restoreError)
      }
    }
    for (const [original, backup] of textBackups) {
      try {
        if (backup) await fsp.copyFile(backup, original)
        else await fsp.rm(original, { force: true })
      } catch (restoreError) {
        restoreErrors.push(restoreError)
      }
    }
    for (const { originalPath, backupPath } of backedUpFiles) {
      try {
        await fsp.rename(backupPath, originalPath)
      } catch (restoreError) {
        restoreErrors.push(restoreError)
      }
    }
    if (restoreErrors.length) {
      throw new AggregateError([error, ...restoreErrors], `保存失败，未能完整恢复。备份位于 ${backupDirectoryPath}`)
    }
    await fsp.rm(backupDirectoryPath, { recursive: true, force: true })
    throw error
  }

  // 全部成功：作品已按草稿完整落盘，备份目录确定无用，真正删除
  await fsp.rm(backupDirectoryPath, { recursive: true, force: true })

  return { parentName: savedParentName, directoryName: savedDirectoryName }
}
