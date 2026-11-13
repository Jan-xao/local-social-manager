import type { Dispatch, MutableRefObject, RefObject, SetStateAction } from "react"
import { toast } from "sonner"

import { mediaUrl } from "@/lib/file-system"
import type { PdfWatermarkElement, PdfWatermarkSettings } from "@/types/desktop"
import { renderSelectionToPngCanvas, type RenderContextOptions } from "../canvas-renderer"
import {
  IMAGE_DOWNLOAD_HIGH_QUALITY,
  IMAGE_DOWNLOAD_LOW_QUALITY,
  PASTE_MIN_VISIBLE_PX,
} from "../constants"
import { getElementGeometry, type GeometryContext } from "../geometry"
import { computeImageSizePercent, extensionFromMime } from "../math"
import type {
  DragStartState,
  ImageDownloadFormat,
  Interaction,
  PanelTab,
  SystemPastePayload,
} from "../types"
import {
  blobToDataUrl,
  createGroupId,
  createId,
  createImageElement,
  createTextElement,
  loadImageFromDataUrl,
} from "../utils"

interface UseEditorClipboardOptions {
  draftRef: MutableRefObject<PdfWatermarkSettings>
  activePagePathRef: MutableRefObject<string>
  panelScopeRef: MutableRefObject<"all" | "pages">
  canvasRef: RefObject<HTMLCanvasElement | null>
  layerListScrollRef: RefObject<HTMLDivElement | null>
  interactionRef: MutableRefObject<Interaction | null>
  dragStartRef: MutableRefObject<DragStartState | null>
  lastCanvasPointerRef: MutableRefObject<{ clientX: number; clientY: number } | null>
  elementClipboardRef: MutableRefObject<PdfWatermarkElement[]>
  watermarkImagesRef: MutableRefObject<Map<string, HTMLImageElement>>
  imageStatus: Record<string, "loading" | "ok" | "error">
  localPreviews: Record<string, string>
  canvasWidth: number
  canvasHeight: number
  imageDownloadFormat: ImageDownloadFormat
  imageDownloadScale: number
  imageDownloadCompress: boolean
  setImageDownloadMenuOpen: Dispatch<SetStateAction<boolean>>
  setDraft: Dispatch<SetStateAction<PdfWatermarkSettings>>
  setSelectedIds: Dispatch<SetStateAction<string[]>>
  switchPanelTab: (next: PanelTab) => void
  removeElements: (ids: string[]) => void
  getGeometryContext: () => GeometryContext
  clientToCanvasPoint: (clientX: number, clientY: number) => { x: number; y: number }
}

/**
 * 剪贴板粘贴、元素复制剪切与选中内容 PNG/图片导出 Hook。
 */
export function useEditorClipboard({
  draftRef,
  activePagePathRef,
  panelScopeRef,
  canvasRef,
  layerListScrollRef,
  interactionRef,
  dragStartRef,
  lastCanvasPointerRef,
  elementClipboardRef,
  watermarkImagesRef,
  imageStatus,
  localPreviews,
  canvasWidth,
  canvasHeight,
  imageDownloadFormat,
  imageDownloadScale,
  imageDownloadCompress,
  setImageDownloadMenuOpen,
  setDraft,
  setSelectedIds,
  switchPanelTab,
  removeElements,
  getGeometryContext,
  clientToCanvasPoint,
}: UseEditorClipboardOptions) {
  function getRenderOptions(): RenderContextOptions {
    return {
      canvasWidth,
      canvasHeight,
      watermarkImages: watermarkImagesRef.current,
      imageStatus,
    }
  }

  /** 复制选中元素到组件内部剪贴板：深拷贝当前配置，避免后续改动污染复制样本 */
  function copyElementsToClipboard(ids: string[]) {
    const targets = draftRef.current.elements.filter((element) => ids.includes(element.id))
    if (targets.length === 0) return false
    elementClipboardRef.current = structuredClone(targets)
    toast.success(targets.length > 1 ? `已复制 ${targets.length} 个图层` : "已复制图层")
    return true
  }

  /** 剪切：先写入元素剪贴板，再从画布删除；复制失败时不做删除，避免误丢内容 */
  function cutElements(ids: string[]) {
    if (!copyElementsToClipboard(ids)) return
    removeElements(ids)
  }

  /** 解析粘贴锚点：优先使用最后一次在画布内停留的指针位置，缺失时退回画布中心 */
  function resolvePasteAnchorPoint() {
    const lastPointer = lastCanvasPointerRef.current
    if (lastPointer) return clientToCanvasPoint(lastPointer.clientX, lastPointer.clientY)
    return { x: canvasWidth / 2, y: canvasHeight / 2 }
  }

  /**
   * 把一组元素的整体外接框左上角对齐到指定画布坐标。
   * 同时做边界修正：保证粘贴结果至少有 PASTE_MIN_VISIBLE_PX 的区域留在画布内。
   */
  function placeElementsByTopLeft(elements: PdfWatermarkElement[], anchor: { x: number; y: number }) {
    const movable = elements.filter((element) => !element.tile)
    if (movable.length === 0) return elements
    const geoCtx = getGeometryContext()
    let minX = Infinity
    let minY = Infinity
    let maxX = -Infinity
    let maxY = -Infinity
    for (const element of movable) {
      const geometry = getElementGeometry(element, geoCtx)
      minX = Math.min(minX, geometry.cx - geometry.boxWidth / 2)
      minY = Math.min(minY, geometry.cy - geometry.boxHeight / 2)
      maxX = Math.max(maxX, geometry.cx + geometry.boxWidth / 2)
      maxY = Math.max(maxY, geometry.cy + geometry.boxHeight / 2)
    }
    let dx = anchor.x - minX
    let dy = anchor.y - minY
    const minDx = PASTE_MIN_VISIBLE_PX - maxX
    const maxDx = canvasWidth - PASTE_MIN_VISIBLE_PX - minX
    const minDy = PASTE_MIN_VISIBLE_PX - maxY
    const maxDy = canvasHeight - PASTE_MIN_VISIBLE_PX - minY
    dx = Math.min(maxDx, Math.max(minDx, dx))
    dy = Math.min(maxDy, Math.max(minDy, dy))
    const dxPercent = (dx / canvasWidth) * 100
    const dyPercent = (dy / canvasHeight) * 100
    const movableIds = new Set(movable.map((element) => element.id))
    const round2 = (value: number) => Math.round(value * 100) / 100
    return elements.map((element) =>
      movableIds.has(element.id)
        ? {
            ...element,
            xPercent: round2(element.xPercent + dxPercent),
            yPercent: round2(element.yPercent + dyPercent),
          }
        : element,
    )
  }

  /** 把粘贴产生的新元素插入画布：自动选中并触发一次元素变更事件 */
  function insertPastedElements(elements: PdfWatermarkElement[], anchor = resolvePasteAnchorPoint()) {
    if (elements.length === 0) return
    const placed = placeElementsByTopLeft(elements, anchor)
    setDraft((current) => {
      const placedIds = new Set(placed.map((element) => element.id))
      const rest = current.elements.filter((element) => !placedIds.has(element.id))
      return { ...current, elements: [...rest, ...placed] }
    })
    setSelectedIds(placed.map((element) => element.id))
    interactionRef.current = null
    dragStartRef.current = null
    window.setTimeout(() => layerListScrollRef.current?.scrollTo({ top: 0 }), 0)
    window.setTimeout(() => {
      canvasRef.current?.dispatchEvent(
        new CustomEvent("canvas-elements-change", {
          bubbles: true,
          detail: { action: "paste", ids: placed.map((element) => element.id) },
        }),
      )
    }, 0)
  }

  /** 从元素剪贴板粘贴：生成全新 id 与组合 id */
  function pasteElementsFromClipboard(anchor = resolvePasteAnchorPoint()) {
    const template = elementClipboardRef.current
    if (template.length === 0) return false
    const groupIdMap = new Map<string, string>()
    for (const source of template) {
      if (source.groupId && !groupIdMap.has(source.groupId)) {
        groupIdMap.set(source.groupId, createGroupId())
      }
    }
    const copies = template.map((source) => ({
      ...structuredClone(source),
      id: createId(),
      tileOffsets: undefined,
      pagePaths: source.scope === "pages" ? [activePagePathRef.current] : source.pagePaths,
      groupId: source.groupId ? groupIdMap.get(source.groupId) : undefined,
    }))
    insertPastedElements(copies, anchor)
    return true
  }

  /** 当前视图对应的粘贴作用范围：页面元素视图贴到当前页，水印视图作为全局配置 */
  function pasteScope() {
    return panelScopeRef.current === "pages"
      ? { scope: "pages" as const, pagePath: activePagePathRef.current }
      : { scope: "all" as const, pagePath: "" }
  }

  /** 把系统剪贴板文本变成文本元素并粘贴到鼠标位置 */
  function addPastedText(text: string, anchor = resolvePasteAnchorPoint()) {
    const { scope, pagePath } = pasteScope()
    const element: PdfWatermarkElement = {
      ...createTextElement(scope, pagePath),
      text: text.slice(0, 2000),
    }
    insertPastedElements([element], anchor)
  }

  /** 把系统剪贴板图片变成图片元素并粘贴到鼠标位置 */
  async function addPastedImage(dataUrl: string, extension: string, anchor = resolvePasteAnchorPoint()) {
    if (typeof window.desktop?.savePastedImage !== "function") {
      throw new Error("当前运行的主进程版本过旧，请重启应用后重试")
    }
    const image = await loadImageFromDataUrl(dataUrl)
    const filePath = await window.desktop.savePastedImage(dataUrl, extension)
    if (!filePath) throw new Error("保存图片失败：未返回文件路径")
    watermarkImagesRef.current.set(filePath, image)
    if (panelScopeRef.current !== "pages") switchPanelTab("sticker")
    const element: PdfWatermarkElement = {
      ...createImageElement("pages", activePagePathRef.current),
      imagePath: filePath,
      sizePercent: computeImageSizePercent(image.naturalWidth || 1, image.naturalHeight || 1, canvasWidth, canvasHeight),
    }
    insertPastedElements([element], anchor)
  }

  /** 读取系统剪贴板：按「图片 > HTML 内联图片 > 文本」的优先级返回可识别内容 */
  async function readSystemClipboardPayload(): Promise<SystemPastePayload | null> {
    if (typeof navigator.clipboard?.read !== "function") return null
    try {
      const items = await navigator.clipboard.read()
      for (const item of items) {
        const imageType = item.types.find((type) => type.startsWith("image/"))
        if (!imageType) continue
        const blob = await item.getType(imageType)
        return { kind: "image", dataUrl: await blobToDataUrl(blob), extension: extensionFromMime(imageType) }
      }
      for (const item of items) {
        if (!item.types.includes("text/html")) continue
        const html = await (await item.getType("text/html")).text()
        const match = /<img[^>]+src="(data:image\/[a-z0-9+.-]+;base64,[^"]+)"/i.exec(html)
        if (!match) continue
        const mime = match[1].slice(5).split(";")[0]
        return { kind: "image", dataUrl: match[1], extension: extensionFromMime(mime) }
      }
      for (const item of items) {
        if (!item.types.includes("text/plain")) continue
        const text = await (await item.getType("text/plain")).text()
        if (text.trim()) return { kind: "text", text }
      }
    } catch (error) {
      console.warn("[paste] 读取系统剪贴板失败，将回退到元素剪贴板：", error)
    }
    return null
  }

  /** 统一的粘贴失败处理 */
  function reportPasteError(error: unknown) {
    const message = error instanceof Error ? error.message : String(error)
    console.error("[paste] 粘贴失败：", error)
    toast.error(`粘贴失败：${message}`)
  }

  /** 统一粘贴命令（菜单 / 快捷键共用） */
  async function pasteCommand() {
    const anchor = resolvePasteAnchorPoint()
    const payload = await readSystemClipboardPayload()
    if (payload?.kind === "image") {
      try {
        await addPastedImage(payload.dataUrl, payload.extension, anchor)
      } catch (error) {
        reportPasteError(error)
      }
      return
    }
    if (payload?.kind === "text") {
      addPastedText(payload.text, anchor)
      return
    }
    if (pasteElementsFromClipboard(anchor)) return
    toast.error("剪贴板中没有可粘贴的图片、文本或元素")
  }

  /** 处理系统 paste 事件携带的剪贴板数据：图片 > HTML 内联图片 > 文本 > 内部元素剪贴板 */
  function pasteFromClipboardData(data: DataTransfer) {
    const anchor = resolvePasteAnchorPoint()
    for (const item of Array.from(data.items ?? [])) {
      if (item.kind !== "file" || !item.type.startsWith("image/")) continue
      const file = item.getAsFile()
      if (!file) continue
      const extension = extensionFromMime(file.type)
      const reader = new FileReader()
      reader.onload = () => void addPastedImage(String(reader.result), extension, anchor).catch(reportPasteError)
      reader.onerror = () => toast.error("图片读取失败，请重试")
      reader.readAsDataURL(file)
      return
    }
    const html = data.getData("text/html")
    if (html) {
      const match = /<img[^>]+src="(data:image\/[a-z0-9+.-]+;base64,[^"]+)"/i.exec(html)
      if (match) {
        const mime = match[1].slice(5).split(";")[0]
        void addPastedImage(match[1], extensionFromMime(mime), anchor).catch(reportPasteError)
        return
      }
    }
    const text = data.getData("text/plain")
    if (text && text.trim()) {
      addPastedText(text, anchor)
      return
    }
    if (pasteElementsFromClipboard(anchor)) return
    if ((data.types ?? []).length > 0) {
      toast.error("剪贴板中没有可粘贴的图片或文本")
    }
  }

  /** 复制为 PNG：把选中图层单独渲染到离屏画布，再写入系统剪贴板 */
  async function copySelectionAsPng(ids: string[]) {
    try {
      const rendered = await renderSelectionToPngCanvas(ids, draftRef.current, getGeometryContext(), getRenderOptions())
      if (!rendered) throw new Error("生成图片失败")
      if (typeof ClipboardItem === "undefined" || typeof navigator.clipboard?.write !== "function") {
        throw new Error("当前运行环境不支持写入图片剪贴板")
      }
      await navigator.clipboard.write([new ClipboardItem({ "image/png": rendered.blob })])
      toast.success("已复制为 PNG")
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      console.error("[copy-as-png] 复制失败：", error)
      toast.error(`复制为 PNG 失败：${message}`)
    }
  }

  /** 统一的下载失败提示 */
  function reportDownloadError(action: string, error: unknown) {
    const message = error instanceof Error ? error.message : String(error)
    console.error(`[download] ${action}失败：`, error)
    const staleMain =
      message.includes("No handler registered") ||
      message.includes("saveImageAs") ||
      message.includes("save-image-as")
    toast.error(
      staleMain
        ? `${action}失败：主进程版本过旧，请完全退出应用并重新启动后再试`
        : `${action}失败：${message}`,
    )
  }

  /** 下载任意选中内容（文字 / 形状 / 多选 / 组合） */
  async function downloadSelectionAsPng(ids: string[]) {
    try {
      const format = imageDownloadFormat
      const extension = format === "jpeg" ? "jpg" : format
      const rendered = await renderSelectionToPngCanvas(ids, draftRef.current, getGeometryContext(), getRenderOptions(), {
        pixelRatio: imageDownloadScale,
        mime: `image/${format}`,
        quality:
          format === "png"
            ? undefined
            : imageDownloadCompress
              ? IMAGE_DOWNLOAD_LOW_QUALITY
              : IMAGE_DOWNLOAD_HIGH_QUALITY,
        background: format === "jpeg" ? "#ffffff" : undefined,
      })
      if (!rendered) throw new Error("生成图片失败")
      const scaleSuffix = imageDownloadScale === 1 ? "" : `@${imageDownloadScale}x`
      const fileName = `选中内容${scaleSuffix}.${extension}`
      const successOptions = {
        description: `${rendered.width} × ${rendered.height}px · ${extension.toUpperCase()}`,
        closeButton: true,
        duration: 4000,
      }
      const saveImageAs = window.desktop?.saveImageAs
      if (typeof saveImageAs === "function") {
        const saved = await saveImageAs({
          data: await rendered.blob.arrayBuffer(),
          defaultFileName: fileName,
          extension,
          filterName: format === "png" ? "PNG 图片" : `${extension.toUpperCase()} 图片`,
        })
        if (!saved) return
        setImageDownloadMenuOpen(false)
        const savedName = saved.path.split(/[/\\]/).pop() || fileName
        toast.success(`「${savedName}」下载完成`, successOptions)
        return
      }
      if (window.desktop) {
        toast.error("当前主进程版本过旧，请完全退出应用并重新启动后再试")
        return
      }
      const objectUrl = URL.createObjectURL(rendered.blob)
      const anchor = document.createElement("a")
      anchor.href = objectUrl
      anchor.download = fileName
      anchor.rel = "noopener"
      document.body.appendChild(anchor)
      anchor.click()
      anchor.remove()
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 4000)
      setImageDownloadMenuOpen(false)
      toast.success(`「${fileName}」下载完成`, successOptions)
    } catch (error) {
      reportDownloadError("下载选中内容", error)
    }
  }

  /** 下载当前选中的图片元素（按倍率、格式与压缩开关生成文件并触发保存） */
  async function downloadSelectedImage(element: PdfWatermarkElement) {
    if (element.type !== "image" || !element.imagePath) {
      toast.error("当前图片还没有选择文件")
      return
    }
    try {
      let image = watermarkImagesRef.current.get(element.imagePath)
      if (!image || image.naturalWidth === 0) {
        const url = localPreviews[element.imagePath] ?? mediaUrl(element.imagePath)
        const loaded = new Image()
        loaded.src = url
        await loaded.decode()
        image = loaded
      }
      const width = Math.max(1, Math.round(image.naturalWidth * imageDownloadScale))
      const height = Math.max(1, Math.round(image.naturalHeight * imageDownloadScale))
      const canvas = document.createElement("canvas")
      canvas.width = width
      canvas.height = height
      const context = canvas.getContext("2d")
      if (!context) throw new Error("无法创建画布")
      context.drawImage(image, 0, 0, width, height)

      const mime = `image/${imageDownloadFormat}`
      const quality =
        imageDownloadFormat === "png"
          ? undefined
          : imageDownloadCompress
            ? IMAGE_DOWNLOAD_LOW_QUALITY
            : IMAGE_DOWNLOAD_HIGH_QUALITY
      const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, mime, quality))
      if (!blob) throw new Error("图片编码失败")

      const originalName = element.imagePath.split(/[/\\]/).pop() || "image"
      const baseName = originalName.replace(/\.[^.]+$/, "")
      const extension = imageDownloadFormat === "jpeg" ? "jpg" : imageDownloadFormat
      const scaleSuffix = imageDownloadScale === 1 ? "" : `@${imageDownloadScale}x`
      const downloadName = `${baseName}${scaleSuffix}.${extension}`
      const filterName = imageDownloadFormat === "png" ? "PNG 图片" : `${extension.toUpperCase()} 图片`
      const successOptions = {
        description: `${width} × ${height}px · ${extension.toUpperCase()}`,
        closeButton: true,
        duration: 4000,
      }

      const saveImageAs = window.desktop?.saveImageAs
      if (typeof saveImageAs === "function") {
        const saved = await saveImageAs({
          data: await blob.arrayBuffer(),
          defaultFileName: downloadName,
          extension,
          filterName,
        })
        if (!saved) return
        setImageDownloadMenuOpen(false)
        const savedName = saved.path.split(/[/\\]/).pop() || downloadName
        toast.success(`「${savedName}」下载完成`, successOptions)
        return
      }
      if (window.desktop) {
        toast.error("当前主进程版本过旧，请重启应用后再试")
        return
      }

      const objectUrl = URL.createObjectURL(blob)
      const anchor = document.createElement("a")
      anchor.href = objectUrl
      anchor.download = downloadName
      anchor.rel = "noopener"
      document.body.appendChild(anchor)
      anchor.click()
      anchor.remove()
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 4000)
      setImageDownloadMenuOpen(false)
      toast.success(`「${downloadName}」下载完成`, successOptions)
    } catch (error) {
      reportDownloadError("下载图片", error)
    }
  }

  return {
    copyElementsToClipboard,
    cutElements,
    clientToCanvasPoint,
    insertPastedElements,
    pasteCommand,
    pasteFromClipboardData,
    copySelectionAsPng,
    downloadSelectionAsPng,
    downloadSelectedImage,
  }
}
