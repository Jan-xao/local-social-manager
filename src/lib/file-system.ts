export { mediaTypeOf, parseDateFolderName, displayTitleOfFolderName } from "../../electron/library-names.cjs"
import type { MediaItem, NewMediaFile, WorkItem } from "@/types/media"
import type { DesktopApi, DraftMediaInput, PdfWatermarkSettings, ScannedWork } from "@/types/desktop"

/**
 * 取出 Electron 预加载脚本注入的桌面 API。
 *
 * 直接用浏览器打开 Vite 开发服务器（npm run dev）时不存在 window.desktop，
 * 这里统一抛出可读的中文提示，避免暴露原始 undefined 读取报错。
 */
export function desktopApi(): DesktopApi {
  if (!window.desktop) {
    throw new Error("当前为网页预览模式，无法访问本地文件夹。请改用桌面版启动：npm run electron:dev（开发）或 npm run electron:start（正式）。")
  }
  return window.desktop
}

const fileNameCollator = new Intl.Collator("zh-CN", { numeric: true, sensitivity: "base" })

function compareFilesByName(left: MediaItem, right: MediaItem) {
  return fileNameCollator.compare(left.name, right.name) || fileNameCollator.compare(left.path, right.path)
}

/**
 * 把磁盘绝对路径转成可以直接喂给 <img> / <video> 的地址。
 *
 * 路径用 base64url 承载，所以中文、空格、#、?、| 等字符都不需要额外转义；
 * 对应的解码与文件读取由主进程的 media:// 协议处理器完成（支持 Range，视频可拖动）。
 *
 * version：内容版本（一般传文件的 modified 时间戳）。保存后文件名可能不变但内容已更新
 * （如 0.jpg 换成了另一张图），src 字符串若完全相同，React 不会重设、浏览器也不会重新加载，
 * 界面就会一直显示旧图的缓存；带上版本参数让 URL 随内容变化，强制重新加载。
 */
function encodeBase64UrlPath(absolutePath: string) {
  const bytes = new TextEncoder().encode(absolutePath)
  let binary = ""
  for (const byte of bytes) binary += String.fromCharCode(byte)
  return btoa(binary).replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "")
}

export function mediaUrl(absolutePath: string, version?: number) {
  const base64 = encodeBase64UrlPath(absolutePath)
  // base64url 字符集不含「?」，可直接拼查询串；协议处理器只读 pathname，查询参数会被忽略
  return version === undefined ? `media://f/${base64}` : `media://f/${base64}?v=${version}`
}

/** 生成带缩略图宽度参数 `w` 的 media:// 地址，用于网格/列表封面加速解码与降低内存占用 */
export function mediaThumbUrl(absolutePath: string, width: number, version?: number) {
  const base64 = encodeBase64UrlPath(absolutePath)
  const w = Math.max(64, Math.round(width))
  return version === undefined ? `media://f/${base64}?w=${w}` : `media://f/${base64}?v=${version}&w=${w}`
}

/**
 * 把主进程扫描出的原始作品结构聚合成界面使用的 WorkItem：
 * 文件按名称自然排序（中文/数字友好），并派生图片、视频、TXT 分组与总大小、最近修改时间。
 */
function buildWork(
  title: string,
  dateLabel: string,
  dateKey: string | null,
  directoryName: string,
  path: string,
  absolutePath: string,
  files: MediaItem[],
): WorkItem {
  const sortedFiles = [...files].sort(compareFilesByName)
  const imageFiles = sortedFiles.filter((file) => file.type === "image")
  const videoFiles = sortedFiles.filter((file) => file.type === "video")
  const textFiles = sortedFiles.filter((file) => file.type === "text")
  const primaryText = textFiles.map((file) => file.text.trim()).filter(Boolean).join("\n\n")

  return {
    id: path,
    title,
    path,
    absolutePath,
    dateLabel: dateKey ?? dateLabel,
    dateKey,
    directoryName,
    files: sortedFiles,
    imageFiles,
    videoFiles,
    textFiles,
    primaryText,
    size: sortedFiles.reduce((total, file) => total + file.size, 0),
    modified: sortedFiles.reduce((latest, file) => Math.max(latest, file.modified), 0),
  }
}

/**
 * 目录结构约定（v2）：
 * 所选根目录 / works / 日期 / 作品标题 / 文案 TXT + 图片/视频
 * 所选根目录 / data / records / YYYY-MM.jsonl（操作记录）
 * 所选根目录 / .library.json（结构版本与目录名配置）
 *
 * 旧结构（日期目录直接位于根目录）仍可扫描，由用户在界面点击「整理目录」迁移。
 * 只有日期目录下的子文件夹才识别为作品；直接散落在日期目录下的文件一律忽略。
 * 真正的磁盘遍历在主进程完成（electron/library.cts 的 scanLibrary），
 * 这里只负责把返回的原始结构聚合成界面需要的 WorkItem。
 */
export async function scanWorkLibrary(rootPath: string): Promise<WorkItem[]> {
  const scanned: ScannedWork[] = await desktopApi().scanLibrary(rootPath)

  return scanned.map((work) =>
    buildWork(work.title, work.dateLabel, work.dateKey, work.directoryName, work.path, work.absolutePath, work.files))
}

/** 读取作品库目录结构（新结构 / 旧结构 / 空库），用于决定是否展示「整理目录」入口 */
export async function getLibraryStructureInfo(rootPath: string) {
  return window.desktop.libraryStructure(rootPath)
}

/** 一键整理目录：把根目录下的日期文件夹移入 works/，并创建 data/records/ */
export async function migrateLibraryStructure(rootPath: string) {
  return window.desktop.migrateLibrary(rootPath)
}

/**
 * 追加一条关键操作记录（写入 <库>/data/records/YYYY-MM.jsonl）。
 * 记录失败不影响主流程：这里吞掉异常并打印警告，避免日志问题打断用户操作。
 */
export async function recordLibraryEvent(
  rootPath: string | null | undefined,
  action: string,
  detail?: Record<string, unknown>,
) {
  if (!rootPath) return
  try {
    await window.desktop.recordEvent(rootPath, action, detail)
  } catch (error) {
    console.warn("[records] 写入操作记录失败：", error)
  }
}

/** 写入 TXT 文件内容，返回更新后的媒体项 */
export async function writeTextFile(item: MediaItem, text: string): Promise<MediaItem> {
  const { size, modified } = await window.desktop.writeTextFile(item.absolutePath, text)

  return {
    ...item,
    text,
    size,
    modified,
  }
}

/** 删除单个媒体文件 */
export async function deleteMediaFile(item: MediaItem) {
  await window.desktop.deleteFile(item.absolutePath)
}

/** 详情页草稿中的媒体来源：已扫描到的文件，或用户新挑选的文件 */
export type DraftMediaFile = MediaItem | NewMediaFile

/** 区分「已存在的媒体项」与「新挑选的文件」：新文件没有 id 字段 */
export function isMediaItem(file: DraftMediaFile): file is MediaItem {
  return "id" in file
}

/** 统一取出草稿媒体的落盘描述（主进程只需要文件名与绝对路径） */
function toDraftMediaInput(source: DraftMediaFile): DraftMediaInput {
  return { name: source.name, absolutePath: source.absolutePath }
}

/**
 * 由草稿新建作品。
 * 日期目录按规范化 dateKey 创建，作品文件夹名带隐藏时间戳后缀（磁盘命名规则在主进程实现），
 * 返回真实的父目录名与文件夹名，供调用方重新扫描后精准选中刚创建的作品。
 */
export async function createWorkFromDraft(
  rootPath: string,
  dateKey: string,
  title: string,
  orderedMedia: DraftMediaFile[],
  text: string,
): Promise<{ parentName: string; directoryName: string }> {
  return window.desktop.createWork({
    rootPath,
    dateKey,
    title,
    media: orderedMedia.map(toDraftMediaInput),
    text,
  })
}

/** 删除作品文件夹（递归移入系统废纸篓，可从废纸篓找回） */
export async function deleteWorkFolder(work: WorkItem) {
  await window.desktop.deleteWorkFolder(work.absolutePath)
}

/** Applies a detail-page draft only after the user confirms saving. */
export async function saveWorkDraft(
  work: WorkItem,
  rootPath: string,
  dateKey: string,
  newTitle: string,
  orderedMedia: DraftMediaFile[],
  textUpdates: Array<{ item: MediaItem; text: string }>,
): Promise<{ parentName: string; directoryName: string }> {
  return window.desktop.saveWorkDraft({
    workAbsPath: work.absolutePath,
    directoryName: work.directoryName,
    rootPath,
    dateKey,
    title: newTitle,
    currentDateKey: work.dateKey,
    currentTitle: work.title,
    media: orderedMedia.map(toDraftMediaInput),
    textUpdates: textUpdates.map((update) => ({ absolutePath: update.item.absolutePath, text: update.text })),
  })
}

function normalizeIpcError(error: unknown): never {
  if (error instanceof Error && (error.name === "AbortError" || error.message.includes("[ABORTED]"))) {
    throw new DOMException("操作已取消。", "AbortError")
  }
  throw error
}

/**
 * 多选打包：把若干作品按“作品标题/文件”的目录结构流式写入一个 zip 包（不含日期层级）。
 */
export async function packageWorksToZip(
  works: WorkItem[],
  onProgress?: (processedBytes: number, totalBytes: number) => void,
): Promise<{ fileName: string; fileCount: number; totalBytes: number }> {
  const unsubscribe = onProgress
    ? window.desktop.onZipProgress((progress) => onProgress(progress.processed, progress.total))
    : null

  try {
    const result = await window.desktop.packageWorksToZip(works.map((work) => ({
      title: work.title,
      dateLabel: work.dateLabel,
      files: work.files.map((file) => ({ name: file.name, absolutePath: file.absolutePath, size: file.size })),
    })))

    // 主进程返回 null 表示用户在系统保存框中点了取消
    if (!result) throw new DOMException("已取消打包。", "AbortError")

    return result
  } catch (error) {
    throw normalizeIpcError(error)
  } finally {
    unsubscribe?.()
  }
}

export function cancelZipPackaging() {
  return window.desktop.cancelZipPackaging()
}

/**
 * 作品是否可导出 PDF：必须至少有一张图片，且不能包含任何视频
 * （PDF 无法播放视频，所以含视频的作品不提供导出入口）。
 */
export function canExportWorkToPdf(work: WorkItem) {
  return work.imageFiles.length > 0 && work.videoFiles.length === 0
}

/** 把作品整理成主进程导出 PDF 所需的输入（只传图片，标题用于命名） */
export function toPdfWorkInput(work: WorkItem) {
  return {
    title: work.title,
    dateLabel: work.dateLabel,
    images: work.imageFiles.map((file) => ({ name: file.name, absolutePath: file.absolutePath })),
  }
}

/**
 * 导出单个作品为 PDF。
 * 主进程返回 null 表示用户在系统保存框中取消，这里翻译成 AbortError，调用方可静默处理。
 */
export async function exportWorkToPdf(work: WorkItem, settings: PdfWatermarkSettings) {
  try {
    const result = await window.desktop.exportWorkPdf(toPdfWorkInput(work), settings)
    if (!result) throw new DOMException("已取消导出。", "AbortError")
    return result
  } catch (error) {
    throw normalizeIpcError(error)
  }
}

/**
 * 批量导出作品为多个独立 PDF（每个作品一个文件）。
 * onProgress 回调参数：已完成作品数、总作品数、当前作品标题。
 */
export async function exportWorksToPdf(
  works: WorkItem[],
  settings: PdfWatermarkSettings,
  onProgress?: (processed: number, total: number, title: string) => void,
) {
  const unsubscribe = onProgress
    ? window.desktop.onPdfProgress((progress) => onProgress(progress.processed, progress.total, progress.title))
    : null

  try {
    const result = await window.desktop.exportWorksPdf(works.map(toPdfWorkInput), settings)
    // 用户取消选择保存目录
    if (!result) throw new DOMException("已取消导出。", "AbortError")
    return result
  } catch (error) {
    throw normalizeIpcError(error)
  } finally {
    unsubscribe?.()
  }
}

export function cancelPdfExport() {
  return window.desktop.cancelPdfExport()
}
