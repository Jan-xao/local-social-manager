/**
 * preload：渲染进程与主进程之间唯一的桥。
 *
 * 只通过 contextBridge 暴露一组白名单方法（全部基于 ipcRenderer.invoke），
 * 不向渲染进程泄露任何 Node 能力或 Electron 内部对象。
 */

import { contextBridge, ipcRenderer, webUtils } from "electron"

interface ZipProgressPayload {
  processed: number
  total: number
}

/** 批量 PDF 导出进度：processed 已完成作品数，total 总作品数，title 当前作品标题 */
interface PdfProgressPayload {
  processed: number
  total: number
  title: string
}

/** 资产批量操作进度：delete 为条目数，export 为字节数 */
interface AssetProgressPayload {
  kind: "delete" | "export"
  processed: number
  total: number
}

const desktopApi = {
  /** 选择作品库根目录，返回真实绝对路径；用户取消返回 null */
  pickDirectory: () => ipcRenderer.invoke("desktop:pick-directory"),

  /** 扫描作品库，返回原始作品结构（聚合由渲染层完成） */
  scanLibrary: (rootPath: string) => ipcRenderer.invoke("desktop:scan-library", rootPath),

  /** 检测作品库目录结构（organized / legacy / empty），用于展示「整理目录」入口 */
  libraryStructure: (rootPath: string) => ipcRenderer.invoke("desktop:library-structure", rootPath),

  /** 一键整理目录：日期文件夹移入 works/，并创建 data/records/ */
  migrateLibrary: (rootPath: string) => ipcRenderer.invoke("desktop:library-migrate", rootPath),

  /** 追加一条关键操作记录（写入 <库>/data/records/YYYY-MM.jsonl） */
  recordEvent: (rootPath: string, action: string, detail?: Record<string, unknown>) =>
    ipcRenderer.invoke("desktop:record-event", rootPath, action, detail),

  /** 写入 TXT 文件，返回写入后的体积与修改时间 */
  writeTextFile: (absolutePath: string, text: string) =>
    ipcRenderer.invoke("desktop:write-text-file", absolutePath, text),
  // 保存剪贴板图片到临时目录，返回绝对路径
  savePastedImage: (dataUrl: string, extension: string) =>
    ipcRenderer.invoke("desktop:save-pasted-image", dataUrl, extension),

  /** 把渲染层生成的图片字节另存到用户选择的位置；用户取消保存返回 null */
  saveImageAs: (payload: unknown) => ipcRenderer.invoke("desktop:save-image-as", payload),

  /** 删除单个媒体文件 */
  deleteFile: (absolutePath: string) => ipcRenderer.invoke("desktop:delete-file", absolutePath),

  /** 删除整个作品文件夹 */
  deleteWorkFolder: (absolutePath: string) => ipcRenderer.invoke("desktop:delete-work-folder", absolutePath),

  /** 由草稿新建作品（日期目录 / 文件夹命名等规则均在主进程实现） */
  createWork: (payload: unknown) => ipcRenderer.invoke("desktop:create-work", payload),

  /** 保存作品详情草稿 */
  saveWorkDraft: (payload: unknown) => ipcRenderer.invoke("desktop:save-work-draft", payload),

  /** 原生选择器挑选图片/视频，返回带绝对路径的文件信息 */
  pickMediaFiles: () => ipcRenderer.invoke("desktop:pick-media-files"),

  /** 原生选择器只挑选图片（资产库上传），返回绝对路径列表 */
  pickImageFiles: () => ipcRenderer.invoke("desktop:pick-image-files"),

  /** 把拖入窗口的 File 对象转成磁盘绝对路径（同时在主进程登记只读媒体白名单） */
  getFilePath: (file: File) => {
    if (!(file instanceof File)) return ""
    const filePath = webUtils.getPathForFile(file)
    if (filePath) {
      ipcRenderer.sendSync("desktop:register-dropped-file", filePath)
    }
    return filePath
  },

  /** 打包所选作品为 zip；用户取消保存返回 null */
  packageWorksToZip: (works: unknown) => ipcRenderer.invoke("desktop:package-works", works),

  /** 取消正在进行的 ZIP 打包 */
  cancelZipPackaging: () => ipcRenderer.invoke("desktop:cancel-zip"),

  /** 订阅打包进度，返回取消订阅函数 */
  onZipProgress: (callback: (progress: ZipProgressPayload) => void) => {
    const listener = (_event: unknown, payload: ZipProgressPayload) => callback(payload)
    ipcRenderer.on("desktop:zip-progress", listener as never)
    return () => {
      ipcRenderer.removeListener("desktop:zip-progress", listener as never)
    }
  },

  /** 在访达 / 资源管理器中定位文件夹 */
  revealInFolder: (absolutePath: string) => ipcRenderer.invoke("desktop:reveal-in-folder", absolutePath),

  /** 导出单个作品为 PDF（可带水印）；用户取消保存返回 null */
  exportWorkPdf: (work: unknown, settings: unknown) => ipcRenderer.invoke("desktop:export-work-pdf", work, settings),

  /** 批量导出作品为多个 PDF；进度通过 onPdfProgress 订阅 */
  exportWorksPdf: (works: unknown, settings: unknown) => ipcRenderer.invoke("desktop:export-works-pdf", works, settings),

  /** 取消正在进行的 PDF 导出 */
  cancelPdfExport: () => ipcRenderer.invoke("desktop:cancel-pdf"),

  /** 订阅批量 PDF 导出进度，返回取消订阅函数 */
  onPdfProgress: (callback: (progress: PdfProgressPayload) => void) => {
    const listener = (_event: unknown, payload: PdfProgressPayload) => callback(payload)
    ipcRenderer.on("desktop:pdf-progress", listener as never)
    return () => {
      ipcRenderer.removeListener("desktop:pdf-progress", listener as never)
    }
  },

  /** 启动/停止本地作品库目录监听，并订阅变更通知 */
  watchLibrary: (rootPath: string) => ipcRenderer.invoke("desktop:watch-library", rootPath),
  unwatchLibrary: () => ipcRenderer.invoke("desktop:unwatch-library"),
  onLibraryChanged: (callback: (rootPath: string) => void) => {
    const listener = (_event: unknown, rootPath: string) => callback(rootPath)
    ipcRenderer.on("desktop:library-changed", listener as never)
    return () => {
      ipcRenderer.removeListener("desktop:library-changed", listener as never)
    }
  },

  /** 最近打开的作品库记录 */
  recent: {
    load: () => ipcRenderer.invoke("desktop:recent-load"),
    remember: (payload: { path: string; name: string }) => ipcRenderer.invoke("desktop:recent-remember", payload),
    remove: (id: string) => ipcRenderer.invoke("desktop:recent-remove", id),
    getLastId: () => ipcRenderer.invoke("desktop:recent-last-id"),
  },

  /** Chrome 侧边栏插件本地 Bridge 信息与配对令牌 */
  bridge: {
    getInfo: () => ipcRenderer.invoke("desktop:bridge-info"),
    rotateToken: () => ipcRenderer.invoke("desktop:bridge-rotate-token"),
  },

  /** 资产库：随作品库存放在 <库>/data/assets */
  assets: {
    list: (rootPath: string) => ipcRenderer.invoke("desktop:assets-list", rootPath),
    importFiles: (rootPath: string, paths: string[]) => ipcRenderer.invoke("desktop:assets-import-files", rootPath, paths),
    importFromUrl: (rootPath: string, url: string) => ipcRenderer.invoke("desktop:assets-import-url", rootPath, url),
    importFromClipboard: (rootPath: string) => ipcRenderer.invoke("desktop:assets-import-clipboard", rootPath),
    remove: (rootPath: string, id: string) => ipcRenderer.invoke("desktop:assets-delete", rootPath, id),
    rename: (rootPath: string, id: string, name: string) => ipcRenderer.invoke("desktop:assets-rename", rootPath, id, name),
    reveal: (rootPath: string, id: string) => ipcRenderer.invoke("desktop:assets-reveal", rootPath, id),
    /** 批量删除（逐条回传进度） */
    removeMany: (rootPath: string, ids: string[]) => ipcRenderer.invoke("desktop:assets-delete-many", rootPath, ids),
    /** 批量修改分类 / 标签 */
    updateMeta: (rootPath: string, ids: string[], patch: unknown) =>
      ipcRenderer.invoke("desktop:assets-update-meta", rootPath, ids, patch),
    /** 批量导出到用户选择的文件夹；用户取消返回 null */
    exportAssets: (rootPath: string, ids: string[]) => ipcRenderer.invoke("desktop:assets-export", rootPath, ids),
    /** 订阅资产批量操作进度，返回取消订阅函数 */
    onProgress: (callback: (progress: AssetProgressPayload) => void) => {
      const listener = (_event: unknown, payload: AssetProgressPayload) => callback(payload)
      ipcRenderer.on("desktop:assets-progress", listener as never)
      return () => {
        ipcRenderer.removeListener("desktop:assets-progress", listener as never)
      }
    },
  },
}

contextBridge.exposeInMainWorld("desktop", desktopApi)
