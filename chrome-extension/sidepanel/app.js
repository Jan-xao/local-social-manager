import {
  blobToBase64,
  checkHealth,
  discoverBridgeUrl,
  fetchLibraries,
  fetchMediaBlob,
  fetchWorks,
  normalizeBridgeUrl,
} from "../lib/bridge-client.js"
import {
  mergeTemplates,
  renderPromptTemplate,
  validateCustomTemplate,
} from "../lib/prompt-templates.js"

const STORAGE_KEYS = {
  bridgeUrl: "lsmBridgeUrl",
  bridgeToken: "lsmBridgeToken",
  selectedTemplateId: "lsmSelectedTemplateId",
  customTemplates: "lsmCustomTemplates",
  autoSend: "lsmAutoSend",
  theme: "lsmTheme",
}

const THEME_CYCLE = ["light", "dark", "system"]
const THEME_LABELS = {
  light: "浅色主题（点击切换）",
  dark: "深色主题（点击切换）",
  system: "跟随系统主题（点击切换）",
}

const MAX_UPLOAD_FILES = 10
const SVG_NS = "http://www.w3.org/2000/svg"

const state = {
  bridgeUrl: "http://127.0.0.1:17321",
  bridgeToken: "",
  connected: false,
  activeLibraryId: "",
  activeLibraryName: "",
  works: [],
  query: "",
  typeFilter: "all",
  selectedWork: null,
  selectedFileIds: new Set(),
  customTemplates: [],
  selectedTemplateId: "social-rewrite",
  editingTemplateId: null,
  promptManuallyEdited: false,
  autoSend: false,
  theme: "system",
  busy: false,
  syncing: false,
  objectUrls: [],
}

const el = {
  statusDot: document.getElementById("status-dot"),
  statusText: document.getElementById("status-text"),
  refreshBtn: document.getElementById("refresh-btn"),
  refreshIcon: document.getElementById("refresh-icon"),
  toggleSettingsBtn: document.getElementById("toggle-settings-btn"),
  themeToggleBtn: document.getElementById("theme-toggle-btn"),
  themeIconSun: document.getElementById("theme-icon-sun"),
  themeIconMoon: document.getElementById("theme-icon-moon"),
  themeIconMonitor: document.getElementById("theme-icon-monitor"),
  headerSearchRow: document.getElementById("header-search-row"),
  settingsPanel: document.getElementById("settings-panel"),
  closeSettingsBtn: document.getElementById("close-settings-btn"),
  bridgeUrlInput: document.getElementById("bridge-url-input"),
  bridgeTokenInput: document.getElementById("bridge-token-input"),
  discoverBtn: document.getElementById("discover-btn"),
  saveConnectBtn: document.getElementById("save-connect-btn"),
  settingsFeedback: document.getElementById("settings-feedback"),
  disconnectedView: document.getElementById("disconnected-view"),
  openSettingsCta: document.getElementById("open-settings-cta"),
  browseView: document.getElementById("browse-view"),
  searchInput: document.getElementById("search-input"),
  clearSearchBtn: document.getElementById("clear-search-btn"),
  worksMeta: document.getElementById("works-meta"),
  worksGrid: document.getElementById("works-grid"),
  worksEmpty: document.getElementById("works-empty"),
  detailView: document.getElementById("detail-view"),
  backListBtn: document.getElementById("back-list-btn"),
  detailTitle: document.getElementById("detail-title"),
  detailDate: document.getElementById("detail-date"),
  mediaPicker: document.getElementById("media-picker"),
  mediaPickerHint: document.getElementById("media-picker-hint"),
  selectAllImagesBtn: document.getElementById("select-all-images-btn"),
  clearFilesBtn: document.getElementById("clear-files-btn"),
  templateSelect: document.getElementById("template-select"),
  templateDesc: document.getElementById("template-desc"),
  newTemplateBtn: document.getElementById("new-template-btn"),
  editTemplateBtn: document.getElementById("edit-template-btn"),
  deleteTemplateBtn: document.getElementById("delete-template-btn"),
  templateEditor: document.getElementById("template-editor"),
  templateEditorTitle: document.getElementById("template-editor-title"),
  tplNameInput: document.getElementById("tpl-name-input"),
  tplCategoryInput: document.getElementById("tpl-category-input"),
  tplBodyInput: document.getElementById("tpl-body-input"),
  cancelTplBtn: document.getElementById("cancel-tpl-btn"),
  saveTplBtn: document.getElementById("save-tpl-btn"),
  tplEditorError: document.getElementById("tpl-editor-error"),
  topicInput: document.getElementById("topic-input"),
  extraInput: document.getElementById("extra-input"),
  resetPromptBtn: document.getElementById("reset-prompt-btn"),
  promptPreview: document.getElementById("prompt-preview"),
  actionBar: document.getElementById("action-bar"),
  autoSendCheckbox: document.getElementById("auto-send-checkbox"),
  sendPromptOnlyBtn: document.getElementById("send-prompt-only-btn"),
  applyBtn: document.getElementById("apply-btn"),
  actionStatus: document.getElementById("action-status"),
  openChatgptWrap: document.getElementById("open-chatgpt-wrap"),
  openChatgptBtn: document.getElementById("open-chatgpt-btn"),
}

const colorSchemeQuery = window.matchMedia("(prefers-color-scheme: dark)")

function createLucideSvg(paths, className = "icon-xs", strokeWidth = "2") {
  const svg = document.createElementNS(SVG_NS, "svg")
  svg.setAttribute("class", className)
  svg.setAttribute("viewBox", "0 0 24 24")
  svg.setAttribute("fill", "none")
  svg.setAttribute("stroke", "currentColor")
  svg.setAttribute("stroke-width", strokeWidth)
  svg.setAttribute("stroke-linecap", "round")
  svg.setAttribute("stroke-linejoin", "round")
  svg.setAttribute("aria-hidden", "true")
  for (const d of paths) {
    const path = document.createElementNS(SVG_NS, "path")
    path.setAttribute("d", d)
    svg.appendChild(path)
  }
  return svg
}

function applyTheme(mode) {
  const validMode = THEME_CYCLE.includes(mode) ? mode : "system"
  state.theme = validMode
  const shouldDark = validMode === "dark" || (validMode === "system" && colorSchemeQuery.matches)
  document.documentElement.classList.toggle("dark", shouldDark)

  el.themeIconSun.classList.toggle("hidden", validMode !== "light")
  el.themeIconMoon.classList.toggle("hidden", validMode !== "dark")
  el.themeIconMonitor.classList.toggle("hidden", validMode !== "system")

  const label = THEME_LABELS[validMode]
  el.themeToggleBtn.title = label
  el.themeToggleBtn.setAttribute("aria-label", label)
}

function revokeAllObjectUrls() {
  for (const url of state.objectUrls) {
    URL.revokeObjectURL(url)
  }
  state.objectUrls = []
}

function showFeedback(node, message, kind = "info") {
  if (!message) {
    node.classList.add("hidden")
    node.textContent = ""
    node.className = "feedback hidden"
    return
  }
  node.textContent = message
  node.className = `feedback ${kind === "error" ? "error" : kind === "success" ? "success" : ""}`.trim()
}

function updateConnectionIndicator() {
  el.statusDot.classList.toggle("online", state.connected)
  el.statusDot.classList.toggle("offline", !state.connected)
  if (!state.connected) {
    el.statusText.textContent = "未连接桌面端"
    el.statusDot.title = "未连接桌面端"
  } else if (state.activeLibraryName) {
    el.statusText.textContent = `已连接：${state.activeLibraryName}`
    el.statusDot.title = `已连接 ${state.bridgeUrl} · ${state.activeLibraryName}`
  } else {
    el.statusText.textContent = "已连接桌面端"
    el.statusDot.title = `已连接 ${state.bridgeUrl}`
  }
  el.headerSearchRow.classList.toggle("hidden", !state.connected || Boolean(state.selectedWork))
}

function setRefreshing(spinning) {
  el.refreshIcon.classList.toggle("spin", spinning)
  el.refreshBtn.disabled = spinning
}

function allTemplates() {
  return mergeTemplates(state.customTemplates)
}

function currentTemplate() {
  const templates = allTemplates()
  return templates.find((item) => item.id === state.selectedTemplateId) ?? templates[0]
}

function renderTemplateOptions() {
  const templates = allTemplates()
  el.templateSelect.innerHTML = ""
  for (const tpl of templates) {
    const option = document.createElement("option")
    option.value = tpl.id
    option.textContent = `[${tpl.category}] ${tpl.name}${tpl.builtin ? "" : "（自定义）"}`
    el.templateSelect.appendChild(option)
  }
  const active = currentTemplate()
  if (active) {
    state.selectedTemplateId = active.id
    el.templateSelect.value = active.id
    el.templateDesc.textContent = active.description || "自定义创作提示词模板"
    el.deleteTemplateBtn.classList.toggle("hidden", Boolean(active.builtin))
  }
}

function syncPromptFromTemplate(force = false) {
  if (!state.selectedWork) return
  if (state.promptManuallyEdited && !force) return
  const tpl = currentTemplate()
  if (!tpl) return

  const rendered = renderPromptTemplate(tpl.template, {
    title: state.selectedWork.title,
    date: state.selectedWork.dateLabel,
    originalText: state.selectedWork.primaryText,
    topic: el.topicInput.value,
    extraNotes: el.extraInput.value,
    imageCount: state.selectedFileIds.size,
  })
  el.promptPreview.value = rendered
  state.promptManuallyEdited = false
  el.resetPromptBtn.classList.add("hidden")
}

async function loadThumbIntoImage(img, fileId, width = 320) {
  try {
    const blob = await fetchMediaBlob(
      { baseUrl: state.bridgeUrl, token: state.bridgeToken },
      fileId,
      { thumb: true, width },
    )
    const objectUrl = URL.createObjectURL(blob)
    state.objectUrls.push(objectUrl)
    img.src = objectUrl
  } catch {
    // 缩略图加载失败时保留占位背景
  }
}

function renderViews() {
  updateConnectionIndicator()
  if (!state.connected) {
    el.disconnectedView.classList.remove("hidden")
    el.browseView.classList.add("hidden")
    el.detailView.classList.add("hidden")
    el.actionBar.classList.add("hidden")
    return
  }

  el.disconnectedView.classList.add("hidden")
  if (state.selectedWork) {
    el.browseView.classList.add("hidden")
    el.detailView.classList.remove("hidden")
    el.actionBar.classList.remove("hidden")
  } else {
    el.browseView.classList.remove("hidden")
    el.detailView.classList.add("hidden")
    el.actionBar.classList.add("hidden")
  }
}

function renderWorksList() {
  revokeAllObjectUrls()
  el.worksGrid.innerHTML = ""
  el.worksMeta.textContent = `${state.works.length} 个作品`
  el.worksEmpty.classList.toggle("hidden", state.works.length > 0)

  for (const work of state.works) {
    const card = document.createElement("button")
    card.type = "button"
    card.className = "work-card"
    card.addEventListener("click", () => openWorkDetail(work))

    const cover = document.createElement("div")
    cover.className = "work-cover"

    const firstImage = work.files.find((file) => file.type === "image")
    if (firstImage) {
      const img = document.createElement("img")
      img.alt = work.title
      cover.appendChild(img)
      void loadThumbIntoImage(img, firstImage.fileId, 320)
    } else {
      const placeholder = document.createElement("div")
      placeholder.className = "work-cover-placeholder"
      placeholder.textContent = work.videoCount > 0 ? "视频作品" : "纯文案作品"
      cover.appendChild(placeholder)
    }

    const body = document.createElement("div")
    body.className = "work-body"

    const title = document.createElement("p")
    title.className = "work-title"
    title.textContent = work.title

    const snippet = document.createElement("p")
    snippet.className = "work-snippet"
    snippet.textContent = work.primaryText ? work.primaryText.replace(/\s+/g, " ") : "暂无 TXT 文案"

    // 底部元信息栏（1:1 对齐 WorkCard 的日期 + 媒体数量）
    const metaFooter = document.createElement("div")
    metaFooter.className = "work-meta-footer"

    const dateItem = document.createElement("span")
    dateItem.className = "work-meta-item"
    dateItem.appendChild(
      createLucideSvg([
        "M8 2v4",
        "M16 2v4",
        "M3 10h18",
        "M5 4h14a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Z",
      ]),
    )
    const dateSpan = document.createElement("span")
    dateSpan.textContent = work.dateLabel
    dateItem.appendChild(dateSpan)

    const countItem = document.createElement("span")
    countItem.className = "work-meta-item tabular-nums"
    countItem.appendChild(
      createLucideSvg([
        "M15 2h-4a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V8Z",
        "M16.706 2.706A2.4 2.4 0 0 0 15 2v5a1 1 0 0 0 1 1h5a2.4 2.4 0 0 0-.706-1.706z",
        "M5 7a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h8a2 2 0 0 0 1.732-1",
      ]),
    )
    const mediaCount = work.imageCount + work.videoCount
    const countSpan = document.createElement("span")
    countSpan.textContent = mediaCount > 0 ? `${mediaCount} 个媒体` : "纯文案"
    countItem.appendChild(countSpan)

    metaFooter.append(dateItem, countItem)
    body.append(title, snippet, metaFooter)
    card.append(cover, body)
    el.worksGrid.appendChild(card)
  }
}

function renderMediaPicker() {
  revokeAllObjectUrls()
  const work = state.selectedWork
  if (!work) return

  el.mediaPicker.innerHTML = ""
  if (work.files.length === 0) {
    el.mediaPickerHint.textContent = "该作品只有文字文案，可直接基于文案生成提示词。"
    el.mediaPickerHint.classList.remove("hidden")
    return
  }

  const hasVideo = work.files.some((file) => file.type === "video")
  if (hasVideo) {
    el.mediaPickerHint.textContent = "提示：默认优先勾选图片作为参考，视频素材体积较大请按需勾选。"
    el.mediaPickerHint.classList.remove("hidden")
  } else {
    el.mediaPickerHint.classList.add("hidden")
  }

  for (const file of work.files) {
    const tile = document.createElement("button")
    tile.type = "button"
    const selected = state.selectedFileIds.has(file.fileId)
    tile.className = `media-tile ${selected ? "selected" : ""}`

    if (file.type === "image") {
      const img = document.createElement("img")
      img.alt = file.name
      tile.appendChild(img)
      void loadThumbIntoImage(img, file.fileId, 240)
    } else {
      const label = document.createElement("div")
      label.className = "media-tile-label"
      const sizeMb = (file.size / (1024 * 1024)).toFixed(1)
      label.textContent = `视频\n${file.name}\n${sizeMb}MB`
      tile.appendChild(label)
    }

    const scrim = document.createElement("div")
    scrim.className = "media-tile-scrim"
    tile.appendChild(scrim)

    const check = document.createElement("span")
    check.className = "media-check"
    if (selected) {
      check.appendChild(createLucideSvg(["M20 6 9 17l-5-5"], "icon-xs", "3"))
    }
    tile.appendChild(check)

    tile.addEventListener("click", () => {
      if (state.selectedFileIds.has(file.fileId)) {
        state.selectedFileIds.delete(file.fileId)
      } else {
        if (state.selectedFileIds.size >= MAX_UPLOAD_FILES) {
          showFeedback(el.actionStatus, `单次最多选择 ${MAX_UPLOAD_FILES} 个参考文件`, "error")
          return
        }
        state.selectedFileIds.add(file.fileId)
      }
      renderMediaPicker()
      syncPromptFromTemplate(false)
    })

    el.mediaPicker.appendChild(tile)
  }
}

function openWorkDetail(work) {
  state.selectedWork = work
  state.selectedFileIds = new Set(
    work.files
      .filter((file) => file.type === "image")
      .slice(0, 4)
      .map((file) => file.fileId),
  )
  state.promptManuallyEdited = false
  el.detailTitle.textContent = work.title
  el.detailDate.textContent = work.dateLabel
  showFeedback(el.actionStatus, "")
  el.openChatgptWrap.classList.add("hidden")
  renderViews()
  renderMediaPicker()
  renderTemplateOptions()
  syncPromptFromTemplate(true)
}

async function loadLibrariesAndWorks(forceRefresh = false) {
  if (!state.bridgeToken) {
    state.connected = false
    state.activeLibraryId = ""
    state.activeLibraryName = ""
    renderViews()
    return
  }

  setRefreshing(true)
  try {
    const libRes = await fetchLibraries({ baseUrl: state.bridgeUrl, token: state.bridgeToken })
    const libraries = Array.isArray(libRes.libraries) ? libRes.libraries : []
    const activeLib =
      libraries.find((item) => item.id === libRes.activeLibraryId || item.isActive) ?? libraries[0] ?? null

    state.activeLibraryId = activeLib?.id || libRes.activeLibraryId || ""
    state.activeLibraryName = activeLib?.name || ""
    state.connected = true

    const worksRes = await fetchWorks(
      { baseUrl: state.bridgeUrl, token: state.bridgeToken },
      {
        rootId: state.activeLibraryId,
        query: state.query,
        type: state.typeFilter,
        refresh: forceRefresh,
      },
    )
    state.works = Array.isArray(worksRes.works) ? worksRes.works : []
    renderViews()
    renderWorksList()
  } catch (error) {
    state.connected = false
    state.activeLibraryId = ""
    state.activeLibraryName = ""
    renderViews()
    el.settingsPanel.classList.remove("hidden")
    showFeedback(el.settingsFeedback, error instanceof Error ? error.message : "连接桌面端失败", "error")
  } finally {
    setRefreshing(false)
  }
}

async function loadWorksOnly(forceRefresh = false) {
  if (!state.connected) return
  try {
    const worksRes = await fetchWorks(
      { baseUrl: state.bridgeUrl, token: state.bridgeToken },
      {
        rootId: state.activeLibraryId,
        query: state.query,
        type: state.typeFilter,
        refresh: forceRefresh,
      },
    )
    state.works = Array.isArray(worksRes.works) ? worksRes.works : []
    renderWorksList()
  } catch (error) {
    showFeedback(el.settingsFeedback, error instanceof Error ? error.message : "刷新作品列表失败", "error")
  }
}

async function syncActiveLibraryIfChanged() {
  if (!state.connected || state.busy || state.syncing || state.selectedWork || !state.bridgeToken) {
    return
  }
  state.syncing = true
  try {
    const libRes = await fetchLibraries({ baseUrl: state.bridgeUrl, token: state.bridgeToken })
    const libraries = Array.isArray(libRes.libraries) ? libRes.libraries : []
    const activeLib =
      libraries.find((item) => item.id === libRes.activeLibraryId || item.isActive) ?? libraries[0] ?? null
    const nextId = activeLib?.id || libRes.activeLibraryId || ""
    const nextName = activeLib?.name || ""

    if (nextId !== state.activeLibraryId || nextName !== state.activeLibraryName) {
      state.activeLibraryId = nextId
      state.activeLibraryName = nextName
      updateConnectionIndicator()
      await loadWorksOnly(false)
    }
  } catch {
    // 后台自动同步失败时静默忽略，由手动刷新或下次操作处理
  } finally {
    state.syncing = false
  }
}

function guessMimeType(file) {
  const lower = String(file.name || "").toLowerCase()
  if (lower.endsWith(".png")) return "image/png"
  if (lower.endsWith(".webp")) return "image/webp"
  if (lower.endsWith(".gif")) return "image/gif"
  if (lower.endsWith(".bmp")) return "image/bmp"
  if (lower.endsWith(".avif")) return "image/avif"
  if (lower.endsWith(".mp4") || lower.endsWith(".m4v")) return "video/mp4"
  if (lower.endsWith(".mov")) return "video/quicktime"
  if (lower.endsWith(".webm")) return "video/webm"
  return file.type === "video" ? "video/mp4" : "image/jpeg"
}

async function applyToChatGpt({ includeFiles }) {
  if (state.busy || !state.selectedWork) return
  const promptText = el.promptPreview.value.trim()
  const selectedFiles = includeFiles
    ? state.selectedWork.files.filter((file) => state.selectedFileIds.has(file.fileId))
    : []

  if (selectedFiles.length === 0 && !promptText) {
    showFeedback(el.actionStatus, "请至少选择 1 个参考素材或输入提示词", "error")
    return
  }

  state.busy = true
  el.applyBtn.disabled = true
  el.sendPromptOnlyBtn.disabled = true
  el.openChatgptWrap.classList.add("hidden")

  try {
    showFeedback(el.actionStatus, "正在定位 ChatGPT 标签页...")
    const tabRes = await chrome.runtime.sendMessage({ type: "LSM_ENSURE_CHATGPT_TAB" })
    if (!tabRes?.ok || typeof tabRes.tabId !== "number") {
      showFeedback(el.actionStatus, tabRes?.error || "未找到可用的 ChatGPT 标签页", "error")
      if (tabRes?.needOpen) {
        el.openChatgptWrap.classList.remove("hidden")
      }
      return
    }

    const tabId = tabRes.tabId
    const jobId = `job-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`
    await chrome.tabs.sendMessage(tabId, { type: "LSM_STAGE_RESET", jobId })

    for (let index = 0; index < selectedFiles.length; index += 1) {
      const file = selectedFiles[index]
      showFeedback(el.actionStatus, `正在读取并传送参考素材 (${index + 1}/${selectedFiles.length})...`)
      const blob = await fetchMediaBlob(
        { baseUrl: state.bridgeUrl, token: state.bridgeToken },
        file.fileId,
        { thumb: false },
      )
      const base64 = await blobToBase64(blob)
      await chrome.tabs.sendMessage(tabId, {
        type: "LSM_STAGE_FILE",
        jobId,
        name: file.name,
        mimeType: blob.type || guessMimeType(file),
        base64,
      })
    }

    showFeedback(el.actionStatus, "正在写入 ChatGPT 输入框...")
    const applyRes = await chrome.tabs.sendMessage(tabId, {
      type: "LSM_APPLY_REFERENCE",
      jobId,
      promptText,
      autoSend: state.autoSend,
    })

    if (!applyRes?.ok) {
      showFeedback(el.actionStatus, applyRes?.error || "写入 ChatGPT 失败", "error")
      return
    }

    if (state.autoSend) {
      if (applyRes.sendResult?.sent) {
        showFeedback(el.actionStatus, "已上传参考素材、填入提示词并自动发送。", "success")
      } else {
        showFeedback(el.actionStatus, "已填入素材与提示词，但等待自动发送超时，请手动点击发送。", "success")
      }
    } else {
      showFeedback(el.actionStatus, "已填入 ChatGPT 输入框，可补充细节后手动发送。", "success")
    }
  } catch (error) {
    showFeedback(el.actionStatus, error instanceof Error ? error.message : "发送到 ChatGPT 时发生异常", "error")
  } finally {
    state.busy = false
    el.applyBtn.disabled = false
    el.sendPromptOnlyBtn.disabled = false
  }
}

function openTemplateEditor(mode) {
  const active = currentTemplate()
  el.tplEditorError.classList.add("hidden")
  if (mode === "new") {
    state.editingTemplateId = null
    el.templateEditorTitle.textContent = "新建自定义模板"
    el.tplNameInput.value = ""
    el.tplCategoryInput.value = "自定义"
    el.tplBodyInput.value = active?.template || ""
  } else {
    state.editingTemplateId = active && !active.builtin ? active.id : null
    el.templateEditorTitle.textContent = active?.builtin ? "另存为自定义模板" : "编辑自定义模板"
    el.tplNameInput.value = active?.builtin ? `${active.name}（副本）` : active?.name || ""
    el.tplCategoryInput.value = active?.category || "自定义"
    el.tplBodyInput.value = active?.template || ""
  }
  el.templateEditor.classList.remove("hidden")
}

async function saveCustomTemplate() {
  const validation = validateCustomTemplate({
    id: state.editingTemplateId,
    name: el.tplNameInput.value,
    category: el.tplCategoryInput.value,
    template: el.tplBodyInput.value,
  })
  if (!validation.ok) {
    showFeedback(el.tplEditorError, validation.error, "error")
    return
  }

  const nextList = state.editingTemplateId
    ? state.customTemplates.map((item) => (item.id === state.editingTemplateId ? validation.value : item))
    : [...state.customTemplates, validation.value]

  state.customTemplates = nextList
  state.selectedTemplateId = validation.value.id
  await chrome.storage.local.set({
    [STORAGE_KEYS.customTemplates]: nextList,
    [STORAGE_KEYS.selectedTemplateId]: state.selectedTemplateId,
  })

  el.templateEditor.classList.add("hidden")
  renderTemplateOptions()
  syncPromptFromTemplate(true)
}

async function deleteActiveCustomTemplate() {
  const active = currentTemplate()
  if (!active || active.builtin) return
  state.customTemplates = state.customTemplates.filter((item) => item.id !== active.id)
  state.selectedTemplateId = "social-rewrite"
  await chrome.storage.local.set({
    [STORAGE_KEYS.customTemplates]: state.customTemplates,
    [STORAGE_KEYS.selectedTemplateId]: state.selectedTemplateId,
  })
  renderTemplateOptions()
  syncPromptFromTemplate(true)
}

function bindEvents() {
  el.toggleSettingsBtn.addEventListener("click", () => {
    el.settingsPanel.classList.toggle("hidden")
  })
  el.closeSettingsBtn.addEventListener("click", () => {
    el.settingsPanel.classList.add("hidden")
  })
  el.openSettingsCta.addEventListener("click", () => {
    el.settingsPanel.classList.remove("hidden")
  })

  el.themeToggleBtn.addEventListener("click", async () => {
    const idx = THEME_CYCLE.indexOf(state.theme)
    const nextTheme = THEME_CYCLE[(idx + 1) % THEME_CYCLE.length]
    applyTheme(nextTheme)
    await chrome.storage.local.set({ [STORAGE_KEYS.theme]: nextTheme })
  })

  colorSchemeQuery.addEventListener("change", () => {
    if (state.theme === "system") {
      applyTheme("system")
    }
  })

  el.discoverBtn.addEventListener("click", async () => {
    showFeedback(el.settingsFeedback, "正在探测本机运行中的桌面端...")
    const found = await discoverBridgeUrl(el.bridgeUrlInput.value)
    if (found) {
      el.bridgeUrlInput.value = found.url
      showFeedback(el.settingsFeedback, `已发现桌面端服务：${found.url}`, "success")
    } else {
      showFeedback(el.settingsFeedback, "未探测到桌面端服务，请确认已打开「本地作品管理器」", "error")
    }
  })

  el.saveConnectBtn.addEventListener("click", async () => {
    let targetUrl = normalizeBridgeUrl(el.bridgeUrlInput.value)
    if (!targetUrl) {
      const discovered = await discoverBridgeUrl()
      if (discovered) {
        targetUrl = discovered.url
        el.bridgeUrlInput.value = targetUrl
      }
    }
    const token = el.bridgeTokenInput.value.trim()
    if (!targetUrl) {
      showFeedback(el.settingsFeedback, "请填写本地服务地址或点击自动探测", "error")
      return
    }
    if (!token) {
      showFeedback(el.settingsFeedback, "请粘贴桌面端显示的配对令牌", "error")
      return
    }

    const health = await checkHealth(targetUrl)
    if (!health) {
      showFeedback(el.settingsFeedback, "无法连接到该地址，请检查桌面端是否正在运行", "error")
      return
    }

    state.bridgeUrl = targetUrl
    state.bridgeToken = token
    await chrome.storage.local.set({
      [STORAGE_KEYS.bridgeUrl]: targetUrl,
      [STORAGE_KEYS.bridgeToken]: token,
    })
    showFeedback(el.settingsFeedback, "")
    await loadLibrariesAndWorks(true)
    if (state.connected) {
      el.settingsPanel.classList.add("hidden")
    }
  })

  el.refreshBtn.addEventListener("click", () => {
    if (state.connected) {
      void loadLibrariesAndWorks(true)
    } else {
      void loadLibrariesAndWorks(false)
    }
  })

  window.addEventListener("focus", () => {
    void syncActiveLibraryIfChanged()
  })

  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) {
      void syncActiveLibraryIfChanged()
    }
  })

  let searchTimer = null
  el.searchInput.addEventListener("input", () => {
    state.query = el.searchInput.value
    el.clearSearchBtn.classList.toggle("hidden", !state.query)
    clearTimeout(searchTimer)
    searchTimer = setTimeout(() => {
      void loadWorksOnly(false)
    }, 200)
  })

  el.clearSearchBtn.addEventListener("click", () => {
    state.query = ""
    el.searchInput.value = ""
    el.clearSearchBtn.classList.add("hidden")
    el.searchInput.focus()
    void loadWorksOnly(false)
  })

  document.querySelectorAll(".seg-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      document.querySelectorAll(".seg-btn").forEach((item) => item.classList.remove("active"))
      btn.classList.add("active")
      state.typeFilter = btn.dataset.type || "all"
      void loadWorksOnly(false)
    })
  })

  el.backListBtn.addEventListener("click", () => {
    state.selectedWork = null
    renderViews()
    renderWorksList()
  })

  el.selectAllImagesBtn.addEventListener("click", () => {
    if (!state.selectedWork) return
    state.selectedFileIds = new Set(
      state.selectedWork.files
        .filter((file) => file.type === "image")
        .slice(0, MAX_UPLOAD_FILES)
        .map((file) => file.fileId),
    )
    renderMediaPicker()
    syncPromptFromTemplate(false)
  })

  el.clearFilesBtn.addEventListener("click", () => {
    state.selectedFileIds.clear()
    renderMediaPicker()
    syncPromptFromTemplate(false)
  })

  el.templateSelect.addEventListener("change", async () => {
    state.selectedTemplateId = el.templateSelect.value
    await chrome.storage.local.set({ [STORAGE_KEYS.selectedTemplateId]: state.selectedTemplateId })
    renderTemplateOptions()
    syncPromptFromTemplate(true)
  })

  el.newTemplateBtn.addEventListener("click", () => openTemplateEditor("new"))
  el.editTemplateBtn.addEventListener("click", () => openTemplateEditor("edit"))
  el.deleteTemplateBtn.addEventListener("click", () => void deleteActiveCustomTemplate())
  el.cancelTplBtn.addEventListener("click", () => el.templateEditor.classList.add("hidden"))
  el.saveTplBtn.addEventListener("click", () => void saveCustomTemplate())

  el.topicInput.addEventListener("input", () => syncPromptFromTemplate(false))
  el.extraInput.addEventListener("input", () => syncPromptFromTemplate(false))

  el.promptPreview.addEventListener("input", () => {
    state.promptManuallyEdited = true
    el.resetPromptBtn.classList.remove("hidden")
  })
  el.resetPromptBtn.addEventListener("click", () => syncPromptFromTemplate(true))

  el.autoSendCheckbox.addEventListener("change", async () => {
    state.autoSend = el.autoSendCheckbox.checked
    await chrome.storage.local.set({ [STORAGE_KEYS.autoSend]: state.autoSend })
  })

  el.applyBtn.addEventListener("click", () => void applyToChatGpt({ includeFiles: true }))
  el.sendPromptOnlyBtn.addEventListener("click", () => void applyToChatGpt({ includeFiles: false }))
  el.openChatgptBtn.addEventListener("click", async () => {
    await chrome.runtime.sendMessage({ type: "LSM_OPEN_CHATGPT_TAB" })
    el.openChatgptWrap.classList.add("hidden")
  })
}

async function init() {
  bindEvents()
  const stored = await chrome.storage.local.get([
    STORAGE_KEYS.bridgeUrl,
    STORAGE_KEYS.bridgeToken,
    STORAGE_KEYS.selectedTemplateId,
    STORAGE_KEYS.customTemplates,
    STORAGE_KEYS.autoSend,
    STORAGE_KEYS.theme,
  ])

  applyTheme(typeof stored[STORAGE_KEYS.theme] === "string" ? stored[STORAGE_KEYS.theme] : "system")
  state.bridgeUrl = normalizeBridgeUrl(stored[STORAGE_KEYS.bridgeUrl]) || "http://127.0.0.1:17321"
  state.bridgeToken = typeof stored[STORAGE_KEYS.bridgeToken] === "string" ? stored[STORAGE_KEYS.bridgeToken] : ""
  state.selectedTemplateId =
    typeof stored[STORAGE_KEYS.selectedTemplateId] === "string"
      ? stored[STORAGE_KEYS.selectedTemplateId]
      : "social-rewrite"
  state.customTemplates = Array.isArray(stored[STORAGE_KEYS.customTemplates])
    ? stored[STORAGE_KEYS.customTemplates]
    : []
  state.autoSend = stored[STORAGE_KEYS.autoSend] === true

  el.bridgeUrlInput.value = state.bridgeUrl
  el.bridgeTokenInput.value = state.bridgeToken
  el.autoSendCheckbox.checked = state.autoSend
  renderTemplateOptions()

  if (!state.bridgeToken) {
    el.settingsPanel.classList.remove("hidden")
    renderViews()
    return
  }

  const health = await checkHealth(state.bridgeUrl)
  if (!health) {
    const discovered = await discoverBridgeUrl(state.bridgeUrl)
    if (discovered) {
      state.bridgeUrl = discovered.url
      el.bridgeUrlInput.value = discovered.url
      await chrome.storage.local.set({ [STORAGE_KEYS.bridgeUrl]: discovered.url })
    }
  }

  await loadLibrariesAndWorks(false)
}

void init()
