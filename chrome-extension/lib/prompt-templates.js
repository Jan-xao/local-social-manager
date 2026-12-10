/**
 * 内置多种创作形式提示词模板与占位符渲染工具。
 * 保持纯 ESM 零 chrome.* 依赖，供侧边栏与 Node 单元测试共用。
 */

export const DEFAULT_PROMPT_TEMPLATES = [
  {
    id: "social-rewrite",
    name: "社媒图文仿写",
    category: "图文创作",
    description: "学习参考图的视觉质感与原帖行文节奏，围绕新主题生成同风格图文文案。",
    builtin: true,
    template: `我已上传参考作品的 {{imageCount}} 份视觉素材作为参考，原作品信息如下：
- 标题：{{title}}
- 日期：{{date}}
- 原文案：
{{originalText}}

本次创作要求：
- 新主题：{{topic}}
- 补充说明：{{extraNotes}}

请你完成以下输出：
1. 用 3 句话提炼该参考作品吸引用户的核心卖点、语气人设与视觉风格特征。
2. 保留同款爆款结构与表达风格，围绕新主题输出 3 组可直接发布的标题（含情绪钩子或数字对比）与正文。
3. 每组方案附带 5~8 个高相关标签，以及对应的首图/配图拍摄或构图建议。`,
  },
  {
    id: "image-prompt",
    name: "AI 生图提示词",
    category: "视觉生图",
    description: "反推参考画面的构图、光线、色调与材质语言，生成中英文生图 Prompt。",
    builtin: true,
    template: `请仔细观察我上传的 {{imageCount}} 份参考视觉作品（原标题：{{title}}）。
参考原文案背景：
{{originalText}}

本次生图目标：
- 新主题/替换主体：{{topic}}
- 画面补充要求：{{extraNotes}}

请按以下结构输出：
1. 画面视觉拆解：构图机位、主体姿态、色彩搭配、光影方向、材质质感与景别氛围。
2. 1 组高度还原原图质感的【通用英文生图 Prompt + 中文对照】（适配 Midjourney / Flux / GPT Image）。
3. 结合新主题衍生 3 个不同场景或景别的【同系列英文生图 Prompt + 中文说明】，方便直接生图做系列内容。`,
  },
  {
    id: "viral-breakdown",
    name: "爆款结构与视觉拆解",
    category: "方法论拆解",
    description: "拆解参考作品的内容钩子、信息排版与视觉焦点，并延伸 5 个同类选题。",
    builtin: true,
    template: `请作为资深新媒体内容主编，深度拆解我上传的参考作品（共 {{imageCount}} 份视觉素材）：
- 标题：{{title}}
- 日期：{{date}}
- 原文案：
{{originalText}}

分析聚焦方向：{{topic}}
补充要求：{{extraNotes}}

请系统输出：
1. 【黄金 3 秒钩子】首图和前两句文案是如何留住读者注意力的？
2. 【视觉与排版逻辑】画面视觉焦点、色系统一性及图文信息互补关系。
3. 【可复用模板公式】把这篇内容抽象成一套可套用的「标题公式 + 开头句式 + 正文结构」。
4. 【延展选题库】顺着同一爆款逻辑，给出 5 个可直接落地的同类高潜力新选题及切入角度。`,
  },
  {
    id: "full-recreation",
    name: "完整二创全案",
    category: "全案策划",
    description: "一次性输出新选题角度、封面视觉方案、逐页大纲、正文与评论区互动钩子。",
    builtin: true,
    template: `我想以这篇参考作品为灵感，做一整套高质量的二次创作方案。
参考作品（{{imageCount}} 份视觉素材）：
- 标题：{{title}}
- 原文案：
{{originalText}}

本次二创方向：
- 新主题：{{topic}}
- 补充要求：{{extraNotes}}

请一次性交付完整执行全案：
1. 【选题切角与差异化】如何在保留参考爆款气质的同时做出新鲜感？
2. 【封面与逐页大纲】给出封面画面描述与主视觉文字，以及后续 4~6 页的逐页图文内容规划。
3. 【成稿文案】可直接发布的标题备选（3 个）+ 完整正文 + 话题标签。
4. 【AI 配图提示词】为封面及关键内页各配 1 条英文生图提示词。
5. 【评论区置顶互动】设计 2 条能激发点赞或评论的引导话术。`,
  },
  {
    id: "video-script",
    name: "短视频 / 口播脚本",
    category: "视频脚本",
    description: "将参考图文/视觉气质转化为 30~60 秒短视频分镜表与逐字口播稿。",
    builtin: true,
    template: `请结合我上传的参考作品（{{imageCount}} 份视觉素材，标题：{{title}}），把它改编/延展为一条 30~60 秒的竖屏短视频脚本。
原作品文案参考：
{{originalText}}

本次拍摄/制作需求：
- 视频新主题：{{topic}}
- 补充要求：{{extraNotes}}

请输出完整制作脚本：
1. 【黄金前 3 秒开场】2 种不同风格的开场钩子（反常识提问 / 痛点直击）。
2. 【分镜脚本文案表】按时间轴列出：画面内容/景别、贴片字幕、BGM/音效建议、口播台词。
3. 【完整口播逐字稿】自然口语化，标注重音与停顿节奏，适合直接对着提词器录制。`,
  },
]

const REQUIRED_TEMPLATE_FIELDS = ["name", "template"]

/** 将内置模板与用户自定义模板合并（同名/同 id 自定义模板不覆盖内置，顺序为：内置在前，自定义在后） */
export function mergeTemplates(customTemplates = []) {
  const safeCustom = Array.isArray(customTemplates)
    ? customTemplates.filter((item) => item && typeof item.id === "string" && typeof item.name === "string")
    : []
  return [...DEFAULT_PROMPT_TEMPLATES, ...safeCustom.map((item) => ({ ...item, builtin: false }))]
}

/** 校验并规范化用户自定义模板草稿 */
export function validateCustomTemplate(draft) {
  if (!draft || typeof draft !== "object") {
    return { ok: false, error: "模板数据格式无效" }
  }
  for (const field of REQUIRED_TEMPLATE_FIELDS) {
    if (typeof draft[field] !== "string" || !draft[field].trim()) {
      return { ok: false, error: field === "name" ? "请填写模板名称" : "请填写提示词模板正文" }
    }
  }
  const name = draft.name.trim()
  if (Array.from(name).length > 30) {
    return { ok: false, error: "模板名称不能超过 30 个字" }
  }
  return {
    ok: true,
    value: {
      id: typeof draft.id === "string" && draft.id.trim() ? draft.id.trim() : `custom-${Date.now()}`,
      name,
      category: typeof draft.category === "string" && draft.category.trim() ? draft.category.trim() : "自定义",
      description: typeof draft.description === "string" ? draft.description.trim() : "",
      builtin: false,
      template: draft.template.trim(),
    },
  }
}

/** 用参考作品信息与用户创作输入渲染最终提示词 */
export function renderPromptTemplate(templateText, context = {}) {
  const safeTemplate = typeof templateText === "string" ? templateText : ""
  const title = typeof context.title === "string" && context.title.trim() ? context.title.trim() : "未命名作品"
  const date = typeof context.date === "string" && context.date.trim() ? context.date.trim() : "未知日期"
  const originalText =
    typeof context.originalText === "string" && context.originalText.trim()
      ? context.originalText.trim()
      : "（该参考作品暂无附带文案，请重点参考上传的视觉素材）"
  const topic =
    typeof context.topic === "string" && context.topic.trim()
      ? context.topic.trim()
      : "（未指定新主题，请结合参考作品风格给出延展创意与同款方案）"
  const extraNotes =
    typeof context.extraNotes === "string" && context.extraNotes.trim() ? context.extraNotes.trim() : "无"
  const imageCount =
    typeof context.imageCount === "number" && Number.isFinite(context.imageCount) && context.imageCount >= 0
      ? String(Math.round(context.imageCount))
      : "0"

  const replacements = {
    "{{title}}": title,
    "{{date}}": date,
    "{{originalText}}": originalText,
    "{{topic}}": topic,
    "{{extraNotes}}": extraNotes,
    "{{imageCount}}": imageCount,
  }

  let output = safeTemplate
  for (const [token, value] of Object.entries(replacements)) {
    output = output.split(token).join(value)
  }
  return output.trim()
}
