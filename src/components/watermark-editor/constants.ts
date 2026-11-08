import type { DrawingTool, TextStylePreset } from "./types"

export {
  DRAW_CLICK_SLOP_PX,
  IMAGE_OFFSET_LIMIT,
  IMAGE_SNAP_THRESHOLD_PX,
  MAX_TILES_PER_ELEMENT,
  MIN_LINE_LENGTH_PX,
  MIN_SHAPE_SIDE_PX,
  PASTE_IMAGE_FIT_RATIO,
  ROTATION_BOUNDARY,
  ROTATION_RELEASE_DEGREES,
  ROTATION_SNAPS,
  ROTATION_SNAP_DEGREES,
} from "./math"

/** 支持的水印图片格式（与主进程的 MIME 映射保持一致，含矢量图 SVG） */
export const ACCEPTED_IMAGE_TYPES =
  ".png,.jpg,.jpeg,.jfif,.webp,.gif,.bmp,.svg,.avif,.ico,image/png,image/jpeg,image/webp,image/gif,image/bmp,image/svg+xml,image/avif,image/x-icon"

/** 一次添加图片的最大数量：文件选择器可多选，但单次最多创建 20 个图片元素 */
export const MAX_IMAGE_BATCH = 20

/** 资产库拖拽到画布时使用的自定义 MIME：与浏览器文件拖拽区分，避免误触发文件导入 */
export const ASSET_DRAG_MIME = "application/x-pdf-asset"

/** 上传弹窗支持的图片扩展名（与主进程一致）：拖拽 / 粘贴时先做一次本地过滤，减少无效请求 */
export const UPLOAD_IMAGE_EXTENSION_PATTERN = /\.(png|jpe?g|jfif|webp|gif|bmp|avif|svg|ico)$/i

/** 一批上传最多可选的标签数量 / 单个标签最大长度：与主进程 normalizeTag 的规则保持一致 */
export { MAX_TAGS_PER_ASSET as MAX_UPLOAD_TAGS } from "../../../electron/asset-utils.cjs"

/**
 * 预览区的水平安全边距：
 * - 左侧为页缩略图悬浮区（104px + 外边距），避免 PDF 页面压住缩略图；
 * - 右侧为胶囊工具栏占位（收起 46px / 展开 360px + 外边距）。
 * 预览区据此计算可用中间区域，使 PDF 页面在工具栏展开/收起时始终居中。
 */
export const PREVIEW_INSET_LEFT = 120
export const PREVIEW_INSET_RIGHT_COLLAPSED = 62
export const PREVIEW_INSET_RIGHT_EXPANDED = 376

/** 预览缩放范围与步长：仅影响预览显示大小，不改变画布内部坐标与导出尺寸 */
export const ZOOM_MIN = 0.4
export const ZOOM_MAX = 2
export const ZOOM_STEP = 0.1
// 画布缩放过渡时长（毫秒）：按钮、菜单、适应画布触发的缩放使用过渡动画
export const ZOOM_TRANSITION_MS = 180

/** 画布逻辑尺寸的基准值（CSS 像素）：3:4 竖版，与默认导出页面比例一致 */
export const BASE_CANVAS_WIDTH = 420
export const BASE_CANVAS_HEIGHT = 560

/**
 * —— 页面尺寸规范 ——
 * 画面（画布）采用「基准尺寸 + 等比缩放」的适配规则，保证任何纸张比例下：
 * 1) 短边不小于 MIN_CANVAS_SIDE，避免极端比例导致无法操作；
 * 2) 高度不超过 BASE_CANVAS_HEIGHT，常规竖版页面一屏可见；
 * 3) 比例始终与导出纸张一致，预览不拉伸、不裁切。
 */
export const PAGE_SIZE_MIN_INCH = 1
export const PAGE_SIZE_MAX_INCH = 30
export const MIN_CANVAS_SIDE = 160

/** —— 底图规范 —— */
/** 底图缩放范围：1 = 完整显示（contain），>1 放大裁切 */
export const IMAGE_SCALE_MIN = 0.5
export const IMAGE_SCALE_MAX = 4

/** 常用页面尺寸预设（英寸）：一键套用，覆盖手机竖图、方图、A4 等常见场景 */
export const PAGE_PRESETS = [
  { label: "3:4", width: 7.5, height: 10 },
  { label: "1:1", width: 8, height: 8 },
  { label: "4:5", width: 8, height: 10 },
  { label: "9:16", width: 7.5, height: 13.3 },
  { label: "A4", width: 8.27, height: 11.69 },
]

/** 自定义页面尺寸的记忆键：下次打开可直接一键恢复 */
export const CUSTOM_PAGE_STORAGE_KEY = "pdf-page-custom-size"

/** 导出画质档位：100 表示保留原图分辨率 */
export const EXPORT_QUALITY_PRESETS = [
  { label: "轻量", value: 70 },
  { label: "均衡", value: 85 },
  { label: "高画质", value: 95 },
  { label: "原图无损（推荐）", value: 100 },
]

/**
 * 编辑器弹窗的固定高度（像素）。
 * 使用明确数值而不是按内容/视口比例自适应，保证：
 * 切换纸张比例、页数变化、窗口缩放时弹窗整体位置与高度都不跳动。
 */
export const EDITOR_DIALOG_HEIGHT = 840

/** 手柄命中半径（比视觉尺寸略大，便于鼠标与触摸抓取） */
export const HANDLE_HIT_RADIUS = 11
/** 角手柄的视觉边长（正方形，剪映风格） */
export const HANDLE_SIZE = 10
/** 吸附进入距离（CSS 像素）：指针非常接近参考线时才自动对齐，减少拖动途中的频繁吸附 */
export const SNAP_THRESHOLD = 4
/**
 * 吸附脱离距离（CSS 像素，滞回区）：
 * 已吸附后必须明显拖离才解除，避免在临界点反复「吸住 → 脱开」造成画面抖动。
 */
export const SNAP_RELEASE_THRESHOLD = 10
/** 旋转跟手平滑系数（0~1，越大越跟手）：消除指针抖动造成的角度跳变 */
export const ROTATION_SMOOTHING = 0.75
/** 起手死区（CSS 像素）：指针位移小于该值时不改角度，避免点击手柄时误转 */
export const ROTATION_START_THRESHOLD = 3

/** 角度步进的单步步长（与输入框 step 保持一致，保证单步与循环每次调整量相同） */
export const ANGLE_STEP_SIZE = 1
/** 长按角度步进按钮的起始延迟（毫秒）：按住超过该时长后进入连续调整 */
export const ANGLE_STEP_HOLD_DELAY = 350
/** 连续调整的重复间隔（毫秒）：每次仍只走 ANGLE_STEP_SIZE，越界由环绕逻辑接管 */
export const ANGLE_STEP_REPEAT_INTERVAL = 60

/** 撤销栈容量：最多保留多少步历史，防止长时间编辑占用过多内存 */
export const HISTORY_LIMIT = 50
/** 历史快照的防抖间隔（毫秒）：连续拖动/滑杆变化合并为一步撤销 */
export const HISTORY_COMMIT_DELAY = 300
/** 方向键微调步长（百分比）：0.25% ≈ 画布上的 1 个逻辑像素 */
export const NUDGE_STEP_PERCENT = 0.25
/** 按住 Shift 时方向键微调步长（百分比）：1% ≈ 画布上的 4 个逻辑像素 */
export const NUDGE_STEP_PERCENT_FAST = 1
/** 粘贴后的最小可见尺寸（画布逻辑像素）：保证元素至少有一部分留在可视区域内 */
export const PASTE_MIN_VISIBLE_PX = 12

/**
 * —— 剪映风格「四角旋转感应区」可配置参数 ——
 * 想调整感应范围、旋转灵敏度或光标样式，只需要修改这一个对象。
 */
export const ROTATION_SENSOR_CONFIG = {
  /** 感应区外半径（CSS 像素）：从角点向外延伸该距离内都会显示旋转光标（需大于角点缩放手柄命中半径） */
  outerRadius: 28,
  /** 旋转灵敏度：指针角度增量 × 该系数；1 为 1:1 跟手，越大越灵敏、越小越精细 */
  sensitivity: 1,
  /** 光标视觉边长（浏览器对自定义光标尺寸一般限制在 32×32 以内） */
  cursorSize: 28,
  /** 光标热点（28×28 取中心 14，让图形围绕指针中心绘制） */
  cursorHotspot: 14,
  /** 光标主体颜色 */
  cursorColor: "#111827",
  /** 光标白色外圈颜色：保证在深色底图上也能看清 */
  cursorHaloColor: "#ffffff",
} as const

/** 绘制字体族（与导出端 PDF 模板的 font-family 完全一致，避免换行/宽度差异） */
export const FONT_FAMILY = 'system-ui, -apple-system, "PingFang SC", "Microsoft YaHei", sans-serif'
/** 文字水印颜色（与导出端 .wm-text 的 color 一致） */
export const TEXT_COLOR = "#111111"

/** 可选字体族：都是主流系统自带或可回退的安全字体栈，保证跨平台渲染一致 */
export const FONT_FAMILY_OPTIONS = [
  { label: "系统默认", value: FONT_FAMILY },
  {
    label: "黑体 / 无衬线",
    value: '"PingFang SC", "Microsoft YaHei", "Noto Sans CJK SC", "Heiti SC", Arial, sans-serif',
  },
  {
    label: "宋体 / 衬线",
    value: '"Songti SC", "SimSun", "Noto Serif CJK SC", Georgia, "Times New Roman", serif',
  },
  { label: "楷体", value: '"Kaiti SC", "KaiTi", "STKaiti", Georgia, serif' },
  { label: "圆体", value: '"Yuanti SC", "YouYuan", "PingFang SC", "Microsoft YaHei", sans-serif' },
  { label: "等宽", value: '"SFMono-Regular", Menlo, Consolas, "Courier New", monospace' },
  { label: "英文手写", value: '"Comic Sans MS", "Chalkboard SE", "Segoe Print", cursive' },
]

/** 字体粗细选项：与 CSS font-weight 的标准档位一致 */
export const FONT_WEIGHT_OPTIONS = [
  { label: "细体 300", value: 300 },
  { label: "常规 400", value: 400 },
  { label: "中等 500", value: 500 },
  { label: "半粗 600", value: 600 },
  { label: "粗体 700", value: 700 },
  { label: "特粗 800", value: 800 },
  { label: "黑体 900", value: 900 },
]

/** 内置文字样式预设：开箱即用，覆盖常见水印/贴图场景 */
export const BUILTIN_TEXT_PRESETS: TextStylePreset[] = [
  {
    id: "builtin-standard",
    name: "标准",
    style: { fontFamily: FONT_FAMILY, fontWeight: 600, italic: false, underline: false, strike: false, color: "#111111" },
  },
  {
    id: "builtin-light",
    name: "轻细",
    style: { fontFamily: FONT_FAMILY, fontWeight: 300, italic: false, underline: false, strike: false, color: "#4b5563" },
  },
  {
    id: "builtin-bold",
    name: "粗标题",
    style: { fontFamily: FONT_FAMILY, fontWeight: 800, italic: false, underline: false, strike: false, color: "#111111" },
  },
  {
    id: "builtin-serif",
    name: "衬线",
    style: {
      fontFamily: FONT_FAMILY_OPTIONS[2].value,
      fontWeight: 400,
      italic: false,
      underline: false,
      strike: false,
      color: "#111111",
    },
  },
  {
    id: "builtin-italic",
    name: "斜体注释",
    style: { fontFamily: FONT_FAMILY, fontWeight: 400, italic: true, underline: false, strike: false, color: "#374151" },
  },
  {
    id: "builtin-red",
    name: "红色强调",
    style: { fontFamily: FONT_FAMILY, fontWeight: 700, italic: false, underline: true, strike: false, color: "#dc2626" },
  },
]

/** localStorage 键：用户自定义文字样式预设 */
export const TEXT_STYLE_PRESETS_KEY = "pdf-text-style-presets"

/** 导出端文字柔光描边半径（英寸）：0 0 0.02in，预览按同一物理尺寸换算成像素 */
export const TEXT_SHADOW_BLUR_INCH = 0.02
/** 导出端文字柔光描边颜色 */
export const TEXT_SHADOW_COLOR = "rgba(255, 255, 255, 0.35)"
/** 浮动文字工具条与文字选择框之间的间距（屏幕像素）：保证胶囊与选择框有明显间隔 */
export const TEXT_TOOLBAR_GAP = 12
/**
 * 所有浮动胶囊统一使用的内部间距：
 * 图标之间的 gap、左右两端内边距、上下内边距全部为 4px，保证视觉节奏一致。
 */
export const CAPSULE_SPACING_CLASS = "gap-1 p-1"
/** PDF 页面宽度（英寸）：与预览画布同为 3:4，仅用于把导出端的英寸样式换算到预览像素 */
export const PDF_PAGE_WIDTH_INCH = 7.5
/** 预览画布每英寸对应的逻辑像素（420 / 7.5 = 56），用于把英寸单位的水印样式换算成预览像素 */
export const PREVIEW_PX_PER_INCH = BASE_CANVAS_WIDTH / PDF_PAGE_WIDTH_INCH
/** 选中框与手柄颜色 */
export const SELECTION_COLOR = "#2563eb"
/** 参考线颜色 */
export const GUIDE_COLOR = "#f43f5e"

/** 缩放倍数范围 */
export const SCALE_MIN = 0.2
export const SCALE_MAX = 5

/** 文字元素的默认样式（尺寸、透明度 100%、比例；不含旋转与位置） */
export const TEXT_STYLE_DEFAULTS = {
  sizePercent: 14,
  opacity: 100,
  scaleX: 1,
  scaleY: 1,
  // 字体样式一并重置，和新建文字元素保持一致
  fontFamily: FONT_FAMILY,
  fontWeight: 600,
  italic: false,
  underline: false,
  strike: false,
  color: TEXT_COLOR,
}
/** 图片元素的默认样式（基准尺寸 100%、透明度 100%、比例 1；不含旋转与位置） */
export const IMAGE_STYLE_DEFAULTS = { sizePercent: 100, opacity: 100, scaleX: 1, scaleY: 1 }

/** 图片下载可选倍率：相对原图像素尺寸 */
export const IMAGE_DOWNLOAD_SCALES = [0.5, 1, 1.5, 2, 3] as const
/** 未压缩时的编码质量（JPG / WebP） */
export const IMAGE_DOWNLOAD_HIGH_QUALITY = 0.92
/** 勾选「压缩文件」时的编码质量（画质较低、体积更小） */
export const IMAGE_DOWNLOAD_LOW_QUALITY = 0.7

/** 手绘与形状的默认描边：颜色与线宽（占页面宽度的百分比） */
export const STROKE_COLOR = "#111827"
export const STROKE_WIDTH_PERCENT = 0.6

/** 绘制工具栏的预设颜色：铅笔与形状共用 */
export const TOOL_COLOR_PRESETS = ["#e5484d", "#3fb950", "#3b82f6"] as const
/** 默认绘制颜色：取第一个预设，保证调色条里有明确的选中项 */
export const DEFAULT_TOOL_COLOR = TOOL_COLOR_PRESETS[0]
/** 自定义颜色的彩虹圆环背景（用于取色入口） */
export const CUSTOM_COLOR_RING =
  "conic-gradient(from 0deg, #f87171, #fbbf24, #34d399, #60a5fa, #a78bfa, #f472b6, #f87171)"
/**
 * 线宽显示换算：调色条里按「基准画布宽度下的像素」展示，
 * 存储仍然使用页面宽度百分比，保证不同页面比例下线宽视觉一致。
 */
export const TOOL_WIDTH_PX_PER_PERCENT = BASE_CANVAS_WIDTH / 100
export const TOOL_WIDTH_PX_MIN = 1
export const TOOL_WIDTH_PX_MAX = 20

/** 行内文字编辑器的字号选项（按基准画布宽度换算成像素展示） */
export const TEXT_SIZE_PX_OPTIONS = [14, 18, 24, 32, 40]
/** 行内文字编辑器默认字号（画布基准宽度下的像素） */
export const DEFAULT_TEXT_SIZE_PX = 24

/** 形状下拉菜单项：与绘制工具一一对应 */
export const SHAPE_TOOL_OPTIONS: Array<{ tool: DrawingTool; label: string }> = [
  { tool: "rect", label: "矩形" },
  { tool: "line", label: "直线" },
  { tool: "arrow", label: "箭头" },
  { tool: "ellipse", label: "椭圆" },
]
