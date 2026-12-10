/**
 * ChatGPT 网页版 DOM 注入核心逻辑（零 chrome.* 依赖，便于 Node 单元测试）。
 *
 * 覆盖：
 * 1) 查找 Prompt 编辑器、文件上传 input 与发送按钮；
 * 2) 优先通过 <input type="file"> + DataTransfer 上传多文件，不可用时回退至 paste / drop；
 * 3) 兼容 ProseMirror contenteditable 与原生 textarea 的文本写入；
 * 4) 可选等待上传完成后点击发送按钮。
 */

function isElementVisible(element) {
  if (!element) return false
  if (typeof element.getBoundingClientRect === "function") {
    const rect = element.getBoundingClientRect()
    if (rect.width === 0 && rect.height === 0 && element.offsetParent === null) {
      return false
    }
  }
  return true
}

export function findPromptEditor(doc) {
  if (!doc || typeof doc.querySelector !== "function") return null
  const selectors = [
    '#prompt-textarea[contenteditable="true"]',
    'div.ProseMirror[contenteditable="true"]',
    'form [contenteditable="true"][role="textbox"]',
    'textarea#prompt-textarea',
    '[contenteditable="true"]#prompt-textarea',
  ]
  for (const selector of selectors) {
    const candidates = typeof doc.querySelectorAll === "function" ? Array.from(doc.querySelectorAll(selector)) : []
    const visible = candidates.find((el) => isElementVisible(el))
    if (visible) return visible
    if (candidates[0]) return candidates[0]
  }
  return null
}

export function findComposerForm(editor) {
  if (!editor || typeof editor.closest !== "function") return null
  return editor.closest("form")
}

export function findFileInput(doc, editor) {
  const form = findComposerForm(editor)
  const scopes = form ? [form, doc] : [doc]
  for (const scope of scopes) {
    if (!scope || typeof scope.querySelectorAll !== "function") continue
    const inputs = Array.from(scope.querySelectorAll('input[type="file"]')).filter((input) => !input.disabled)
    if (inputs.length === 0) continue
    const multi = inputs.find((input) => input.multiple)
    if (multi) return multi
    return inputs[0]
  }
  return null
}

export function findSendButton(doc, editor) {
  const form = findComposerForm(editor)
  const scopes = form ? [form, doc] : [doc]
  const selectors = [
    'button[data-testid="send-button"]',
    'button[aria-label*="Send"]',
    'button[aria-label*="send"]',
    'button[aria-label*="发送"]',
    'button[type="submit"]',
  ]
  for (const scope of scopes) {
    if (!scope || typeof scope.querySelector !== "function") continue
    for (const selector of selectors) {
      const btn = scope.querySelector(selector)
      if (btn) return btn
    }
  }
  return null
}

export function isUploadingIndicatorVisible(doc, editor) {
  const form = findComposerForm(editor)
  const scope = form || doc
  if (!scope || typeof scope.querySelector !== "function") return false
  const uploadingSelectors = [
    '[data-testid*="uploading"]',
    '[aria-label*="Uploading"]',
    '[aria-label*="上传中"]',
    '[role="progressbar"]',
  ]
  return uploadingSelectors.some((selector) => Boolean(scope.querySelector(selector)))
}

export function isSendButtonReady(btn, doc = null, editor = null) {
  if (!btn) return false
  if (btn.disabled) return false
  if (typeof btn.getAttribute === "function") {
    if (btn.getAttribute("aria-disabled") === "true") return false
    const testId = btn.getAttribute("data-testid") || ""
    if (testId.includes("stop")) return false
  }
  if (doc && isUploadingIndicatorVisible(doc, editor)) {
    return false
  }
  return true
}

function buildDataTransfer(win, files) {
  const DataTransferCtor = win?.DataTransfer || globalThis.DataTransfer
  if (typeof DataTransferCtor !== "function") {
    return null
  }
  const transfer = new DataTransferCtor()
  for (const file of files) {
    transfer.items.add(file)
  }
  return transfer
}

export function attachFilesToChatGpt(doc, win, files) {
  const validFiles = Array.isArray(files) ? files.filter(Boolean) : []
  if (validFiles.length === 0) {
    return { ok: true, strategy: "none", fileCount: 0 }
  }

  const editor = findPromptEditor(doc)
  const transfer = buildDataTransfer(win, validFiles)
  if (!transfer) {
    return { ok: false, strategy: "none", fileCount: 0, error: "当前浏览器环境不支持 DataTransfer 文件注入" }
  }

  const EventCtor = win?.Event || globalThis.Event

  // 策略 1：优先写入隐藏的 <input type="file">
  const fileInput = findFileInput(doc, editor)
  if (fileInput) {
    try {
      fileInput.files = transfer.files
      fileInput.dispatchEvent(new EventCtor("input", { bubbles: true }))
      fileInput.dispatchEvent(new EventCtor("change", { bubbles: true }))
      return { ok: true, strategy: "file-input", fileCount: validFiles.length }
    } catch {
      // 某些受限环境无法直接改写 files 属性时继续尝试 paste / drop 兜底
    }
  }

  const target = editor || findComposerForm(editor) || doc?.body
  if (!target) {
    return { ok: false, strategy: "none", fileCount: 0, error: "未找到 ChatGPT 输入区或上传控件" }
  }

  if (typeof target.focus === "function") {
    target.focus()
  }

  // 策略 2：派发带 clipboardData 的 paste 事件
  const ClipboardEventCtor = win?.ClipboardEvent || globalThis.ClipboardEvent
  if (typeof ClipboardEventCtor === "function") {
    try {
      const pasteEvent = new ClipboardEventCtor("paste", {
        bubbles: true,
        cancelable: true,
        clipboardData: transfer,
      })
      if (!pasteEvent.clipboardData) {
        Object.defineProperty(pasteEvent, "clipboardData", { value: transfer })
      }
      target.dispatchEvent(pasteEvent)
      return { ok: true, strategy: "paste", fileCount: validFiles.length }
    } catch {
      // 回退到 drop 事件
    }
  }

  // 策略 3：派发 drop 事件
  const DragEventCtor = win?.DragEvent || globalThis.DragEvent
  if (typeof DragEventCtor === "function") {
    try {
      const dropEvent = new DragEventCtor("drop", {
        bubbles: true,
        cancelable: true,
        dataTransfer: transfer,
      })
      if (!dropEvent.dataTransfer) {
        Object.defineProperty(dropEvent, "dataTransfer", { value: transfer })
      }
      target.dispatchEvent(dropEvent)
      return { ok: true, strategy: "drop", fileCount: validFiles.length }
    } catch {
      // 所有策略均失败
    }
  }

  return { ok: false, strategy: "none", fileCount: 0, error: "未能触发 ChatGPT 文件上传，请手动拖拽图片到输入框" }
}

function readEditorText(editor) {
  if (!editor) return ""
  if (editor.tagName === "TEXTAREA" || editor.tagName === "INPUT") {
    return String(editor.value ?? "")
  }
  return String(editor.textContent ?? "")
}

export function insertPromptText(doc, win, text) {
  const normalized = typeof text === "string" ? text.trim() : ""
  if (!normalized) {
    return { ok: true, skipped: true }
  }

  const editor = findPromptEditor(doc)
  if (!editor) {
    return { ok: false, error: "未找到 ChatGPT 提示词输入框，请确认当前处于对话页面" }
  }

  if (typeof editor.focus === "function") {
    editor.focus()
  }

  const EventCtor = win?.Event || globalThis.Event
  const InputEventCtor = win?.InputEvent || globalThis.InputEvent || EventCtor

  if (editor.tagName === "TEXTAREA" || editor.tagName === "INPUT") {
    const proto =
      editor.tagName === "TEXTAREA"
        ? win?.HTMLTextAreaElement?.prototype
        : win?.HTMLInputElement?.prototype
    const nativeSetter = proto ? Object.getOwnPropertyDescriptor(proto, "value")?.set : null
    if (nativeSetter) {
      nativeSetter.call(editor, normalized)
    } else {
      editor.value = normalized
    }
    editor.dispatchEvent(new InputEventCtor("input", { bubbles: true, inputType: "insertText", data: normalized }))
    editor.dispatchEvent(new EventCtor("change", { bubbles: true }))
    return { ok: true, method: "textarea" }
  }

  // contenteditable（ProseMirror）路径：先选中现有内容，再尝试 execCommand("insertText")
  try {
    const selection = win?.getSelection?.()
    if (selection && typeof doc.createRange === "function") {
      const range = doc.createRange()
      range.selectNodeContents(editor)
      selection.removeAllRanges()
      selection.addRange(range)
    }
  } catch {
    // 非浏览器真实 Selection 时忽略选区步骤，走后续直接写入兜底
  }

  if (typeof doc.execCommand === "function") {
    try {
      const executed = doc.execCommand("insertText", false, normalized)
      if (executed && readEditorText(editor).trim().length > 0) {
        editor.dispatchEvent(new InputEventCtor("input", { bubbles: true, inputType: "insertText", data: normalized }))
        return { ok: true, method: "execCommand" }
      }
    } catch {
      // execCommand 不可用时继续 DOM 节点兜底
    }
  }

  // 回退方案：按行构造 <p> 节点（符合 ProseMirror 段落模型）并派发 InputEvent
  if (typeof editor.replaceChildren === "function" && typeof doc.createElement === "function") {
    const paragraphs = normalized.split(/\r?\n/).map((line) => {
      const p = doc.createElement("p")
      if (line.length > 0) {
        p.textContent = line
      } else {
        p.appendChild(doc.createElement("br"))
      }
      return p
    })
    editor.replaceChildren(...paragraphs)
  } else {
    editor.textContent = normalized
  }

  editor.dispatchEvent(new InputEventCtor("input", { bubbles: true, inputType: "insertText", data: normalized }))
  return { ok: readEditorText(editor).trim().length > 0, method: "dom-fallback" }
}

export async function waitAndClickSend(doc, editor = null, options = {}) {
  const timeoutMs = options.timeoutMs ?? 20_000
  const intervalMs = options.intervalMs ?? 250
  const settleDelayMs = options.settleDelayMs ?? 300
  const deadline = Date.now() + timeoutMs

  while (Date.now() <= deadline) {
    const currentEditor = editor || findPromptEditor(doc)
    const sendBtn = findSendButton(doc, currentEditor)
    if (isSendButtonReady(sendBtn, doc, currentEditor)) {
      if (settleDelayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, settleDelayMs))
      }
      const latestBtn = findSendButton(doc, currentEditor)
      if (isSendButtonReady(latestBtn, doc, currentEditor)) {
        latestBtn.click()
        return { sent: true }
      }
    }
    await new Promise((resolve) => setTimeout(resolve, intervalMs))
  }

  return { sent: false, reason: "timeout" }
}
