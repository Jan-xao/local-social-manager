/**
 * ChatGPT 页面 Content Script：
 * - 通过 chrome.runtime.getURL 动态导入 lib/chatgpt-dom.js，与单元测试共享同一份 DOM 逻辑；
 * - 使用分步消息暂存文件（LSM_STAGE_RESET -> LSM_STAGE_FILE -> LSM_APPLY_REFERENCE），避免单次消息过大。
 */

(() => {
  if (window.__LSM_CHATGPT_INJECTOR_INSTALLED__) {
    return
  }
  window.__LSM_CHATGPT_INJECTOR_INSTALLED__ = true

  let domModulePromise = null
  const stagedJobs = new Map()

  function getDomModule() {
    if (!domModulePromise) {
      const moduleUrl = chrome.runtime.getURL("lib/chatgpt-dom.js")
      domModulePromise = import(moduleUrl)
    }
    return domModulePromise
  }

  function base64ToFile(name, mimeType, base64) {
    const binary = atob(base64)
    const bytes = new Uint8Array(binary.length)
    for (let index = 0; index < binary.length; index += 1) {
      bytes[index] = binary.charCodeAt(index)
    }
    return new File([bytes], name, { type: mimeType || "application/octet-stream", lastModified: Date.now() })
  }

  async function handleMessage(message) {
    if (!message || typeof message.type !== "string") {
      return { ok: false, error: "无效消息" }
    }

    const dom = await getDomModule()

    if (message.type === "LSM_PING") {
      const editor = dom.findPromptEditor(document)
      return {
        ok: true,
        isChatGpt: true,
        hasEditor: Boolean(editor),
      }
    }

    if (message.type === "LSM_STAGE_RESET") {
      const jobId = String(message.jobId || "default")
      stagedJobs.set(jobId, [])
      return { ok: true }
    }

    if (message.type === "LSM_STAGE_FILE") {
      const jobId = String(message.jobId || "default")
      const bucket = stagedJobs.get(jobId) ?? []
      const file = base64ToFile(
        String(message.name || "reference.png"),
        String(message.mimeType || "application/octet-stream"),
        String(message.base64 || ""),
      )
      bucket.push(file)
      stagedJobs.set(jobId, bucket)
      return { ok: true, count: bucket.length }
    }

    if (message.type === "LSM_APPLY_REFERENCE") {
      const jobId = String(message.jobId || "default")
      const files = stagedJobs.get(jobId) ?? []
      stagedJobs.delete(jobId)

      const editor = dom.findPromptEditor(document)
      if (!editor) {
        return {
          ok: false,
          error: "未检测到 ChatGPT 输入框，请先登录或切换到对话页面",
        }
      }

      let attachResult = { ok: true, strategy: "none", fileCount: 0 }
      if (files.length > 0) {
        attachResult = dom.attachFilesToChatGpt(document, window, files)
        if (!attachResult.ok) {
          return {
            ok: false,
            error: attachResult.error || "参考文件上传触发失败",
            attachResult,
          }
        }
      }

      const promptResult = dom.insertPromptText(document, window, message.promptText || "")
      if (!promptResult.ok) {
        return {
          ok: false,
          error: promptResult.error || "写入提示词失败",
          attachResult,
          promptResult,
        }
      }

      let sendResult = { sent: false, skipped: true }
      if (message.autoSend === true) {
        sendResult = await dom.waitAndClickSend(document, editor, {
          timeoutMs: 25_000,
          intervalMs: 300,
          settleDelayMs: 350,
        })
      }

      return {
        ok: true,
        attachResult,
        promptResult,
        sendResult,
      }
    }

    return { ok: false, error: `未知指令: ${message.type}` }
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || typeof message.type !== "string" || !message.type.startsWith("LSM_")) {
      return false
    }
    handleMessage(message)
      .then((result) => sendResponse(result))
      .catch((error) => {
        sendResponse({
          ok: false,
          error: error instanceof Error ? error.message : String(error),
        })
      })
    return true
  })
})()
