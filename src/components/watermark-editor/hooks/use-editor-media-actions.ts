import { useRef, type ChangeEvent, type Dispatch, type RefObject, type SetStateAction } from "react"
import { toast } from "sonner"

import { mediaUrl } from "@/lib/file-system"
import type { LibraryAsset, PdfWatermarkElement, PdfWatermarkSettings } from "@/types/desktop"
import { MAX_IMAGE_BATCH } from "../constants"
import { getElementGeometry, type GeometryContext } from "../geometry"
import { computeImageSizePercent } from "../math"
import type { PanelTab } from "../types"
import { createImageElement, loadImageFromSrc } from "../utils"

interface UseEditorMediaActionsOptions {
  activePagePath: string
  activePagePathRef: RefObject<string>
  panelTab: PanelTab
  panelTabRef: RefObject<PanelTab>
  setPanelTab: (tab: PanelTab) => void
  canvasWidth: number
  canvasHeight: number
  selectedElement: PdfWatermarkElement | null
  watermarkImagesRef: RefObject<Map<string, HTMLImageElement>>
  setImageStatus: Dispatch<SetStateAction<Record<string, "loading" | "ok" | "error">>>
  registerLocalPreviews: (entries: Array<[string, string]>) => void
  setDraft: Dispatch<SetStateAction<PdfWatermarkSettings>>
  setSelectedIds: Dispatch<SetStateAction<string[]>>
  updateElement: (id: string, patch: Partial<PdfWatermarkElement>) => void
  switchPanelTab: (next: PanelTab) => void
  getGeometryContext: (targetDraft?: PdfWatermarkSettings) => GeometryContext
  insertPastedElements: (elements: PdfWatermarkElement[], anchor?: { x: number; y: number }) => void
}

/**
 * 水印编辑器图片添加、替换与资产落点插入 Hook。
 */
export function useEditorMediaActions({
  activePagePath,
  activePagePathRef,
  panelTab,
  panelTabRef,
  setPanelTab,
  canvasWidth,
  canvasHeight,
  selectedElement,
  watermarkImagesRef,
  setImageStatus,
  registerLocalPreviews,
  setDraft,
  setSelectedIds,
  updateElement,
  switchPanelTab,
  getGeometryContext,
  insertPastedElements,
}: UseEditorMediaActionsOptions) {
  const pendingImageIdRef = useRef<string | null>(null)
  const pendingImageCreateRef = useRef<{ scope: "all" | "pages"; pagePath: string } | null>(null)
  const fileInputRef = useRef<HTMLInputElement | null>(null)

  function openImageFilePicker(multiple: boolean) {
    if (!fileInputRef.current) return
    fileInputRef.current.multiple = multiple
    fileInputRef.current.click()
  }

  function addImageElement() {
    pendingImageIdRef.current = null
    pendingImageCreateRef.current = { scope: "all", pagePath: "" }
    openImageFilePicker(true)
  }

  function addImageSticker() {
    pendingImageIdRef.current = null
    pendingImageCreateRef.current = { scope: "pages", pagePath: activePagePath }
    if (panelTab !== "sticker") setPanelTab("sticker")
    openImageFilePicker(true)
  }

  function addImageFromToolbar() {
    if (panelTab === "watermark") addImageElement()
    else addImageSticker()
  }

  function replaceSelectedImage() {
    if (!selectedElement || selectedElement.type !== "image") return
    pendingImageCreateRef.current = null
    pendingImageIdRef.current = selectedElement.id
    openImageFilePicker(false)
  }

  function handleFileChange(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? [])
    event.target.value = ""
    if (files.length === 0) {
      pendingImageCreateRef.current = null
      return
    }
    const createRequest = pendingImageCreateRef.current
    if (createRequest) {
      pendingImageCreateRef.current = null
      const selectedFiles = files.slice(0, MAX_IMAGE_BATCH)
      if (files.length > MAX_IMAGE_BATCH) {
        toast.warning(`一次最多添加 ${MAX_IMAGE_BATCH} 张图片，已添加前 ${MAX_IMAGE_BATCH} 张`)
      } else if (selectedFiles.length > 1) {
        toast.success(`已添加 ${selectedFiles.length} 张图片`)
      }
      const previewEntries: Array<[string, string]> = []
      const newElements = selectedFiles.map((file) => {
        const absolutePath = window.desktop.getFilePath(file)
        previewEntries.push([absolutePath, URL.createObjectURL(file)])
        const element = createImageElement(createRequest.scope, createRequest.pagePath)
        element.imagePath = absolutePath
        return element
      })
      registerLocalPreviews(previewEntries)
      setDraft((current) => ({ ...current, elements: [...current.elements, ...newElements] }))
      const lastElement = newElements[newElements.length - 1]
      setSelectedIds(lastElement ? [lastElement.id] : [])
      return
    }
    const file = files[0]
    if (!file) return
    const absolutePath = window.desktop.getFilePath(file)
    registerLocalPreviews([[absolutePath, URL.createObjectURL(file)]])
    const id = pendingImageIdRef.current
    pendingImageIdRef.current = null
    if (!id) return
    updateElement(id, { imagePath: absolutePath })
  }

  async function insertAssetToCanvas(asset: LibraryAsset, point?: { x: number; y: number }) {
    if (!activePagePathRef.current) {
      toast.error("当前没有可编辑的页面")
      return
    }
    try {
      const image = await loadImageFromSrc(mediaUrl(asset.path))
      watermarkImagesRef.current.set(asset.path, image)
      setImageStatus((current) => ({ ...current, [asset.path]: "ok" }))
      if (panelTabRef.current !== "sticker") switchPanelTab("sticker")
      const naturalWidth = image.naturalWidth || asset.width || 100
      const naturalHeight = image.naturalHeight || asset.height || 100
      const element: PdfWatermarkElement = {
        ...createImageElement("pages", activePagePathRef.current),
        imagePath: asset.path,
        sizePercent: computeImageSizePercent(naturalWidth, naturalHeight, canvasWidth, canvasHeight),
      }
      const geometry = getElementGeometry(element, getGeometryContext())
      const anchor = point
        ? { x: point.x - geometry.width / 2, y: point.y - geometry.height / 2 }
        : { x: (canvasWidth - geometry.width) / 2, y: (canvasHeight - geometry.height) / 2 }
      insertPastedElements([element], anchor)
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      toast.error(`添加素材失败：${message}`)
    }
  }

  return {
    fileInputRef,
    addImageElement,
    addImageSticker,
    addImageFromToolbar,
    replaceSelectedImage,
    handleFileChange,
    insertAssetToCanvas,
  }
}
