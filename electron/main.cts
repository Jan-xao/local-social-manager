/**
 * Electron 主进程入口。
 *
 * 职责：
 * 1) 注册自定义协议（app:// 加载渲染产物、media:// 提供磁盘媒体文件）
 * 2) 创建唯一窗口，开发模式连 Vite dev server，生产模式加载 app://bundle/index.html
 * 3) 注册全部 IPC handler，把渲染层的文件操作请求转发到 Node fs
 *
 * 渲染层（原有 React 应用）不直接接触任何 Node 能力，只通过 preload 暴露的
 * window.desktop.* 与主进程通信，确保 contextIsolation + sandbox 的安全边界。
 */

import { app, BrowserWindow, dialog, ipcMain, nativeTheme, shell } from "electron"
import * as fs from "node:fs"
import * as fsp from "node:fs/promises"
import * as path from "node:path"

import {
  appendLibraryRecord,
  createWork,
  deleteFile,
  deleteWorkFolder,
  getLibraryStructure,
  mediaTypeOf,
  migrateLibrary,
  saveWorkDraft,
  scanLibrary,
  writeTextFile,
  type DraftMediaInput,
  type SaveWorkDraftPayload,
} from "./library.cjs"
import {
  disposeThumbnailWorkers,
  getThumbnailForFile,
  registerAppProtocol,
  registerCustomSchemes,
  registerMediaProtocol,
} from "./protocol.cjs"
import {
  createBridgeServer,
  loadOrCreateBridgeToken,
  rotateBridgeToken,
  type BridgeServerHandle,
} from "./bridge.cjs"
import {
  deleteAsset,
  deleteAssets,
  exportAssetsToDirectory,
  importAssetFiles,
  importAssetFromClipboard,
  importAssetFromUrl,
  listAssets,
  renameAsset,
  revealAsset,
  updateAssetsMeta,
  type AssetMetaPatch,
} from "./assets.cjs"
import {
  AuthorizedRootsRegistry,
  assertValidFilePath,
  isAllowedMediaExtension,
  PASTED_IMAGE_EXTENSIONS,
} from "./security.cjs"
import { getLastDirectoryId, loadRecentDirectories, rememberDirectory, removeRecentDirectory } from "./store.cjs"
import { logError, logInfo, logWarn } from "./logger.cjs"
import { LibraryWatcherManager } from "./watcher.cjs"
import { packageWorksToZip, type ZipWorkInput } from "./zip.cjs"
import {
  exportWorkToPdf,
  exportWorksToPdf,
  type PdfWatermarkSettings,
  type PdfWorkInput,
} from "./pdf.cjs"

const gotSingleInstanceLock = app.requestSingleInstanceLock()
if (!gotSingleInstanceLock) {
  app.quit()
}

// 必须在 app ready 之前登记，否则自定义协议拿不到标准/安全上下文权限
if (gotSingleInstanceLock) {
  registerCustomSchemes()
}

process.on("uncaughtException", (error) => {
  logError("process", "未捕获同步异常 (uncaughtException)", error)
})

process.on("unhandledRejection", (reason) => {
  logError("process", "未处理 Promise 拒绝 (unhandledRejection)", reason)
})

/** 当前主窗口；对话框需要它作为父窗口以便正确弹出为模态 */
let mainWindow: BrowserWindow | null = null

/** 作品库本地变更监听器 */
const libraryWatcher = new LibraryWatcherManager()

/** 当前激活的作品库根目录（供本地 Bridge 服务优先展示） */
let currentActiveRootPath: string | null = null

/** 仅本机可见的 Chrome 插件 Bridge 句柄 */
let bridgeHandle: BridgeServerHandle | null = null

function getBridgeConfigPath(): string {
  return path.join(app.getPath("userData"), "bridge-config.json")
}

/** 进行中的打包 / PDF 导出取消控制器 */
let activeZipAbort: AbortController | null = null
let activePdfAbort: AbortController | null = null

/** 已授权作品库根目录注册表：限制写/删类 IPC 只作用于用户主动打开过的作品库内 */
const authorizedRoots = new AuthorizedRootsRegistry()

const MAX_PERSISTED_MEDIA_FILES = 200
const persistedMediaFileSet = new Set<string>()

function getAuthorizedMediaStorePath(): string {
  return path.join(app.getPath("userData"), "authorized-media-files.json")
}

async function loadPersistedAuthorizedMediaFiles(): Promise<void> {
  try {
    const raw = await fsp.readFile(getAuthorizedMediaStorePath(), "utf8")
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return
    const validPaths = parsed.filter((item): item is string => typeof item === "string" && item.trim().length > 0)
    for (const item of validPaths.slice(-MAX_PERSISTED_MEDIA_FILES)) {
      persistedMediaFileSet.add(item)
    }
    authorizedRoots.authorizeReadFiles([...persistedMediaFileSet])
  } catch {
    // 首次启动尚无持久化记录或解析失败时静默忽略
  }
}

function persistAuthorizedMediaFiles(paths: string[]): void {
  let changed = false
  for (const item of paths) {
    if (typeof item !== "string" || !item.trim() || !isAllowedMediaExtension(item)) continue
    const resolved = path.resolve(item)
    if (!persistedMediaFileSet.has(resolved)) {
      persistedMediaFileSet.add(resolved)
      changed = true
    }
  }
  if (!changed) return
  // 超出上限时保留最近授权的条目，避免白名单文件无限增长
  while (persistedMediaFileSet.size > MAX_PERSISTED_MEDIA_FILES) {
    const oldest = persistedMediaFileSet.values().next().value
    if (oldest === undefined) break
    persistedMediaFileSet.delete(oldest)
  }
  const snapshot = [...persistedMediaFileSet]
  void fsp.writeFile(getAuthorizedMediaStorePath(), JSON.stringify(snapshot), "utf8").catch(() => {
    // 写入失败不影响当前会话内的正常授权使用
  })
}

/** 本次会话中通过保存/导出对话框生成的文件或目录，允许在访达/资源管理器中定位 */
const authorizedRevealPaths = new Set<string>()

function registerRevealPath(targetPath: string) {
  const resolved = path.resolve(targetPath)
  authorizedRevealPaths.add(resolved)
  try {
    authorizedRevealPaths.add(fs.realpathSync(resolved))
  } catch {
    // 目录或文件刚创建前如不可达，仅登记规范化路径
  }
}

function isRevealPathAuthorized(targetPath: string): boolean {
  const resolved = path.resolve(targetPath)
  if (authorizedRevealPaths.has(resolved)) return true
  try {
    return authorizedRevealPaths.has(fs.realpathSync(resolved))
  } catch {
    return false
  }
}

/** 本次会话产生的剪贴板粘贴临时文件，退出时统一清理 */
const sessionPasteFiles = new Set<string>()

function getPasteTempDir(): string {
  return path.join(app.getPath("temp"), "local-social-manager-paste")
}

/** 清理超过保留期的粘贴临时文件，避免临时目录长期膨胀 */
async function cleanupStalePasteFiles(pasteDir: string, maxAgeMs = 24 * 60 * 60 * 1000) {
  try {
    const entries = await fsp.readdir(pasteDir, { withFileTypes: true })
    const now = Date.now()
    await Promise.all(
      entries.map(async (entry) => {
        if (!entry.isFile() || !entry.name.startsWith("paste-")) return
        const target = path.join(pasteDir, entry.name)
        try {
          const stat = await fsp.stat(target)
          if (now - stat.mtimeMs > maxAgeMs) {
            await fsp.rm(target, { force: true })
          }
        } catch {
          // 单文件清理失败不影响其余文件
        }
      }),
    )
  } catch {
    // 临时目录尚未创建时忽略
  }
}

function assertPdfInputsReadable(works: PdfWorkInput[], settings: PdfWatermarkSettings) {
  for (const work of works) {
    if (!work || !Array.isArray(work.images)) continue
    for (const img of work.images) {
      authorizedRoots.assertReadableMediaPath(img?.absolutePath, "PDF 底图")
    }
  }
  if (settings && Array.isArray(settings.elements)) {
    for (const element of settings.elements) {
      if (element?.type === "image" && typeof element.imagePath === "string" && element.imagePath.trim()) {
        authorizedRoots.assertReadableMediaPath(element.imagePath, "PDF 水印图片")
      }
    }
  }
}

const MAX_PASTED_IMAGE_BYTES = 40 * 1024 * 1024
const MAX_SAVE_IMAGE_BYTES = 100 * 1024 * 1024

function isAllowedAppNavigation(targetUrl: string, devServerUrl?: string): boolean {
  try {
    const parsed = new URL(targetUrl)
    if (devServerUrl) {
      const devOrigin = new URL(devServerUrl).origin
      return parsed.origin === devOrigin
    }
    return parsed.protocol === "app:" && parsed.hostname === "bundle"
  } catch {
    return false
  }
}

function createWindow() {
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 1040,
    minHeight: 680,
    show: false,
    autoHideMenuBar: true,
    backgroundColor: nativeTheme.shouldUseDarkColors ? "#141414" : "#f7f7f5",
    title: "本地作品管理器",
    ...(process.platform === "darwin"
      ? {
          // hidden 模式配合 trafficLightPosition，让红绿灯贴近左上角
          titleBarStyle: "hidden" as const,
          trafficLightPosition: { x: 12, y: 12 },
        }
      : {}),
    webPreferences: {
      // 渲染进程与 preload 的安全边界：隔离上下文、禁用 Node 集成、开启沙箱
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  })

  // 禁止渲染进程通过 window.open 弹出新窗口
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: "deny" }))

  const devServerUrl = process.env.VITE_DEV_SERVER_URL
  // 禁止主窗口跳转到外部 URL 或本地其它资源（例如未拦截的文件拖拽触发导航）
  mainWindow.webContents.on("will-navigate", (event, targetUrl) => {
    if (!isAllowedAppNavigation(targetUrl, devServerUrl)) {
      event.preventDefault()
    }
  })

  // 等首帧渲染好再显示，避免启动时闪白
  mainWindow.once("ready-to-show", () => mainWindow?.show())
  mainWindow.on("closed", () => { mainWindow = null })
  mainWindow.on("unresponsive", () => {
    logWarn("window", "主窗口渲染线程无响应 (unresponsive)")
  })
  mainWindow.webContents.on("render-process-gone", (_event, details) => {
    logError("renderer", "渲染进程异常退出 (render-process-gone)", details)
  })

  if (devServerUrl) {
    // 开发模式：加载 Vite dev server，保留热更新
    void mainWindow.loadURL(devServerUrl)
  } else {
    // 生产模式：加载 app:// 下的构建产物（dist 目录与 dist-electron 同级）
    void mainWindow.loadURL("app://bundle/index.html")
  }
}

/** 支持的媒体扩展名，供原生选择器过滤使用 */
const imageExtensionList = ["jpg", "jpeg", "png", "webp", "gif", "bmp", "avif"]
const videoExtensionList = ["mp4", "webm", "mov", "m4v", "avi", "mkv"]

/** 弹出目录/文件选择框；有主窗口时作为模态父窗口，没有时退化为独立对话框 */
function showOpenDialog(options: Electron.OpenDialogOptions) {
  return mainWindow ? dialog.showOpenDialog(mainWindow, options) : dialog.showOpenDialog(options)
}

/** 弹出文件保存框；有主窗口时作为模态父窗口，没有时退化为独立对话框 */
function showSaveDialog(options: Electron.SaveDialogOptions) {
  return mainWindow ? dialog.showSaveDialog(mainWindow, options) : dialog.showSaveDialog(options)
}

function registerIpcHandlers() {
  // 选择作品库根目录，返回真实绝对路径（Electron 下无需再让用户手动填写）
  ipcMain.handle("desktop:pick-directory", async () => {
    const result = await showOpenDialog({
      title: "选择作品库根目录",
      buttonLabel: "选择",
      properties: ["openDirectory", "createDirectory"],
    })
    const selected = result.filePaths[0]
    if (result.canceled || !selected) return null
    const authorized = authorizedRoots.authorize(selected)
    return { path: authorized, name: path.basename(authorized) || authorized }
  })

  // 内部同步通道：preload 在解析拖放或文件选择器传入的 File 时，将媒体路径登记为只读白名单
  ipcMain.on("desktop:register-dropped-file", (event, rawPath: unknown) => {
    if (typeof rawPath === "string" && isAllowedMediaExtension(rawPath)) {
      try {
        const authorized = authorizedRoots.authorizeReadFile(rawPath)
        persistAuthorizedMediaFiles([authorized])
        event.returnValue = true
        return
      } catch {
        event.returnValue = false
        return
      }
    }
    event.returnValue = false
  })

  // 扫描整个作品库（要求已通过目录选择器或历史记录授权）
  ipcMain.handle("desktop:scan-library", (_event, rootPath: string) => {
    const safeRoot = authorizedRoots.assertWithinAny(rootPath, "作品库路径", true)
    currentActiveRootPath = safeRoot
    bridgeHandle?.invalidateCache(safeRoot)
    return scanLibrary(safeRoot)
  })

  // —— 目录结构（works / data）——
  // 检测当前库是新结构还是旧结构，渲染层据此展示「整理目录」入口
  ipcMain.handle("desktop:library-structure", (_event, rootPath: string) =>
    getLibraryStructure(authorizedRoots.assertWithinAny(rootPath, "作品库路径", true)))
  // 一键整理：把根目录下的日期文件夹移入 works/，并创建 data/records/
  ipcMain.handle("desktop:library-migrate", (_event, rootPath: string) =>
    migrateLibrary(authorizedRoots.assertWithinAny(rootPath, "作品库路径", true)))
  // 追加一条关键操作记录（写入 <库>/data/records/YYYY-MM.jsonl）
  ipcMain.handle("desktop:record-event", (_event, rootPath: string, action: string, detail: unknown) =>
    appendLibraryRecord(
      authorizedRoots.assertWithinAny(rootPath, "作品库路径", true),
      String(action || "unknown"),
      detail && typeof detail === "object" ? (detail as Record<string, unknown>) : {},
    ))

  // 写入单个 TXT 文件（校验必须在已授权作品库内，且只允许写入 .txt）
  ipcMain.handle("desktop:write-text-file", async (_event, absolutePath: string, text: string) => {
    const safePath = authorizedRoots.assertWithinAny(absolutePath, "待写入文件")
    if (path.extname(safePath).toLowerCase() !== ".txt") {
      throw new Error("仅允许写入 TXT 文案文件")
    }
    const result = await writeTextFile(safePath, String(text ?? ""))
    bridgeHandle?.invalidateCache()
    return result
  })

  // 删除单个媒体文件（校验必须严格位于已授权作品库内部，且不是库级系统目录）
  ipcMain.handle("desktop:delete-file", async (_event, absolutePath: string) => {
    const safePath = authorizedRoots.assertWithinAny(absolutePath, "待删除文件")
    if (authorizedRoots.isProtectedInAny(safePath)) {
      throw new Error("禁止删除作品库根目录或系统目录")
    }
    await deleteFile(safePath)
    bridgeHandle?.invalidateCache()
  })

  // 保存从剪贴板粘贴的图片：写入临时目录并返回绝对路径（供画布图片元素使用）
  ipcMain.handle("desktop:save-pasted-image", async (_event, dataUrl: string, extension: string) => {
    const match = /^data:image\/([a-z0-9+.-]+);base64,(.+)$/i.exec(String(dataUrl))
    if (!match) throw new Error("无效的图片数据")
    const ext = String(extension || match[1] || "png").replace(/[^a-z0-9]/gi, "").toLowerCase()
    if (!PASTED_IMAGE_EXTENSIONS.has(ext)) {
      throw new Error("不支持的粘贴图片格式")
    }
    const buffer = Buffer.from(match[2], "base64")
    if (buffer.byteLength === 0 || buffer.byteLength > MAX_PASTED_IMAGE_BYTES) {
      throw new Error("粘贴图片体积为空或超过 40MB 上限")
    }
    const directory = getPasteTempDir()
    await fsp.mkdir(directory, { recursive: true })
    const filePath = path.join(directory, `paste-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.${ext}`)
    await fsp.writeFile(filePath, buffer)
    sessionPasteFiles.add(filePath)
    return filePath
  })
  // 删除整个作品文件夹（禁止越界与误删库根/works/data 目录）
  ipcMain.handle("desktop:delete-work-folder", async (_event, absolutePath: string) => {
    const safePath = authorizedRoots.assertWithinAny(absolutePath, "待删除作品目录")
    if (authorizedRoots.isProtectedInAny(safePath)) {
      throw new Error("禁止删除作品库根目录或系统目录")
    }
    await deleteWorkFolder(safePath)
    bridgeHandle?.invalidateCache()
  })

  /*
   * 图片另存为：渲染层把编码好的图片字节传进来，
   * 主进程先弹出系统保存框，用户选好位置后才真正写入磁盘；用户取消返回 null。
   */
  ipcMain.handle(
    "desktop:save-image-as",
    async (
      _event,
      payload: { data: ArrayBuffer; defaultFileName: string; extension: string; filterName?: string },
    ) => {
      if (!payload?.data || (!(payload.data instanceof ArrayBuffer) && !ArrayBuffer.isView(payload.data))) {
        throw new Error("无效的图片字节数据")
      }
      const buffer = ArrayBuffer.isView(payload.data)
        ? Buffer.from(payload.data.buffer, payload.data.byteOffset, payload.data.byteLength)
        : Buffer.from(payload.data)
      if (buffer.byteLength === 0 || buffer.byteLength > MAX_SAVE_IMAGE_BYTES) {
        throw new Error("导出图片体积为空或超过 100MB 上限")
      }
      const ext = String(payload?.extension || "png").replace(/[^a-z0-9]/gi, "").toLowerCase() || "png"
      const safeDefaultName = path.basename(String(payload?.defaultFileName || `image.${ext}`)) || `image.${ext}`
      const result = await showSaveDialog({
        title: "保存图片",
        buttonLabel: "保存",
        defaultPath: safeDefaultName,
        filters: [{ name: String(payload?.filterName || "图片"), extensions: [ext] }],
      })
      // 用户取消：不写文件，交由渲染层静默结束
      if (result.canceled || !result.filePath) return null
      await fsp.writeFile(result.filePath, buffer)
      registerRevealPath(result.filePath)
      return { path: result.filePath }
    },
  )

  // 由草稿新建作品
  ipcMain.handle(
    "desktop:create-work",
    async (
      _event,
      payload: { rootPath: string; dateKey: string; title: string; media: DraftMediaInput[]; text: string },
    ) => {
      const safeRoot = authorizedRoots.assertWithinAny(payload?.rootPath, "作品库路径", true)
      const media = Array.isArray(payload?.media)
        ? payload.media.map((item) => ({
            ...item,
            absolutePath: authorizedRoots.assertReadableMediaPath(item?.absolutePath, "待导入媒体文件"),
          }))
        : []
      const saved = await createWork(safeRoot, payload.dateKey, payload.title, media, payload.text)
      bridgeHandle?.invalidateCache(safeRoot)
      return saved
    },
  )

  // 保存作品详情草稿
  ipcMain.handle("desktop:save-work-draft", async (_event, payload: SaveWorkDraftPayload) => {
    const safeRoot = authorizedRoots.assertWithinAny(payload?.rootPath, "作品库路径", true)
    const safeWorkAbs = authorizedRoots.assertWithinAny(payload?.workAbsPath, "作品目录")
    const media = Array.isArray(payload?.media)
      ? payload.media.map((item) => ({
          ...item,
          absolutePath: authorizedRoots.assertReadableMediaPath(item?.absolutePath, "待导入媒体文件"),
        }))
      : []
    const saved = await saveWorkDraft({
      ...payload,
      rootPath: safeRoot,
      workAbsPath: safeWorkAbs,
      media,
    })
    bridgeHandle?.invalidateCache(safeRoot)
    return saved
  })

  // 原生选择器挑选要加入作品的图片/视频（取代浏览器 <input type="file">）
  ipcMain.handle("desktop:pick-media-files", async () => {
    const result = await showOpenDialog({
      title: "选择要添加的图片或视频",
      buttonLabel: "添加",
      properties: ["openFile", "multiSelections"],
      filters: [
        { name: "图片与视频", extensions: [...imageExtensionList, ...videoExtensionList] },
        { name: "图片", extensions: imageExtensionList },
        { name: "视频", extensions: videoExtensionList },
      ],
    })
    if (result.canceled) return []

    authorizedRoots.authorizeReadFiles(result.filePaths)
    const files = await Promise.all(result.filePaths.map(async (filePath) => {
      const type = mediaTypeOf(filePath)
      // 非图片/视频（理论上已被过滤器排除）直接跳过
      if (type !== "image" && type !== "video") return null
      try {
        const stat = await fsp.stat(filePath)
        return {
          name: path.basename(filePath),
          absolutePath: filePath,
          type,
          size: stat.size,
          modified: stat.mtimeMs,
        }
      } catch {
        return null
      }
    }))
    return files.filter((file) => file !== null)
  })

  // 打包所选作品：进度通过 desktop:zip-progress 事件实时回传，支持 AbortController 取消
  ipcMain.handle("desktop:package-works", async (event, works: ZipWorkInput[]) => {
    if (!Array.isArray(works)) throw new Error("打包参数无效")
    for (const work of works) {
      if (!work || !Array.isArray(work.files)) continue
      for (const file of work.files) {
        authorizedRoots.assertReadableMediaPath(file?.absolutePath, "待打包文件")
      }
    }
    const controller = new AbortController()
    activeZipAbort = controller
    try {
      return await packageWorksToZip(
        works,
        (processedBytes, totalBytes) => {
          // zip.cts 已按整数百分比节流，这里安全转发（窗口已销毁时跳过）
          if (!event.sender.isDestroyed()) {
            event.sender.send("desktop:zip-progress", { processed: processedBytes, total: totalBytes })
          }
        },
        BrowserWindow.fromWebContents(event.sender),
        controller.signal,
      )
    } finally {
      if (activeZipAbort === controller) activeZipAbort = null
    }
  })

  ipcMain.handle("desktop:cancel-zip", () => {
    if (!activeZipAbort) return false
    activeZipAbort.abort()
    return true
  })

  // 导出单个作品为 PDF（每张图片一页，可选水印）；用触发操作的窗口作为对话框父窗口
  ipcMain.handle("desktop:export-work-pdf", async (event, work: PdfWorkInput, settings: PdfWatermarkSettings) => {
    assertPdfInputsReadable(work ? [work] : [], settings)
    const controller = new AbortController()
    activePdfAbort = controller
    try {
      const result = await exportWorkToPdf(
        work,
        settings,
        BrowserWindow.fromWebContents(event.sender),
        controller.signal,
      )
      if (result?.filePath) registerRevealPath(result.filePath)
      return result
    } finally {
      if (activePdfAbort === controller) activePdfAbort = null
    }
  })

  // 批量导出作品为多个独立 PDF；进度通过 desktop:pdf-progress 事件实时回传
  ipcMain.handle("desktop:export-works-pdf", async (event, works: PdfWorkInput[], settings: PdfWatermarkSettings) => {
    if (!Array.isArray(works)) throw new Error("导出参数无效")
    assertPdfInputsReadable(works, settings)
    const controller = new AbortController()
    activePdfAbort = controller
    try {
      const result = await exportWorksToPdf(
        works,
        settings,
        BrowserWindow.fromWebContents(event.sender),
        (processed, total, title) => {
          // 已完成数量 / 总数 / 当前作品标题，交给渲染层显示进度
          if (!event.sender.isDestroyed()) event.sender.send("desktop:pdf-progress", { processed, total, title })
        },
        controller.signal,
      )
      if (result?.directory) registerRevealPath(result.directory)
      return result
    } finally {
      if (activePdfAbort === controller) activePdfAbort = null
    }
  })

  ipcMain.handle("desktop:cancel-pdf", () => {
    if (!activePdfAbort) return false
    activePdfAbort.abort()
    return true
  })

  // —— 作品库目录变更监听 ——
  ipcMain.handle("desktop:watch-library", (event, rootPath: string) => {
    const safeRoot = authorizedRoots.assertWithinAny(rootPath, "作品库路径", true)
    currentActiveRootPath = safeRoot
    libraryWatcher.watch(safeRoot, () => {
      bridgeHandle?.invalidateCache(safeRoot)
      if (!event.sender.isDestroyed()) {
        event.sender.send("desktop:library-changed", safeRoot)
      }
    })
  })
  ipcMain.handle("desktop:unwatch-library", () => {
    libraryWatcher.unwatch()
  })

  // 在访达 / 资源管理器中定位作品文件夹或已导出结果文件
  ipcMain.handle("desktop:reveal-in-folder", (_event, absolutePath: string) => {
    const safePath = assertValidFilePath(absolutePath, "目标路径")
    if (!authorizedRoots.isWithinAny(safePath, true) && !isRevealPathAuthorized(safePath)) {
      throw new Error("目标路径不在已授权的展示范围内")
    }
    shell.showItemInFolder(safePath)
  })

  // 原生选择器挑选图片（资产库上传用）：只允许图片，返回绝对路径列表
  ipcMain.handle("desktop:pick-image-files", async () => {
    const result = await showOpenDialog({
      title: "选择要加入资产库的图片",
      buttonLabel: "添加",
      properties: ["openFile", "multiSelections"],
      filters: [{ name: "图片", extensions: imageExtensionList }],
    })
    // 用户取消时返回空数组，渲染层据此不做任何处理
    if (result.canceled) return []
    authorizedRoots.authorizeReadFiles(result.filePaths)
    persistAuthorizedMediaFiles(result.filePaths)
    return result.filePaths
  })

  // —— 资产库（随作品库存放在 <库>/data/assets，按库隔离）——
  ipcMain.handle("desktop:assets-list", (_event, rootPath: string) =>
    listAssets(authorizedRoots.assertWithinAny(rootPath, "作品库路径", true)))
  ipcMain.handle("desktop:assets-import-files", (_event, rootPath: string, paths: string[]) => {
    const safeRoot = authorizedRoots.assertWithinAny(rootPath, "作品库路径", true)
    const safePaths = Array.isArray(paths)
      ? paths
          .filter((item): item is string => typeof item === "string")
          .map((item) => authorizedRoots.assertReadableMediaPath(item, "待导入图片"))
      : []
    return importAssetFiles(safeRoot, safePaths)
  })
  ipcMain.handle("desktop:assets-import-url", (_event, rootPath: string, url: string) =>
    importAssetFromUrl(authorizedRoots.assertWithinAny(rootPath, "作品库路径", true), url))
  ipcMain.handle("desktop:assets-import-clipboard", (_event, rootPath: string) =>
    importAssetFromClipboard(authorizedRoots.assertWithinAny(rootPath, "作品库路径", true)))
  ipcMain.handle("desktop:assets-delete", (_event, rootPath: string, id: string) =>
    deleteAsset(authorizedRoots.assertWithinAny(rootPath, "作品库路径", true), id))
  ipcMain.handle("desktop:assets-rename", (_event, rootPath: string, id: string, name: string) =>
    renameAsset(authorizedRoots.assertWithinAny(rootPath, "作品库路径", true), id, name))
  ipcMain.handle("desktop:assets-reveal", (_event, rootPath: string, id: string) =>
    revealAsset(authorizedRoots.assertWithinAny(rootPath, "作品库路径", true), id))

  // —— 资产批量操作 ——
  // 批量删除：逐条发送进度，供前端展示「已处理 / 总数」
  ipcMain.handle("desktop:assets-delete-many", (event, rootPath: string, ids: string[]) =>
    deleteAssets(
      authorizedRoots.assertWithinAny(rootPath, "作品库路径", true),
      Array.isArray(ids) ? ids.filter((item) => typeof item === "string") : [],
      (processed, total) => {
        if (!event.sender.isDestroyed()) {
          event.sender.send("desktop:assets-progress", { kind: "delete", processed, total })
        }
      },
    ))

  // 批量修改分类 / 标签
  ipcMain.handle(
    "desktop:assets-update-meta",
    (_event, rootPath: string, ids: string[], patch: AssetMetaPatch) =>
      updateAssetsMeta(
        authorizedRoots.assertWithinAny(rootPath, "作品库路径", true),
        Array.isArray(ids) ? ids.filter((item) => typeof item === "string") : [],
        patch && typeof patch === "object" ? patch : {},
      ),
  )

  // 批量导出：先让用户选择目标文件夹，再逐字节复制并回传进度
  ipcMain.handle("desktop:assets-export", async (event, rootPath: string, ids: string[]) => {
    const safeRoot = authorizedRoots.assertWithinAny(rootPath, "作品库路径", true)
    const result = await showOpenDialog({
      title: "选择资产导出位置",
      buttonLabel: "导出到此文件夹",
      properties: ["openDirectory", "createDirectory"],
    })
    const directory = result.filePaths[0]
    // 用户取消目录选择：返回 null，前端静默结束
    if (result.canceled || !directory) return null
    const outcome = await exportAssetsToDirectory(
      safeRoot,
      Array.isArray(ids) ? ids.filter((item) => typeof item === "string") : [],
      directory,
      (processed, total) => {
        if (!event.sender.isDestroyed()) {
          event.sender.send("desktop:assets-progress", { kind: "export", processed, total })
        }
      },
    )
    registerRevealPath(directory)
    return outcome
  })

  // —— 最近打开的作品库 ——
  ipcMain.handle("desktop:recent-load", async () => {
    const records = await loadRecentDirectories()
    authorizedRoots.authorizeMany(records.map((item) => item.path))
    return records
  })
  ipcMain.handle("desktop:recent-remember", (_event, payload: { path: string; name: string }) => {
    const authorized = authorizedRoots.assertWithinAny(payload?.path, "作品库路径", true)
    currentActiveRootPath = authorized
    return rememberDirectory(authorized, payload.name)
  })
  ipcMain.handle("desktop:recent-remove", (_event, id: string) => removeRecentDirectory(id))
  ipcMain.handle("desktop:recent-last-id", () => getLastDirectoryId())

  // —— Chrome 侧边栏插件本地 Bridge 配置与令牌管理 ——
  ipcMain.handle("desktop:bridge-info", async () => {
    const token = bridgeHandle?.getToken() ?? (await loadOrCreateBridgeToken(getBridgeConfigPath()))
    return {
      running: Boolean(bridgeHandle),
      url: bridgeHandle?.url ?? "",
      port: bridgeHandle?.port ?? 0,
      token,
    }
  })

  ipcMain.handle("desktop:bridge-rotate-token", async () => {
    const nextToken = await rotateBridgeToken(getBridgeConfigPath())
    bridgeHandle?.setToken(nextToken)
    return {
      running: Boolean(bridgeHandle),
      url: bridgeHandle?.url ?? "",
      port: bridgeHandle?.port ?? 0,
      token: nextToken,
    }
  })
}

if (gotSingleInstanceLock) {
  app.on("second-instance", () => {
    if (!mainWindow) return
    if (mainWindow.isMinimized()) mainWindow.restore()
    mainWindow.focus()
  })

  app.whenReady().then(async () => {
    logInfo("app", "主进程启动完成", { version: app.getVersion(), platform: process.platform })
    // 启动时预授权历史打开过的作品库与粘贴临时目录，确保启动自动打开和 media:// 校验有据可依
    try {
      const recent = await loadRecentDirectories()
      authorizedRoots.authorizeMany(recent.map((item) => item.path))
    } catch (error) {
      logWarn("store", "启动读取最近作品库失败", error)
    }
    const pasteTempDir = getPasteTempDir()
    authorizedRoots.authorizeReadDir(pasteTempDir)
    void cleanupStalePasteFiles(pasteTempDir)
    await loadPersistedAuthorizedMediaFiles()

    // dist-electron 与 dist 同级，因此 ".." 即项目根
    registerAppProtocol(path.join(__dirname, "..", "dist"))
    registerMediaProtocol({ canReadFile: (filePath) => authorizedRoots.canReadMediaFile(filePath) })
    registerIpcHandlers()

    // 初始化当前激活作品库并启动仅监听 127.0.0.1 的 Chrome 插件 Bridge
    try {
      const lastId = await getLastDirectoryId()
      if (lastId && authorizedRoots.isWithinAny(lastId, true)) {
        currentActiveRootPath = lastId
      }
      const bridgeToken = await loadOrCreateBridgeToken(getBridgeConfigPath())
      bridgeHandle = await createBridgeServer({
        token: bridgeToken,
        appVersion: app.getVersion(),
        getLibraries: async () => {
          const records = await loadRecentDirectories()
          authorizedRoots.authorizeMany(records.map((item) => item.path))
          return records.map((item) => ({
            id: item.id,
            name: item.name,
            path: item.path,
            isActive: Boolean(
              currentActiveRootPath && path.resolve(currentActiveRootPath) === path.resolve(item.path),
            ),
          }))
        },
        getActiveRootPath: () => currentActiveRootPath,
        canReadRoot: (rootPath) => authorizedRoots.isWithinAny(rootPath, true),
        scanWorks: (rootPath) => scanLibrary(authorizedRoots.assertWithinAny(rootPath, "作品库路径", true)),
        canReadMediaFile: (filePath) => authorizedRoots.canReadMediaFile(filePath),
        getThumbnail: (filePath, requestedWidth, sourceStat) =>
          getThumbnailForFile(filePath, requestedWidth, sourceStat),
      })
      logInfo("bridge", "本地 Chrome 插件 Bridge 服务已启动", { url: bridgeHandle.url })
    } catch (error) {
      logWarn("bridge", "启动本地 Chrome 插件 Bridge 服务失败", error)
    }

    createWindow()

    // macOS 点击 Dock 图标且没有窗口时重新创建
    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow()
    })
  })

  app.on("before-quit", () => {
    activeZipAbort?.abort()
    activePdfAbort?.abort()
    libraryWatcher.unwatch()
    void bridgeHandle?.close()
    void disposeThumbnailWorkers()
    for (const filePath of sessionPasteFiles) {
      fs.rmSync(filePath, { force: true })
    }
    sessionPasteFiles.clear()
  })

  // macOS 上关闭所有窗口后应用仍驻留在 Dock；其余平台直接退出
  app.on("window-all-closed", () => {
    if (process.platform !== "darwin") app.quit()
  })
}
