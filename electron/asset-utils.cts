/**
 * 资产库批量操作相关的纯函数。
 *
 * 这里只做数据规范化与文件命名，不依赖 Electron / 文件系统，
 * 因此可以被单元测试直接引入（dist-electron/asset-utils.cjs）。
 */

/** 分类名称最大长度 */
export const MAX_CATEGORY_LENGTH = 20
/** 单个标签最大长度 */
export const MAX_TAG_LENGTH = 20
/** 单个资产最多保留的标签数量 */
export const MAX_TAGS_PER_ASSET = 10
/** 导出文件名主体最大长度（不含扩展名） */
export const MAX_EXPORT_BASE_LENGTH = 80

/** 规范化分类名称：去空白、截断、留空表示未分类 */
export function normalizeCategory(value: unknown) {
  return String(value ?? "").trim().slice(0, MAX_CATEGORY_LENGTH).trimEnd()
}

/** 规范化单个标签：去掉首尾空白与开头的 #，截断到上限 */
export function normalizeTag(value: unknown) {
  return String(value ?? "")
    .trim()
    .replace(/^[#\s]+/, "")
    .slice(0, MAX_TAG_LENGTH)
    .trimEnd()
}

/** 规范化标签列表：去空、去重（保持首次出现顺序）、限制数量 */
export function normalizeTagList(values: unknown) {
  if (!Array.isArray(values)) return []
  const result: string[] = []
  for (const value of values) {
    const tag = normalizeTag(value)
    if (!tag) continue
    if (result.includes(tag)) continue
    result.push(tag)
    if (result.length >= MAX_TAGS_PER_ASSET) break
  }
  return result
}

/** 标签修改补丁：三选一（替换优先于增删） */
export interface AssetTagPatch {
  /** 追加标签 */
  addTags?: unknown
  /** 移除标签 */
  removeTags?: unknown
  /** 直接替换为给定标签（优先级最高） */
  setTags?: unknown
}

/**
 * 计算一个资产应用补丁后的标签列表：
 * - 有 setTags：直接替换；
 * - 否则先移除 removeTags，再追加 addTags（去重、限数量）。
 */
export function applyTagPatch(currentTags: unknown, patch: AssetTagPatch) {
  if (patch.setTags !== undefined) return normalizeTagList(patch.setTags)
  const removed = new Set(normalizeTagList(patch.removeTags))
  const next = normalizeTagList(currentTags).filter((tag) => !removed.has(tag))
  return normalizeTagList([...next, ...normalizeTagList(patch.addTags)])
}

/**
 * 清洗导出文件名主体：
 * - 替换 Windows / macOS 不允许的字符为下划线；
 * - 去掉首部的点（避免变成隐藏文件）与结尾的点和空格；
 * - 空名称回落到「素材」，并截断到上限。
 */
export function sanitizeExportBaseName(name: unknown, fallback = "素材") {
  const cleaned = String(name ?? "")
    // eslint-disable-next-line no-control-regex
    .replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_")
    .replace(/^[.\s]+/, "")
    .slice(0, MAX_EXPORT_BASE_LENGTH)
    .replace(/[.\s]+$/, "")
  return cleaned || fallback
}

/**
 * 生成导出时不会重名的文件名。
 * usedNames 以「小写文件名」为键（macOS 默认大小写不敏感），
 * 重名时依次尝试「名称 (2)」「名称 (3)」…
 */
export function resolveUniqueFileName(usedNames: Set<string>, baseName: string, extension: string) {
  const ext = extension ? (extension.startsWith(".") ? extension : `.${extension}`) : ""
  let candidate = `${baseName}${ext}`
  let index = 2
  while (usedNames.has(candidate.toLowerCase())) {
    candidate = `${baseName} (${index})${ext}`
    index += 1
  }
  usedNames.add(candidate.toLowerCase())
  return candidate
}
