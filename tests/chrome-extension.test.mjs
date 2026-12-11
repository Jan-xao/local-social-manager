/**
 * Chrome 插件核心模块单元测试（提示词模板引擎 + ChatGPT DOM 注入工具）。
 * 使用 jsdom 模拟浏览器 DOM，直接测试 chrome-extension/lib/*.js 真实代码。
 */

import test from "node:test"
import assert from "node:assert/strict"
import { JSDOM } from "jsdom"

import {
  DEFAULT_PROMPT_TEMPLATES,
  mergeTemplates,
  renderPromptTemplate,
  validateCustomTemplate,
} from "../chrome-extension/lib/prompt-templates.js"
import {
  attachFilesToChatGpt,
  findFileInput,
  findPromptEditor,
  findSendButton,
  insertPromptText,
  isSendButtonReady,
  waitAndClickSend,
} from "../chrome-extension/lib/chatgpt-dom.js"

test("内置多种创作形式模板渲染与自定义模板校验", () => {
  assert.ok(DEFAULT_PROMPT_TEMPLATES.length >= 5)
  const categories = new Set(DEFAULT_PROMPT_TEMPLATES.map((item) => item.category))
  assert.ok(categories.has("图文创作"))
  assert.ok(categories.has("视觉生图"))
  assert.ok(categories.has("方法论拆解"))
  assert.ok(categories.has("全案策划"))
  assert.ok(categories.has("视频脚本"))

  const rendered = renderPromptTemplate(DEFAULT_PROMPT_TEMPLATES[0].template, {
    title: "极简桌面改造",
    date: "2026-10-05",
    originalText: "分享我的桌面灯光布置心得",
    topic: "程序员居家书房",
    extraNotes: "强调实用清单",
    imageCount: 3,
  })
  assert.match(rendered, /3 份视觉素材/)
  assert.match(rendered, /极简桌面改造/)
  assert.match(rendered, /程序员居家书房/)
  assert.match(rendered, /强调实用清单/)

  // 空原文案与空新主题应有友好兜底文本
  const fallback = renderPromptTemplate("正文：{{originalText}}\n主题：{{topic}}", {})
  assert.match(fallback, /暂无附带文案/)
  assert.match(fallback, /未指定新主题/)

  // 自定义模板校验与合并
  const invalid = validateCustomTemplate({ name: " ", template: "abc" })
  assert.equal(invalid.ok, false)

  const valid = validateCustomTemplate({
    name: "播客逐字稿二创",
    category: "音频脚本",
    template: "基于 {{title}} 改写播客大纲",
  })
  assert.equal(valid.ok, true)
  const merged = mergeTemplates([valid.value])
  assert.equal(merged.length, DEFAULT_PROMPT_TEMPLATES.length + 1)
  assert.equal(merged.at(-1).builtin, false)
})

test("ChatGPT DOM 注入：file input 优先上传、ProseMirror 写入与等待发送", async () => {
  const dom = new JSDOM(
    `<!doctype html><html><body>
      <form>
        <input type="file" multiple style="display:none" />
        <div id="prompt-textarea" class="ProseMirror" contenteditable="true" role="textbox"></div>
        <button type="button" data-testid="send-button" disabled>Send</button>
      </form>
    </body></html>`,
    { url: "https://chatgpt.com/" },
  )
  const { window } = dom
  const { document } = window

  // jsdom 未完整实现 DataTransfer，测试中用轻量 polyfill 模拟浏览器 DataTransfer
  class MockDataTransfer {
    constructor() {
      const list = []
      this.items = { add: (file) => list.push(file) }
      this.files = list
    }
  }
  window.DataTransfer = MockDataTransfer

  const editor = findPromptEditor(document)
  assert.ok(editor)
  const fileInput = findFileInput(document, editor)
  assert.ok(fileInput)

  // 允许在 mock input 上接收模拟 FileList 数组，验证 change/input 事件触发
  let capturedFiles = null
  let changeFired = false
  Object.defineProperty(fileInput, "files", {
    configurable: true,
    get: () => capturedFiles,
    set: (val) => {
      capturedFiles = val
    },
  })
  fileInput.addEventListener("change", () => {
    changeFired = true
  })

  const fakeFile = new window.File(["hello"], "ref.png", { type: "image/png" })
  const attachRes = attachFilesToChatGpt(document, window, [fakeFile])
  assert.equal(attachRes.ok, true)
  assert.equal(attachRes.strategy, "file-input")
  assert.equal(attachRes.fileCount, 1)
  assert.equal(changeFired, true)
  assert.equal(capturedFiles.length, 1)

  // 写入提示词到 contenteditable（jsdom 无 execCommand，应自动走 <p> 段落与 InputEvent 兜底）
  let inputFired = false
  editor.addEventListener("input", () => {
    inputFired = true
  })
  const textRes = insertPromptText(document, window, "第一行提示词\n第二行提示词")
  assert.equal(textRes.ok, true)
  assert.equal(inputFired, true)
  assert.equal(editor.querySelectorAll("p").length, 2)
  assert.match(editor.textContent, /第一行提示词/)

  // 发送按钮就绪检测与自动发送
  const sendBtn = findSendButton(document, editor)
  assert.equal(isSendButtonReady(sendBtn, document, editor), false)

  let clicked = false
  sendBtn.addEventListener("click", () => {
    clicked = true
  })
  setTimeout(() => {
    sendBtn.disabled = false
  }, 30)

  const sendRes = await waitAndClickSend(document, editor, {
    timeoutMs: 1000,
    intervalMs: 15,
    settleDelayMs: 10,
  })
  assert.equal(sendRes.sent, true)
  assert.equal(clicked, true)
})

test("ChatGPT DOM 注入：缺失 file input 时回退 paste，且支持 textarea 编辑器", () => {
  const dom = new JSDOM(
    `<!doctype html><html><body>
      <form>
        <textarea id="prompt-textarea"></textarea>
        <button type="submit" aria-label="发送">发送</button>
      </form>
    </body></html>`,
    { url: "https://chatgpt.com/" },
  )
  const { window } = dom
  const { document } = window

  class MockDataTransfer {
    constructor() {
      const list = []
      this.items = { add: (file) => list.push(file) }
      this.files = list
    }
  }
  class MockClipboardEvent extends window.Event {
    constructor(type, init = {}) {
      super(type, init)
      this.clipboardData = init.clipboardData
    }
  }
  window.DataTransfer = MockDataTransfer
  window.ClipboardEvent = MockClipboardEvent

  const editor = findPromptEditor(document)
  assert.equal(editor.tagName, "TEXTAREA")

  let pastedFilesCount = 0
  editor.addEventListener("paste", (event) => {
    pastedFilesCount = event.clipboardData?.files?.length ?? 0
  })

  const fakeFile = new window.File(["img"], "ref2.jpg", { type: "image/jpeg" })
  const attachRes = attachFilesToChatGpt(document, window, [fakeFile])
  assert.equal(attachRes.ok, true)
  assert.equal(attachRes.strategy, "paste")
  assert.equal(pastedFilesCount, 1)

  const textRes = insertPromptText(document, window, "请帮我仿写")
  assert.equal(textRes.ok, true)
  assert.equal(textRes.method, "textarea")
  assert.equal(editor.value, "请帮我仿写")
})
