import type { PdfWatermarkElement, PdfWatermarkSettings } from "@/types/desktop"

/** 上传素材弹窗中的待上传项：统一表示本地文件或网络链接 */
export interface UploadPendingItem {
  /** 去重键：file:<绝对路径> 或 url:<链接> */
  key: string
  /** 来源类型：本地文件 / 网络链接 */
  kind: "file" | "url"
  /** 本地绝对路径或图片链接 */
  value: string
  /** 展示名称（不含扩展名，用于悬停提示与无障碍描述） */
  name: string
  /** 预览地址：本地文件走 media://，链接直接使用原地址 */
  preview: string
}

/** 文字样式中可被预设覆盖的字段（都是元素上的可选样式字段） */
export type TextStylePatch = Pick<
  PdfWatermarkElement,
  "fontFamily" | "fontWeight" | "italic" | "underline" | "strike" | "color"
>

export interface TextStylePreset {
  id: string
  name: string
  style: TextStylePatch
}

/** 绘制工具标识：铅笔为自由手绘，其余为形状 */
export type DrawingTool = "pencil" | "rect" | "line" | "arrow" | "ellipse"

/** 编辑器当前工具：选择/移动、文字插入，或某个绘制工具 */
export type EditorTool = "select" | DrawingTool | "text"

/**
 * 进行中的绘制手势：工具、已采集的绘制点位，以及发起手势的指针 id。
 * pointerId 用于窗口级兜底监听里过滤掉其它指针（多指）的事件。
 */
export type DrawingGesture = {
  tool: DrawingTool
  points: Array<{ x: number; y: number }>
  pointerId: number
}

/** 行内文字草稿：点击页面后在点击位置渲染输入框 */
export interface TextDraft {
  /** 输入框左上角在画布中的逻辑坐标（新建文字时使用） */
  x: number
  y: number
  value: string
  fontFamily: string
  /** 字号：占页面宽度的百分比（与文字元素字段一致） */
  sizePercent: number
  color: string
  align: "left" | "center" | "right"
  /**
   * 正在编辑的已有文字元素 id（双击文字元素进入编辑时写入）。
   * 为空表示新建文字：提交时新增元素；
   * 有值时提交只更新该元素的内容/字体/字号/颜色/对齐，位置、旋转、缩放均保持不变。
   */
  elementId?: string
}

/** 元素在画布上的几何信息（全部为 CSS 像素） */
export interface ElementGeometry {
  element: PdfWatermarkElement
  /** 中心点 */
  cx: number
  cy: number
  /** 内容的宽高（已包含缩放） */
  width: number
  height: number
  /** 旋转后外接矩形宽高（用于边界判定） */
  boxWidth: number
  boxHeight: number
  /** 旋转弧度 */
  radians: number
}

/** 命中结果：ids 是该命中单元包含的元素 id（组合时为一整组的全部 id） */
export type HitResult =
  | { kind: "element"; ids: string[] }
  | { kind: "resize"; ids: string[]; direction: 1 | -1; cursor: string; corner: string; group: boolean }
  // corner 为触发旋转的角点标识（四个角感应区之一）
  | { kind: "rotate"; ids: string[]; cursor: string; corner: string; group: boolean }
  | null

/** 系统剪贴板中可被画布识别的粘贴内容 */
export type SystemPastePayload =
  | { kind: "image"; dataUrl: string; extension: string }
  | { kind: "text"; text: string }

/** 交互模式 */
export type Interaction = "move" | "resize" | "rotate"

/**
 * 选择框：
 * - single：只选中一个未组合元素，沿用原有的旋转虚线框与角手柄；
 * - group：组合或多选，使用所有成员的外接矩形，作为一个整体缩放/旋转。
 */
export type SelectionFrame =
  | { kind: "single"; ids: string[]; geometry: ElementGeometry }
  | { kind: "group"; ids: string[]; cx: number; cy: number; width: number; height: number }
  | null

/** 一次拖拽手势的起点快照（移动 / 缩放 / 旋转，均支持单个元素与整组） */
export type DragStartState =
  | {
      kind: "move"
      /** 参与移动的元素 id（组合/多选时为一整组） */
      ids: string[]
      pointerX: number
      pointerY: number
      /** 手势开始时选中区域的中心（百分比），用于吸附计算 */
      centerXPercent: number
      centerYPercent: number
      /** 每个元素移动前的位置：位移始终基于快照累计，避免逐帧漂移 */
      entries: Array<{ id: string; xPercent: number; yPercent: number }>
    }
  | {
      kind: "resize"
      /** 是否为组合/多选的整组缩放 */
      group: false
      id: string
      ids: string[]
      pointerX: number
      pointerY: number
      direction: 1 | -1
      scaleX: number
      scaleY: number
      baseWidth: number
      baseHeight: number
    }
  | {
      kind: "resize"
      group: true
      ids: string[]
      pointerX: number
      pointerY: number
      /** 缩放锚点（拖动角点的对角点，画布逻辑像素） */
      anchorX: number
      anchorY: number
      /** 手势开始时指针到锚点的距离，用于换算等比缩放倍率 */
      startDistance: number
      /** 每个元素的初始中心与尺寸，等比缩放始终基于快照计算 */
      entries: Array<{ id: string; startCx: number; startCy: number; sizePercent: number }>
    }
  | {
      kind: "rotate"
      group: false
      id: string
      ids: string[]
      pointerX: number
      pointerY: number
      rotation: number
      angle: number
    }
  | {
      kind: "rotate"
      group: true
      ids: string[]
      pointerX: number
      pointerY: number
      /** 整组旋转中心（画布逻辑像素） */
      centerX: number
      centerY: number
      /** 每个元素的初始中心与角度 */
      entries: Array<{ id: string; startCx: number; startCy: number; rotation: number }>
    }

export type PanelTab = "watermark" | "sticker" | "page"
export type RailView = "watermark" | "assets" | "layers" | "page" | null
export type ImageDownloadFormat = "png" | "jpeg" | "webp"

export type DragPreview = { ids: string[]; dxPercent: number; dyPercent: number } | null

export type RotationPreview =
  | { kind: "single"; id: string; rotation: number }
  | {
      kind: "group"
      centerX: number
      centerY: number
      delta: number
      entries: Array<{ id: string; startCx: number; startCy: number; rotation: number }>
    }
  | null

export type ContextMenuState = { x: number; y: number; ids: string[] } | null
export type EditorGuides = { v: number[]; h: number[] }
export type GroupScaleBase = {
  anchorX: number
  anchorY: number
  entries: Array<{ id: string; cx: number; cy: number; sizePercent: number }>
} | null

export interface WatermarkEditorDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** 打开弹窗时的初始配置（多元素） */
  settings: PdfWatermarkSettings
  /** 预览底图：导出作品的全部图片绝对路径，按顺序一一对应 PDF 的每一页 */
  previewImagePaths?: string[]
  /** 原图字节数（路径 → 大小）：用于导出体积预估 */
  previewImageSizes?: Record<string, number>
  /** 导出目标描述，例如「作品《xxx》· 3 张图片」，显示在标题下方 */
  targetLabel?: string
  /** 作品库根目录：用于把资产库等关键操作记录写入 <库>/data/records/ */
  libraryRoot?: string
  /** 点击「确定保存」时回调 */
  onSave: (next: PdfWatermarkSettings) => void
}
