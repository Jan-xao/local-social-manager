/**
 * 渲染进程可见的桌面端能力声明。
 *
 * 这些方法由 electron/preload.cts 通过 contextBridge 暴露为 window.desktop，
 * 主进程侧对应的实现在 electron/main.cts + library.cts / zip.cts / store.cts。
 * 这里的类型必须与主进程的 IPC 契约保持一致。
 */

import type { MediaItem, NewMediaFile } from "@/types/media"

/** 主进程扫描返回的媒体文件（字段与 MediaItem 一致，聚合由渲染层完成） */
export type ScannedFile = MediaItem

/** 主进程扫描返回的原始作品结构（未做聚合，聚合由渲染层的 buildWork 负责） */
export interface ScannedWork {
  dateLabel: string
  dateKey: string | null
  directoryName: string
  title: string
  path: string
  absolutePath: string
  files: ScannedFile[]
}

/** 最近打开的作品库记录；id 直接就是磁盘绝对路径 */
export interface RecentDirectoryRecord {
  id: string
  name: string
  path: string
  selectedAt: number
}

export interface ZipProgress {
  processed: number
  total: number
}

export interface ZipResult {
  fileName: string
  fileCount: number
  totalBytes: number
}

/** 打包时传给主进程的作品清单 */
export interface ZipWorkInput {
  title: string
  dateLabel: string
  files: Array<{ name: string; absolutePath: string; size: number }>
}

/** 新建作品 / 保存草稿时，媒体统一用「文件名 + 绝对路径」描述 */
export interface DraftMediaInput {
  name: string
  absolutePath: string
}

// —— PDF 导出相关类型（与 electron/pdf.cts 的契约保持一致）——

/**
 * 单个水印元素的完整变换参数。
 * 画布编辑器可同时放置多个元素，每个元素都有独立的位置、尺寸、旋转与缩放。
 */
export interface PdfWatermarkElement {
  /** 元素唯一 id（仅用于界面选中与列表，导出时不使用） */
  id: string
  /**
   * 图层自定义名称：仅用于图层面板展示，可通过双击图层行重命名。
   * 为空时回落到元素类型或内容（文字内容 / 图片文件名 / Shape 等）。
   */
  name?: string
  /**
   * 组合 id：同一组内的元素在编辑器中被视为一个图层，
   * 可整体移动、缩放、旋转与调整层级；导出时忽略该字段。
   */
  groupId?: string
  /**
   * 作用范围：
   * - "all"：水印，作用于全部页面（缺省值，兼容旧配置）
   * - "pages"：贴图，只作用于 pagePaths 指定的图片页
   */
  scope?: "all" | "pages"
  /**
   * 贴图的目标页：页面图片的绝对路径列表。
   * 用图片路径而不是页码作为页标识，图片增删或批量导出时不会错位。
   */
  pagePaths?: string[]
  /** 元素类型：文字 / 图片 / 形状 / 手绘笔迹 */
  type: "text" | "image" | "shape" | "draw"
  /** 形状种类（type=shape 时使用）：矩形 / 直线 / 箭头 / 椭圆 */
  shapeKind?: "rect" | "line" | "arrow" | "ellipse"
  /**
   * 笔迹点集（type=draw | shape 时使用）：
   * 坐标相对元素包围盒归一化到 0~1，渲染时按元素宽高还原，缩放不变形。
   */
  points?: Array<{ x: number; y: number }>
  /** 包围盒高度 / 宽度（type=draw | shape 时使用），用于推导元素高度 */
  aspect?: number
  /** 描边颜色 #rrggbb（type=draw | shape 时使用） */
  strokeColor?: string
  /** 描边线宽：占页面宽度的百分比 0.1~5（type=draw | shape 时使用） */
  strokeWidth?: number
  /** 文字内容（type=text 时使用） */
  text: string
  /** 字体族（CSS font-family 字符串）；缺省使用系统默认字体栈 */
  fontFamily?: string
  /** 字体粗细（100–900，100 的整数倍） */
  fontWeight?: number
  /** 是否斜体 */
  italic?: boolean
  /** 是否下划线 */
  underline?: boolean
  /** 是否删除线 */
  strike?: boolean
  /** 文字颜色（#rrggbb） */
  color?: string
  /** 文字水平对齐（多行时生效；缺省居中，兼容旧配置） */
  align?: "left" | "center" | "right"
  /** 图片绝对路径（type=image 时使用） */
  imagePath: string
  /** 不透明度 0~100 */
  opacity: number
  /** 基准尺寸：占页面宽度的百分比 1~100（文字为基准字号，图片为基准宽度） */
  sizePercent: number
  /** 水平缩放倍数（0.2~5，1 表示使用基准尺寸） */
  scaleX: number
  /** 垂直缩放倍数（0.2~5，1 表示使用基准尺寸） */
  scaleY: number
  /** 元素中心点的水平位置：占页面宽度的百分比 0~100 */
  xPercent: number
  /** 元素中心点的垂直位置：占页面高度的百分比 0~100 */
  yPercent: number
  /** 旋转角度（-180~180，正值为顺时针） */
  rotation: number
  /** 是否水平翻转（画布与导出端都会镜像绘制） */
  flipX?: boolean
  /** 是否垂直翻转（画布与导出端都会镜像绘制） */
  flipY?: boolean
  /** 平铺模式：忽略位置坐标，整页重复排列该元素 */
  tile: boolean
  /** 平铺时的重复间距：占页面宽度的百分比 0~30（非平铺模式下无意义） */
  tileGap: number
  /**
   * 平铺排版结果：每个格子中心占页面宽/高的百分比。
   * 由预览编辑器在保存时统一计算并写入，导出端直接按此定位，
   * 避免两端各自估算内容尺寸导致行列数与间距不一致。
   */
  tileOffsets?: Array<{ xPercent: number; yPercent: number }>
  /** 缩放是否锁定比例（仅编辑器交互使用，导出时已反映在 scaleX/scaleY 上） */
  lockAspect: boolean
  /** 图层是否锁定：锁定后画布上不可点选/拖动/缩放/旋转 */
  locked?: boolean
  /** 文字大小写：upper 时整体转大写（仅文字元素） */
  textCase?: "none" | "upper"
  /** 行距增量：0 表示默认 1.2，数值为在 1.2 基础上增加的百分比（仅文字元素） */
  lineHeight?: number
  /** 字母间距：占字号的百分比，0 表示默认（仅文字元素） */
  letterSpacing?: number
  /** 描边虚线样式（形状元素）：实线 / 虚线 / 点线 / 大点线 */
  dashStyle?: "solid" | "dashed" | "dotted" | "dotted-large"
  /** 矩形圆角半径：占元素宽度的百分比 0~50（形状元素） */
  cornerRadius?: number
  /** 形状填充颜色 #rrggbb；缺省不填充（形状元素） */
  fillColor?: string
}

/**
 * 水印设置（在导出弹窗中编辑，localStorage 持久化）。
 * 使用元素列表表达多水印；旧版单水印配置会在读取时自动迁移为一个元素。
 */
export interface PdfWatermarkSettings {
  /** 是否启用水印 */
  enabled: boolean
  /** 水印元素列表（可同时存在多个文字/图片水印） */
  elements: PdfWatermarkElement[]
  /** PDF 页面宽度（英寸），整份文档所有页统一 */
  pageWidthInch: number
  /** PDF 页面高度（英寸），整份文档所有页统一 */
  pageHeightInch: number
  /** 底图缩放倍率：相对「完整显示（contain）」基准，>1 表示放大裁切 */
  imageScale: number
  /** 底图水平偏移：占页面宽度的百分比，正值向右 */
  imageOffsetXPercent: number
  /** 底图垂直偏移：占页面高度的百分比，正值向下 */
  imageOffsetYPercent: number
  /** 导出画质 1–100（100 = 无损，不重新压缩）；数值越高体积越大 */
  exportQuality: number
}

/** 导出 PDF 的作品输入：只含图片，标题用于生成文件名 */
export interface PdfWorkInput {
  title: string
  dateLabel: string
  images: Array<{ name: string; absolutePath: string }>
}

/** 单个作品导出结果 */
export interface PdfExportResult {
  fileName: string
  filePath: string
  pageCount: number
  totalBytes: number
}

/** 批量导出失败条目 */
export interface PdfBatchFailure {
  title: string
  reason: string
}

/** 批量导出结果 */
export interface PdfBatchExportResult {
  directory: string
  fileCount: number
  pageCount: number
  failed: PdfBatchFailure[]
}

/** 批量导出进度 */
export interface PdfProgress {
  processed: number
  total: number
  title: string
}

export interface SaveWorkDraftPayload {
  workAbsPath: string
  directoryName: string
  rootPath: string
  dateKey: string
  title: string
  currentDateKey: string | null
  currentTitle: string
  media: DraftMediaInput[]
  textUpdates: Array<{ absolutePath: string; text: string }>
}

/** 主进程返回的作品落盘位置（重新扫描后据此精确定位刚保存的作品） */
export interface SavedWorkLocation {
  parentName: string
  directoryName: string
}

/** 资产库中的单个图片素材（主进程已把文件复制到 userData） */
export interface LibraryAsset {
  /** 资产唯一 id */
  id: string
  /** 展示名称（可重命名） */
  name: string
  /** 资产文件绝对路径，可直接交给 media:// 与画布图片元素 */
  path: string
  /** 原图宽度（像素）；无法解析时为 0 */
  width: number
  /** 原图高度（像素）；无法解析时为 0 */
  height: number
  /** 文件体积（字节） */
  size: number
  /** 分类名称；空字符串表示未分类 */
  category: string
  /** 标签列表 */
  tags: string[]
  /** 加入资产库的时间戳 */
  createdAt: number
}

/** 一次资产导入的结果 */
export interface AssetImportResult {
  /** 导入后的完整资产列表（按加入时间倒序） */
  assets: LibraryAsset[]
  /** 本次新增数量 */
  added: number
  /** 本次跳过数量（重复、格式不支持或读取失败） */
  skipped: number
}

/** 批量修改分类 / 标签的补丁：标签三选一（setTags 优先） */
export interface AssetMetaPatch {
  category?: string
  addTags?: string[]
  removeTags?: string[]
  setTags?: string[]
}

/** 批量修改结果 */
export interface AssetMetaUpdateResult {
  assets: LibraryAsset[]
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
  assets: LibraryAsset[]
  deleted: number
  failed: AssetDeleteFailure[]
}

/** 批量导出失败条目 */
export interface AssetExportFailure {
  name: string
  reason: string
}

/** 批量导出结果 */
export interface AssetBatchExportResult {
  directory: string
  exported: number
  failed: AssetExportFailure[]
}

/** 资产批量操作进度：delete 为条目数，export 为字节数 */
export interface AssetProgress {
  kind: "delete" | "export"
  processed: number
  total: number
}

/** 作品库目录结构：organized = works/ 新结构；legacy = 日期文件夹仍在根目录；empty = 还没有作品 */
export type LibraryStructure = "organized" | "legacy" | "empty"

/** 作品库结构信息：用于展示「整理目录」入口与迁移说明 */
export interface LibraryStructureInfo {
  structure: LibraryStructure
  /** 作品目录相对根目录的路径；legacy / empty 时为空字符串 */
  worksDir: string
  /** 数据目录相对根目录的路径（操作记录等） */
  dataDir: string
  /** 根目录下可识别为日期的文件夹数量 */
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

/** 本地 Chrome 侧边栏插件 Bridge 状态与配对信息 */
export interface BridgeInfo {
  running: boolean
  url: string
  port: number
  token: string
}

export interface DesktopApi {
  /** 选择作品库根目录，返回真实绝对路径；用户取消返回 null */
  pickDirectory(): Promise<{ path: string; name: string } | null>
  scanLibrary(rootPath: string): Promise<ScannedWork[]>
  /** 检测作品库目录结构（organized / legacy / empty） */
  libraryStructure(rootPath: string): Promise<LibraryStructureInfo>
  /** 一键整理目录：日期文件夹移入 works/，并创建 data/records/ */
  migrateLibrary(rootPath: string): Promise<LibraryMigrationResult>
  /** 追加一条关键操作记录（写入 <库>/data/records/YYYY-MM.jsonl） */
  recordEvent(rootPath: string, action: string, detail?: Record<string, unknown>): Promise<void>
  writeTextFile(absolutePath: string, text: string): Promise<{ size: number; modified: number }>
  /** 保存剪贴板图片到临时目录，返回绝对路径（画布粘贴用） */
  savePastedImage(dataUrl: string, extension: string): Promise<string>
  /**
   * 把渲染层生成的图片字节另存到用户选择的位置：
   * 主进程先弹出系统保存框，选好位置后才写入磁盘；用户取消返回 null。
   */
  saveImageAs(payload: {
    data: ArrayBuffer
    defaultFileName: string
    extension: string
    filterName?: string
  }): Promise<{ path: string } | null>
  deleteFile(absolutePath: string): Promise<void>
  deleteWorkFolder(absolutePath: string): Promise<void>
  createWork(payload: {
    rootPath: string
    dateKey: string
    title: string
    media: DraftMediaInput[]
    text: string
  }): Promise<SavedWorkLocation>
  saveWorkDraft(payload: SaveWorkDraftPayload): Promise<SavedWorkLocation>
  pickMediaFiles(): Promise<NewMediaFile[]>
  /** 原生选择器只挑选图片（资产库上传），返回绝对路径列表 */
  pickImageFiles(): Promise<string[]>
  /** 把拖入窗口的 File 对象转成磁盘绝对路径（preload 用 webUtils.getPathForFile 实现） */
  getFilePath(file: File): string
  packageWorksToZip(works: ZipWorkInput[]): Promise<ZipResult | null>
  /** 中途取消 ZIP 打包 */
  cancelZipPackaging(): Promise<boolean>
  /** 订阅打包进度，返回取消订阅函数 */
  onZipProgress(callback: (progress: ZipProgress) => void): () => void
  /** 导出单个作品为 PDF（每张图片一页，支持水印）；用户取消保存返回 null */
  exportWorkPdf(work: PdfWorkInput, settings: PdfWatermarkSettings): Promise<PdfExportResult | null>
  /** 批量导出作品为多个独立 PDF；用户取消目录选择返回 null */
  exportWorksPdf(works: PdfWorkInput[], settings: PdfWatermarkSettings): Promise<PdfBatchExportResult | null>
  /** 中途取消 PDF 导出 */
  cancelPdfExport(): Promise<boolean>
  /** 订阅批量 PDF 导出进度，返回取消订阅函数 */
  onPdfProgress(callback: (progress: PdfProgress) => void): () => void
  /** 监听本地作品库目录变更（防抖后触发回调） */
  watchLibrary(rootPath: string): Promise<void>
  unwatchLibrary(): Promise<void>
  onLibraryChanged(callback: (rootPath: string) => void): () => void
  revealInFolder(absolutePath: string): Promise<void>
  /** 资产库：随作品库存放在 <库>/data/assets，按库隔离 */
  assets: {
    /** 读取指定作品库的全部资产（按加入时间倒序） */
    list(rootPath: string): Promise<LibraryAsset[]>
    /** 导入本地图片文件（自动去重） */
    importFiles(rootPath: string, paths: string[]): Promise<AssetImportResult>
    /** 从 http/https 图片链接导入 */
    importFromUrl(rootPath: string, url: string): Promise<AssetImportResult>
    /** 从系统剪贴板导入图片 */
    importFromClipboard(rootPath: string): Promise<AssetImportResult>
    /** 删除资产（同时删除磁盘文件） */
    remove(rootPath: string, id: string): Promise<LibraryAsset[]>
    /** 批量删除资产（逐条回传进度） */
    removeMany(rootPath: string, ids: string[]): Promise<AssetBatchDeleteResult>
    /** 批量修改分类 / 标签 */
    updateMeta(rootPath: string, ids: string[], patch: AssetMetaPatch): Promise<AssetMetaUpdateResult>
    /** 批量导出到用户选择的文件夹；用户取消返回 null */
    exportAssets(rootPath: string, ids: string[]): Promise<AssetBatchExportResult | null>
    /** 订阅资产批量操作进度，返回取消订阅函数 */
    onProgress(callback: (progress: AssetProgress) => void): () => void
    /** 重命名资产 */
    rename(rootPath: string, id: string, name: string): Promise<LibraryAsset[]>
    /** 在访达 / 资源管理器中定位资产文件 */
    reveal(rootPath: string, id: string): Promise<void>
  }
  recent: {
    load(): Promise<RecentDirectoryRecord[]>
    remember(payload: { path: string; name: string }): Promise<RecentDirectoryRecord[]>
    remove(id: string): Promise<RecentDirectoryRecord[]>
    getLastId(): Promise<string>
  }
  bridge?: {
    getInfo(): Promise<BridgeInfo>
    rotateToken(): Promise<BridgeInfo>
  }
}

declare global {
  interface Window {
    desktop: DesktopApi
  }
}
