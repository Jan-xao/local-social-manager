/**
 * Chrome MV3 后台 Service Worker：
 * - 开启点击扩展图标直接打开侧边栏；
 * - 定位/唤醒已打开的 ChatGPT 标签页，并在需要时自动补注 content script。
 */

const CHATGPT_URL_PATTERNS = ["https://chatgpt.com/*", "https://chat.openai.com/*"]

function isChatGptUrl(rawUrl) {
  if (typeof rawUrl !== "string") return false
  try {
    const parsed = new URL(rawUrl)
    return parsed.protocol === "https:" && (parsed.hostname === "chatgpt.com" || parsed.hostname === "chat.openai.com")
  } catch {
    return false
  }
}

async function enableSidePanelOnActionClick() {
  if (chrome.sidePanel?.setPanelBehavior) {
    try {
      await chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: true })
    } catch {
      // 忽略低版本浏览器不支持时的异常
    }
  }
}

chrome.runtime.onInstalled.addListener(() => {
  void enableSidePanelOnActionClick()
})

chrome.runtime.onStartup.addListener(() => {
  void enableSidePanelOnActionClick()
})

void enableSidePanelOnActionClick()

async function pingOrInjectTab(tabId) {
  try {
    const res = await chrome.tabs.sendMessage(tabId, { type: "LSM_PING" })
    if (res?.ok) return res
  } catch {
    // 扩展安装前已打开的标签页尚未注入脚本，继续执行动态补注
  }

  await chrome.scripting.executeScript({
    target: { tabId },
    files: ["content/chatgpt-injector.js"],
  })
  return chrome.tabs.sendMessage(tabId, { type: "LSM_PING" })
}

async function ensureChatGptTab() {
  const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true })
  let targetTab = activeTab && isChatGptUrl(activeTab.url) ? activeTab : null

  if (!targetTab) {
    const existingTabs = await chrome.tabs.query({ url: CHATGPT_URL_PATTERNS })
    targetTab = existingTabs[0] ?? null
    if (targetTab && typeof targetTab.id === "number") {
      await chrome.tabs.update(targetTab.id, { active: true })
      if (typeof targetTab.windowId === "number") {
        await chrome.windows.update(targetTab.windowId, { focused: true }).catch(() => undefined)
      }
    }
  }

  if (!targetTab || typeof targetTab.id !== "number") {
    return {
      ok: false,
      needOpen: true,
      error: "当前未打开 ChatGPT 标签页，请先打开 https://chatgpt.com/",
    }
  }

  try {
    const ping = await pingOrInjectTab(targetTab.id)
    if (!ping?.ok) {
      return { ok: false, error: "无法连接 ChatGPT 页面脚本，请刷新页面后重试" }
    }
    return {
      ok: true,
      tabId: targetTab.id,
      hasEditor: Boolean(ping.hasEditor),
    }
  } catch (error) {
    return {
      ok: false,
      error: error instanceof Error ? error.message : "注入 ChatGPT 页面脚本失败，请刷新页面后重试",
    }
  }
}

chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
  if (!message || typeof message.type !== "string") return false

  if (message.type === "LSM_ENSURE_CHATGPT_TAB") {
    ensureChatGptTab()
      .then((res) => sendResponse(res))
      .catch((error) => {
        sendResponse({ ok: false, error: error instanceof Error ? error.message : String(error) })
      })
    return true
  }

  if (message.type === "LSM_OPEN_CHATGPT_TAB") {
    chrome.tabs
      .create({ url: "https://chatgpt.com/", active: true })
      .then((tab) => sendResponse({ ok: true, tabId: tab.id }))
      .catch((error) => {
        sendResponse({ ok: false, error: error instanceof Error ? error.message : String(error) })
      })
    return true
  }

  return false
})
