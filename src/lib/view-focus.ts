/**
 * 视图切换定位的公共工具：网格/列表共用。
 * 核心概念「锚点」= 某一时刻视口顶部第一条可见作品（id）+ 它在视口内的相对纵向位置（ratio）。
 * 切换视图时按锚点把新视图定位到同一空间位置，保证来回切换不漂移、有连续感。
 */

/** 视图锚点：workId 为锚点作品 id；ratio 为锚点元素顶边相对滚动容器视口顶的偏移比例（0=贴顶，0.5=半屏处） */
export interface ViewAnchor {
  workId: string
  ratio: number
}

/** 记录当前视口的锚点：按布局顺序找第一条「至少部分可见」的作品卡片/行（带 data-work-id 标记） */
export function captureViewAnchor(container: HTMLElement | null): ViewAnchor | null {
  if (!container) return null
  const containerRect = container.getBoundingClientRect()
  const height = containerRect.height || 1
  for (const node of container.querySelectorAll<HTMLElement>("[data-work-id]")) {
    // 底边越过容器顶部即视为「至少部分可见」
    if (node.getBoundingClientRect().bottom > containerRect.top) {
      // 元素顶边相对容器视口顶的偏移比例；元素可能部分滚出顶部（负值），夹取到 0~1
      const ratio = Math.min(1, Math.max(0, (node.getBoundingClientRect().top - containerRect.top) / height))
      return { workId: node.getAttribute("data-work-id") ?? "", ratio }
    }
  }
  return null
}

/** 把指定元素定位到滚动容器视口内 ratio 对应的位置（纯几何计算，只滚动该容器） */
export function scrollToWorkAtRatio(node: HTMLElement, container: HTMLElement, ratio: number) {
  // 元素当前相对容器视口顶的纵向距离（调用前布局必须已完成）
  const delta = node.getBoundingClientRect().top - container.getBoundingClientRect().top
  // 把元素从 delta 处挪到 ratio×容器高 处：滚动量 = 当前位置 - 目标位置；超界由浏览器自动夹取
  container.scrollTop += delta - ratio * container.clientHeight
}
