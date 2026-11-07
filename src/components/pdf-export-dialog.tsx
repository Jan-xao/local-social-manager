import { lazy, Suspense, useEffect, useState } from "react"

import type { PdfWatermarkElement, PdfWatermarkSettings } from "@/types/desktop"

const LazyWatermarkEditorDialog = lazy(() =>
  import("@/components/watermark-editor/watermark-editor-dialog").then((module) => ({
    default: module.WatermarkEditorDialog,
  })),
)

/** localStorage 键：水印设置在导出弹窗中持久化，下次打开自动回填 */
const WATERMARK_STORAGE_KEY = "pdf-export-watermark-settings"

/** 页面与底图的默认值：与旧版固定 7.5×10 英寸、完整显示保持一致 */
const DEFAULT_PAGE = {
  pageWidthInch: 7.5,
  pageHeightInch: 10,
  imageScale: 1,
  imageOffsetXPercent: 0,
  imageOffsetYPercent: 0,
  // 默认保留底图像素尺寸
  exportQuality: 100,
}

/** 默认水印设置：默认关闭；元素列表为空，由用户在编辑器里添加 */
const DEFAULT_SETTINGS: PdfWatermarkSettings = {
  enabled: false,
  elements: [],
  ...DEFAULT_PAGE,
}

/** 默认字体栈：与编辑器画布、导出端 CSS 保持一致 */
const DEFAULT_FONT_FAMILY = 'system-ui, -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif'

/** 水印元素的默认值：用于迁移旧配置或补齐缺失字段 */
const DEFAULT_ELEMENT: PdfWatermarkElement = {
  id: "wm_default",
  // 旧配置没有作用范围字段：按「全部页面的水印」处理，保证升级后行为不变
  scope: "all",
  pagePaths: [],
  type: "text",
  text: "",
  // 旧的文字样式等同于系统默认字体的半粗体黑色文字
  fontFamily: DEFAULT_FONT_FAMILY,
  fontWeight: 600,
  italic: false,
  underline: false,
  strike: false,
  color: "#111111",
  imagePath: "",
  opacity: 30,
  sizePercent: 12,
  scaleX: 1,
  scaleY: 1,
  xPercent: 50,
  yPercent: 85,
  rotation: 0,
  tile: false,
  tileGap: 5,
  lockAspect: true,
}

/**
 * 旧版九宫格位置 → 中心点百分比。
 * 仅用于迁移浏览器里历史保存的配置，保证升级后水印不会跳位。
 */
const legacyPositionPresets: Record<string, { x: number; y: number }> = {
  "top-left": { x: 22, y: 15 },
  "top-center": { x: 50, y: 15 },
  "top-right": { x: 78, y: 15 },
  "middle-left": { x: 22, y: 50 },
  "middle-center": { x: 50, y: 50 },
  "middle-right": { x: 78, y: 50 },
  "bottom-left": { x: 22, y: 85 },
  "bottom-center": { x: 50, y: 85 },
  "bottom-right": { x: 78, y: 85 },
}

/** 数值夹取（防止读取到脏数据或输入越界） */
function clampNumber(value: unknown, min: number, max: number, fallback: number) {
  const parsed = typeof value === "number" ? value : Number(value)
  if (!Number.isFinite(parsed)) return fallback
  return Math.min(max, Math.max(min, parsed))
}

/** 生成一个元素 id（仅界面使用） */
function createElementId() {
  return `wm_${Math.random().toString(36).slice(2, 10)}`
}

/** 规范化单个元素：补齐缺失字段并夹取数值，兼容旧版单水印配置 */
function normalizeElement(raw: Partial<PdfWatermarkElement> | null | undefined): PdfWatermarkElement {
  // 平铺布局由预览编辑器保存：只保留合法坐标并限制数量，旧配置没有该字段时为 undefined
  const tileOffsets = Array.isArray(raw?.tileOffsets)
    ? raw.tileOffsets
        .map((offset) => ({
          xPercent: clampNumber(offset?.xPercent, 0, 100, 50),
          yPercent: clampNumber(offset?.yPercent, 0, 100, 50),
        }))
        .slice(0, 2000)
    : []
  // 形状种类：只接受四种合法取值；后面同时用于修正元素类型
  const shapeKind =
    raw?.shapeKind === "rect" || raw?.shapeKind === "line" || raw?.shapeKind === "arrow" || raw?.shapeKind === "ellipse"
      ? raw.shapeKind
      : undefined
  return {
    id: typeof raw?.id === "string" && raw.id ? raw.id : createElementId(),
    // 图层自定义名称：双击图层行重命名时写入；空字符串按未命名处理，回落到默认显示名
    name: typeof raw?.name === "string" && raw.name.trim() ? raw.name.trim().slice(0, 60) : undefined,
    // 组合 id：编辑器用它把同组元素当作一个图层；缺失或为空时表示未组合
    groupId: typeof raw?.groupId === "string" && raw.groupId ? raw.groupId : undefined,
    // 作用范围：旧配置缺省为「全部页面」；只有明确的 pages 才按贴图处理
    scope: raw?.scope === "pages" ? "pages" : "all",
    // 贴图目标页：只保留字符串路径，并限制数量防止脏数据过大
    pagePaths: Array.isArray(raw?.pagePaths)
      ? raw.pagePaths.filter((path): path is string => typeof path === "string").slice(0, 200)
      : [],
    // 元素类型：兼容旧配置（只有 text / image），并保留新增的手绘与形状
    // 旧数据里若手绘类型带有形状种类，统一迁移为 shape，保证形状菜单添加的元素类型一致
    type:
      raw?.type === "image" || raw?.type === "text"
        ? raw.type
        : raw?.type === "shape"
          ? "shape"
          : raw?.type === "draw"
            ? shapeKind
              ? "shape"
              : "draw"
            : "text",
    shapeKind,
    // 笔迹点：归一化到 0~1，限制数量防止脏数据过大
    points: Array.isArray(raw?.points)
      ? raw.points
          .map((point) => ({
            x: clampNumber(point?.x, 0, 1, 0),
            y: clampNumber(point?.y, 0, 1, 0),
          }))
          .slice(0, 5000)
      : undefined,
    // 包围盒比例与描边样式：手绘/形状专用
    aspect: raw?.aspect === undefined ? undefined : clampNumber(raw?.aspect, 0.02, 20, 1),
    strokeColor:
      typeof raw?.strokeColor === "string" && /^#[0-9a-fA-F]{6}$/.test(raw.strokeColor)
        ? raw.strokeColor
        : undefined,
    strokeWidth: raw?.strokeWidth === undefined ? undefined : clampNumber(raw?.strokeWidth, 0.1, 5, 0.6),
    text: typeof raw?.text === "string" ? raw.text : "",
    // 文字样式：旧配置没有这些字段时回落到系统默认样式
    fontFamily:
      typeof raw?.fontFamily === "string" && raw.fontFamily.trim()
        ? raw.fontFamily
        : DEFAULT_FONT_FAMILY,
    fontWeight: Math.round(clampNumber(raw?.fontWeight, 100, 900, DEFAULT_ELEMENT.fontWeight ?? 600) / 100) * 100,
    italic: Boolean(raw?.italic),
    underline: Boolean(raw?.underline),
    strike: Boolean(raw?.strike),
    // 只接受标准十六进制颜色，防止脏数据写进导出样式
    color:
      typeof raw?.color === "string" && /^#[0-9a-fA-F]{6}$/.test(raw.color)
        ? raw.color
        : DEFAULT_ELEMENT.color,
    // 文字对齐：只接受三种合法取值，其余回落居中（旧配置没有该字段）
    align:
      raw?.align === "left" || raw?.align === "right" || raw?.align === "center"
        ? raw.align
        : undefined,
    imagePath: typeof raw?.imagePath === "string" ? raw.imagePath : "",
    opacity: clampNumber(raw?.opacity, 0, 100, DEFAULT_ELEMENT.opacity),
    sizePercent: clampNumber(raw?.sizePercent, 1, 100, DEFAULT_ELEMENT.sizePercent),
    scaleX: clampNumber(raw?.scaleX, 0.2, 5, 1),
    scaleY: clampNumber(raw?.scaleY, 0.2, 5, 1),
    // 位置允许超出画布：拖动不设边界，元素可以被移到可视区域外，因此放宽夹取范围
    xPercent: clampNumber(raw?.xPercent, -100, 200, DEFAULT_ELEMENT.xPercent),
    yPercent: clampNumber(raw?.yPercent, -100, 200, DEFAULT_ELEMENT.yPercent),
    rotation: clampNumber(raw?.rotation, -180, 180, DEFAULT_ELEMENT.rotation),
    flipX: raw?.flipX ? true : undefined,
    flipY: raw?.flipY ? true : undefined,
    tile: Boolean(raw?.tile),
    tileGap: clampNumber(raw?.tileGap, 0, 30, DEFAULT_ELEMENT.tileGap),
    // 仅平铺元素保留布局；非平铺或空布局时清空，避免旧数据误用
    tileOffsets: raw?.tile && tileOffsets.length > 0 ? tileOffsets : undefined,
    // 旧配置没有该字段时默认锁定比例
    lockAspect: raw?.lockAspect === undefined ? true : Boolean(raw?.lockAspect),
    locked: raw?.locked ? true : undefined,
    textCase: raw?.textCase === "upper" ? "upper" : undefined,
    lineHeight: raw?.lineHeight === undefined ? undefined : clampNumber(raw.lineHeight, 0, 200, 0),
    letterSpacing: raw?.letterSpacing === undefined ? undefined : clampNumber(raw.letterSpacing, 0, 100, 0),
    dashStyle:
      raw?.dashStyle === "dashed" || raw?.dashStyle === "dotted" || raw?.dashStyle === "dotted-large"
        ? raw.dashStyle
        : raw?.dashStyle === "solid"
          ? "solid"
          : undefined,
    cornerRadius: raw?.cornerRadius === undefined ? undefined : clampNumber(raw.cornerRadius, 0, 50, 0),
    fillColor:
      typeof raw?.fillColor === "string" && /^#[0-9a-fA-F]{6}$/.test(raw.fillColor)
        ? raw.fillColor
        : undefined,
  }
}

/** 规范化页面尺寸与底图变换：旧配置没有这些字段时回落到 7.5×10 英寸、完整显示 */
function normalizePageSettings(raw: Partial<PdfWatermarkSettings>) {
  return {
    pageWidthInch: clampNumber(raw.pageWidthInch, 1, 30, DEFAULT_PAGE.pageWidthInch),
    pageHeightInch: clampNumber(raw.pageHeightInch, 1, 30, DEFAULT_PAGE.pageHeightInch),
    // 底图缩放不低于 0.5，避免缩到看不见
    imageScale: clampNumber(raw.imageScale, 0.5, 4, DEFAULT_PAGE.imageScale),
    // 偏移用页面百分比表达，允许适度超出页面
    imageOffsetXPercent: clampNumber(raw.imageOffsetXPercent, -100, 100, DEFAULT_PAGE.imageOffsetXPercent),
    imageOffsetYPercent: clampNumber(raw.imageOffsetYPercent, -100, 100, DEFAULT_PAGE.imageOffsetYPercent),
    // 导出画质：仅接受 1–100 的整数，旧配置缺省时用中等画质
    exportQuality: Math.round(clampNumber(raw.exportQuality, 1, 100, DEFAULT_PAGE.exportQuality)),
  }
}

/** 从 localStorage 读取上次保存的水印设置；旧版单水印配置自动迁移为第一个元素 */
function loadSettings(): PdfWatermarkSettings {
  try {
    const raw = window.localStorage.getItem(WATERMARK_STORAGE_KEY)
    if (!raw) return DEFAULT_SETTINGS
    // 旧版字段（type/text/imagePath/position 等）在迁移逻辑中读取
    const saved = JSON.parse(raw) as Partial<PdfWatermarkSettings> &
      Partial<PdfWatermarkElement> & { position?: string }

    // 新格式：已经是元素列表，逐项规范化
    if (Array.isArray(saved.elements)) {
      return {
        enabled: Boolean(saved.enabled),
        elements: saved.elements.map((element) => normalizeElement(element)),
        ...normalizePageSettings(saved),
      }
    }

    // 旧格式：单水印，迁移为一个元素；没有内容时不生成空元素
    const hasLegacyContent =
      saved.type === "image" ? (saved.imagePath ?? "").length > 0 : (saved.text ?? "").trim().length > 0
    if (!hasLegacyContent) return { ...DEFAULT_SETTINGS, enabled: Boolean(saved.enabled) }
    const legacyPosition = saved.position ? legacyPositionPresets[saved.position] : undefined
    return {
      enabled: Boolean(saved.enabled),
      elements: [
        normalizeElement({
          ...saved,
          // 旧配置的 position 九宫格换算成中心点百分比
          xPercent: saved.xPercent ?? legacyPosition?.x,
          yPercent: saved.yPercent ?? legacyPosition?.y,
        }),
      ],
      ...normalizePageSettings(saved),
    }
  } catch {
    // 解析失败时直接回退默认值，不影响导出流程
    return DEFAULT_SETTINGS
  }
}

interface PdfExportDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** 导出目标描述，例如「作品《xxx》· 3 张图片」 */
  targetLabel: string
  /** 预览底图：导出作品的全部图片绝对路径，按顺序对应 PDF 的每一页（没有图片时为空数组） */
  previewImagePaths?: string[]
  /** 原图字节数（路径 → 大小）：用于导出体积预估 */
  previewImageSizes?: Record<string, number>
  /** 作品库根目录：用于把资产库等关键操作写入 <库>/data/records/ */
  libraryRoot?: string
  /** 用户点击「开始导出」时回调；由调用方关闭弹窗并执行真正的导出 */
  onConfirm: (settings: PdfWatermarkSettings) => void
}

/**
 * PDF 导出入口：不再有中间的设置弹窗，点击导出直接进入水印预览编辑器。
 * 编辑器里的「开始导出」会先把设置落盘，再把设置交回调用方执行导出。
 */
export function PdfExportDialog({ open, onOpenChange, targetLabel, previewImagePaths, previewImageSizes, libraryRoot, onConfirm }: PdfExportDialogProps) {
  // 首次挂载时读取上次保存的设置（水印元素、页面尺寸、底图变换）
  const [settings, setSettings] = useState<PdfWatermarkSettings>(loadSettings)
  const [editorMounted, setEditorMounted] = useState(open)

  useEffect(() => {
    if (open) setEditorMounted(true)
  }, [open])

  // 设置变化后延迟写入 localStorage：拖拽时会高频变化，节流避免每帧同步写盘
  useEffect(() => {
    const timer = window.setTimeout(() => persistSettings(settings), 300)
    return () => window.clearTimeout(timer)
  }, [settings])

  /** 把当前设置写入 localStorage（导出前也会立即调用一次，避免节流导致丢失最后一次修改） */
  function persistSettings(value: PdfWatermarkSettings) {
    try {
      window.localStorage.setItem(WATERMARK_STORAGE_KEY, JSON.stringify(value))
    } catch {
      // 存储不可用（隐私模式等）时忽略，不影响导出
    }
  }

  /** 编辑器点击「开始导出」：写回设置、立即持久化，再关闭弹窗并交给调用方导出 */
  function handleExport(next: PdfWatermarkSettings) {
    setSettings(next)
    persistSettings(next)
    onOpenChange(false)
    onConfirm(next)
  }

  if (!editorMounted) return null

  return (
    <Suspense fallback={null}>
      <LazyWatermarkEditorDialog
        open={open}
        onOpenChange={onOpenChange}
        settings={settings}
        previewImagePaths={previewImagePaths}
        previewImageSizes={previewImageSizes}
        targetLabel={targetLabel}
        libraryRoot={libraryRoot}
        onSave={handleExport}
      />
    </Suspense>
  )
}
