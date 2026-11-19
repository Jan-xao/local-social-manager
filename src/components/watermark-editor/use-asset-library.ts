import { normalizeTag, normalizeTagList } from "../../../electron/asset-utils.cjs"
import {
  createElement,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent as ReactDragEvent,
} from "react"
import { FolderOpen } from "lucide-react"
import { toast } from "sonner"

import { mediaUrl, recordLibraryEvent } from "@/lib/file-system"
import type {
  AssetImportResult,
  AssetMetaPatch,
  AssetProgress,
  LibraryAsset,
  PdfWatermarkElement,
} from "@/types/desktop"
import {
  ASSET_DRAG_MIME,
  MAX_UPLOAD_TAGS,
  UPLOAD_IMAGE_EXTENSION_PATTERN,
} from "./constants"
import { extensionFromMime } from "./math"
import type { RailView, UploadPendingItem } from "./types"
import { blobToDataUrl } from "./utils"

interface UseAssetLibraryOptions {
  open: boolean
  railView: RailView
  libraryRoot?: string
  elements: PdfWatermarkElement[]
  selectedIds: string[]
  canvasWidth: number
  canvasHeight: number
  clientToCanvasPoint: (clientX: number, clientY: number) => { x: number; y: number }
  onInsertAsset: (asset: LibraryAsset, point?: { x: number; y: number }) => Promise<void> | void
}

/**
 * 资产库独立状态与操作 Hook：
 * 负责列表懒加载、搜索筛选排序、上传队列（拖拽/粘贴/链接/选图）、重命名、删除与批量管理。
 */
export function useAssetLibrary({
  open,
  railView,
  libraryRoot,
  elements,
  selectedIds,
  canvasWidth,
  canvasHeight,
  clientToCanvasPoint,
  onInsertAsset,
}: UseAssetLibraryOptions) {
  // —— 资产库状态（跨作品复用的图片素材）——
  const [assets, setAssets] = useState<LibraryAsset[]>([])
  const [assetsLoading, setAssetsLoading] = useState(false)
  const [assetsLoaded, setAssetsLoaded] = useState(false)
  const [assetsError, setAssetsError] = useState<string | null>(null)
  const [assetBusy, setAssetBusy] = useState(false)
  const [assetQuery, setAssetQuery] = useState("")
  const [assetCategoryFilter, setAssetCategoryFilter] = useState("")
  const [assetTagFilter, setAssetTagFilter] = useState("")
  const [assetSort, setAssetSort] = useState<"newest" | "oldest" | "name">("newest")
  const [assetFilterOpen, setAssetFilterOpen] = useState(false)
  const [assetRenamingId, setAssetRenamingId] = useState<string | null>(null)
  const [assetRenameValue, setAssetRenameValue] = useState("")
  const assetRenameCancelRef = useRef(false)
  const [assetDeleteTarget, setAssetDeleteTarget] = useState<LibraryAsset | null>(null)
  const assetsRootRef = useRef<string | undefined>(undefined)

  // —— 资产库批量操作 ——
  const [selectedAssetIds, setSelectedAssetIds] = useState<Set<string>>(new Set())
  const [assetPage, setAssetPage] = useState(1)
  const [assetPageSize, setAssetPageSize] = useState(9)
  const [assetPageInput, setAssetPageInput] = useState<string | null>(null)
  const [assetCategoryOpen, setAssetCategoryOpen] = useState(false)
  const [assetCategoryValue, setAssetCategoryValue] = useState("")
  const [assetTagOpen, setAssetTagOpen] = useState(false)
  const [assetTagMode, setAssetTagMode] = useState<"add" | "remove" | "replace">("add")
  const [assetTagInput, setAssetTagInput] = useState("")
  const [assetBatchDeleteOpen, setAssetBatchDeleteOpen] = useState(false)
  const [assetExportOpen, setAssetExportOpen] = useState(false)
  const [assetBatchBusy, setAssetBatchBusy] = useState(false)
  const [assetProgress, setAssetProgress] = useState<AssetProgress | null>(null)

  // —— 上传素材弹窗（拖拽 / 粘贴 / 链接 / 从文件夹选择 + 统一选标签）——
  const [assetUploadOpen, setAssetUploadOpen] = useState(false)
  const [uploadItems, setUploadItems] = useState<UploadPendingItem[]>([])
  const [uploadTags, setUploadTags] = useState<string[]>([])
  const [uploadTagInput, setUploadTagInput] = useState("")
  const [uploadUrlValue, setUploadUrlValue] = useState("")
  const [uploadDragging, setUploadDragging] = useState(false)
  const [uploadBusy, setUploadBusy] = useState(false)
  const [uploadProgressText, setUploadProgressText] = useState("")
  const uploadDragDepthRef = useRef(0)

  // 资产搜索 + 筛选 + 排序：搜索匹配名称 / 分类 / 标签
  const assetFiltered = useMemo(() => {
    const keyword = assetQuery.trim().toLowerCase()
    let list = assets.filter((asset) => {
      if (assetCategoryFilter === "__uncategorized__") {
        if (asset.category) return false
      } else if (assetCategoryFilter && asset.category !== assetCategoryFilter) {
        return false
      }
      if (assetTagFilter && !(asset.tags || []).includes(assetTagFilter)) return false
      if (!keyword) return true
      return (
        asset.name.toLowerCase().includes(keyword) ||
        (asset.category || "").toLowerCase().includes(keyword) ||
        (asset.tags || []).some((tag) => tag.toLowerCase().includes(keyword))
      )
    })
    list = [...list]
    if (assetSort === "oldest") list.sort((left, right) => left.createdAt - right.createdAt)
    else if (assetSort === "name") list.sort((left, right) => left.name.localeCompare(right.name, "zh-CN"))
    else list.sort((left, right) => right.createdAt - left.createdAt)
    return list
  }, [assets, assetQuery, assetCategoryFilter, assetTagFilter, assetSort])

  const assetPageCount = Math.max(1, Math.ceil(assetFiltered.length / assetPageSize))
  const assetPageItems = useMemo(
    () => assetFiltered.slice((assetPage - 1) * assetPageSize, assetPage * assetPageSize),
    [assetFiltered, assetPage, assetPageSize],
  )
  const assetCategories = useMemo(
    () => Array.from(new Set(assets.map((asset) => asset.category).filter(Boolean))),
    [assets],
  )
  const assetAllTags = useMemo(
    () => Array.from(new Set(assets.flatMap((asset) => asset.tags ?? []))),
    [assets],
  )
  const selectedAssets = useMemo(
    () => assets.filter((asset) => selectedAssetIds.has(asset.id)),
    [assets, selectedAssetIds],
  )
  const allFilteredSelected =
    assetFiltered.length > 0 && assetFiltered.every((asset) => selectedAssetIds.has(asset.id))
  const hasActiveAssetFilter = Boolean(
    assetQuery.trim() || assetCategoryFilter || assetTagFilter || assetSort !== "newest",
  )
  const activeAssetFilterCount =
    (assetCategoryFilter ? 1 : 0) + (assetTagFilter ? 1 : 0) + (assetSort !== "newest" ? 1 : 0)

  // 搜索 / 筛选 / 排序 / 每页数量变化：回到第一页
  useEffect(() => {
    setAssetPage(1)
  }, [assetQuery, assetCategoryFilter, assetTagFilter, assetSort, assetPageSize])

  // 分类或标签被批量修改后，原筛选值可能已不存在：自动回到「全部」
  useEffect(() => {
    if (
      assetCategoryFilter &&
      assetCategoryFilter !== "__uncategorized__" &&
      !assetCategories.includes(assetCategoryFilter)
    ) {
      setAssetCategoryFilter("")
    }
  }, [assetCategories, assetCategoryFilter])
  useEffect(() => {
    if (assetTagFilter && !assetAllTags.includes(assetTagFilter)) setAssetTagFilter("")
  }, [assetAllTags, assetTagFilter])

  function resetAssetFilters() {
    setAssetQuery("")
    setAssetCategoryFilter("")
    setAssetTagFilter("")
    setAssetSort("newest")
    setAssetPage(1)
  }

  // 删除后当前页可能超出范围：自动回到最后一页
  useEffect(() => {
    if (assetPage > assetPageCount) setAssetPage(assetPageCount)
  }, [assetPage, assetPageCount])

  // 订阅批量操作进度（删除条目数 / 导出字节数）
  useEffect(() => {
    const unsubscribe = window.desktop?.assets?.onProgress?.((progress) => setAssetProgress(progress))
    return () => unsubscribe?.()
  }, [])

  const collectClipboardImagesRef = useRef<(data: DataTransfer) => Promise<number>>(async () => 0)

  // 上传弹窗内的粘贴：⌘/Ctrl + V 直接把剪贴板图片加入待上传队列
  useEffect(() => {
    if (!assetUploadOpen) return

    function handleUploadPaste(event: ClipboardEvent) {
      const target = event.target as HTMLElement | null
      const tag = target?.tagName?.toLowerCase()
      if (tag === "input" || tag === "textarea" || target?.isContentEditable) return
      const data = event.clipboardData
      if (!data) return
      event.preventDefault()
      void collectClipboardImagesRef.current(data)
        .then((count) => {
          if (count === 0) toast.error("剪贴板中没有可添加的图片")
        })
        .catch((error) => reportAssetError("粘贴图片", error))
    }

    window.addEventListener("paste", handleUploadPaste)
    return () => window.removeEventListener("paste", handleUploadPaste)
  }, [assetUploadOpen])

  // 资产库懒加载：弹窗打开且切到「资产库」面板时才读取磁盘列表
  useEffect(() => {
    if (!open) {
      setAssetsLoaded(false)
      setAssetsError(null)
      return
    }
    if (assetsRootRef.current !== libraryRoot) {
      assetsRootRef.current = libraryRoot
      setAssets([])
      setAssetsLoaded(false)
      setAssetsError(null)
      setSelectedAssetIds(new Set())
      setAssetPage(1)
      return
    }
    if (!libraryRoot) {
      setAssetsLoaded(true)
      setAssetsError("请先打开作品库；资产库会保存在作品库的 data/assets 中")
      return
    }
    if (railView !== "assets" || assetsLoaded || assetsLoading || assetsError) return
    const api = window.desktop?.assets
    if (!api) {
      setAssetsLoaded(true)
      setAssetsError("当前运行的主进程版本过旧，请重启应用后重试")
      return
    }
    setAssetsLoading(true)
    api
      .list(libraryRoot)
      .then((items) => {
        setAssets(items)
        setAssetsLoaded(true)
        setAssetsError(null)
      })
      .catch((error) => {
        const message = error instanceof Error ? error.message : String(error)
        console.warn("[assets] 读取资产库失败：", error)
        setAssetsLoaded(true)
        setAssetsError(message)
        toast.error(`资产库加载失败：${message}`)
      })
      .finally(() => setAssetsLoading(false))
  }, [open, railView, assetsLoaded, assetsLoading, assetsError, libraryRoot])

  function retryAssetsLoad() {
    setAssetsLoaded(false)
    setAssetsError(null)
  }

  function reportAssetError(action: string, error: unknown) {
    console.error(`[assets] ${action}失败：`, error)
    toast.error(`${action}失败：${error instanceof Error ? error.message : String(error)}`)
  }

  function assetApiReady() {
    if (!libraryRoot) {
      toast.error("请先打开作品库后再使用资产库")
      return false
    }
    if (window.desktop?.assets && typeof window.desktop.assets.importFiles === "function") return true
    toast.error("当前运行的主进程版本过旧，请重启应用后重试")
    return false
  }

  async function runAssetImport(
    action: string,
    task: () => Promise<AssetImportResult>,
    success: (result: AssetImportResult) => string,
  ) {
    if (!assetApiReady()) return false
    setAssetBusy(true)
    try {
      const result = await task()
      setAssets(result.assets)
      setAssetsLoaded(true)
      if (result.added > 0) toast.success(success(result))
      else if (result.skipped > 0) toast.info("没有新增资产（可能是重复图片或格式不支持）")
      void recordLibraryEvent(libraryRoot, "asset.import", {
        source: action,
        added: result.added,
        skipped: result.skipped,
      })
      return true
    } catch (error) {
      reportAssetError(action, error)
      return false
    } finally {
      setAssetBusy(false)
    }
  }

  function openAssetUpload() {
    resetUploadDraft()
    setAssetUploadOpen(true)
  }

  function resetUploadDraft() {
    setUploadItems([])
    setUploadTags([])
    setUploadTagInput("")
    setUploadUrlValue("")
    setUploadDragging(false)
    setUploadProgressText("")
    uploadDragDepthRef.current = 0
  }

  function appendUploadFiles(paths: string[]) {
    const validPaths = paths.filter((filePath) => UPLOAD_IMAGE_EXTENSION_PATTERN.test(filePath))
    const ignoredCount = paths.length - validPaths.length
    setUploadItems((current) => {
      const next = [...current]
      for (const filePath of validPaths) {
        const key = `file:${filePath}`
        if (next.some((item) => item.key === key)) continue
        next.push({
          key,
          kind: "file",
          value: filePath,
          name: filePath.split(/[\\/]/).pop()?.replace(/\.[^.]+$/, "") || "本地图片",
          preview: mediaUrl(filePath),
        })
      }
      return next
    })
    if (ignoredCount > 0) toast.info(`已忽略 ${ignoredCount} 个非图片文件`)
  }

  async function pickUploadImages() {
    if (uploadBusy) return
    if (typeof window.desktop?.pickImageFiles !== "function") {
      toast.error("当前运行的主进程版本过旧，请重启应用后重试")
      return
    }
    try {
      const paths = await window.desktop.pickImageFiles()
      appendUploadFiles(paths)
    } catch (error) {
      reportAssetError("选择图片", error)
    }
  }

  async function appendPastedDataUrl(dataUrl: string, mime: string) {
    if (typeof window.desktop?.savePastedImage !== "function") {
      throw new Error("当前运行的主进程版本过旧，请重启应用后重试")
    }
    const savedPath = await window.desktop.savePastedImage(dataUrl, extensionFromMime(mime))
    if (!savedPath) throw new Error("保存粘贴图片失败")
    appendUploadFiles([savedPath])
  }

  async function collectClipboardImages(data: DataTransfer): Promise<number> {
    let count = 0
    for (const item of Array.from(data.items ?? [])) {
      if (item.kind !== "file" || !item.type.startsWith("image/")) continue
      const file = item.getAsFile()
      if (!file) continue
      const filePath = window.desktop?.getFilePath?.(file) || ""
      if (filePath) appendUploadFiles([filePath])
      else await appendPastedDataUrl(await blobToDataUrl(file), file.type)
      count += 1
    }
    if (count === 0) {
      const html = data.getData("text/html")
      const match = html ? /<img[^>]+src="(data:image\/[a-z0-9+.-]+;base64,[^"]+)"/i.exec(html) : null
      if (match) {
        await appendPastedDataUrl(match[1], match[1].slice(5).split(";")[0])
        count += 1
      }
    }
    return count
  }
  collectClipboardImagesRef.current = collectClipboardImages

  async function pasteImagesFromSystemClipboard() {
    if (typeof navigator.clipboard?.read !== "function") {
      toast.error("当前环境无法读取剪贴板，请直接按 ⌘/Ctrl + V 粘贴")
      return
    }
    try {
      const clipboardItems = await navigator.clipboard.read()
      let count = 0
      for (const item of clipboardItems) {
        const imageType = item.types.find((type) => type.startsWith("image/"))
        if (!imageType) continue
        const blob = await item.getType(imageType)
        await appendPastedDataUrl(await blobToDataUrl(blob), imageType)
        count += 1
      }
      if (count === 0) toast.error("剪贴板中没有可添加的图片")
    } catch (error) {
      console.warn("[assets] 读取剪贴板失败：", error)
      toast.error("读取剪贴板失败，请直接按 ⌘/Ctrl + V 粘贴")
    }
  }

  function appendUploadUrl() {
    const url = uploadUrlValue.trim()
    if (!url) {
      toast.error("请先填写图片链接")
      return
    }
    if (!/^https?:\/\//i.test(url)) {
      toast.error("仅支持 http / https 图片链接")
      return
    }
    const key = `url:${url}`
    if (uploadItems.some((item) => item.key === key)) {
      toast.info("该链接已在待添加列表中")
      return
    }
    setUploadItems((current) => [
      ...current,
      {
        key,
        kind: "url",
        value: url,
        name: decodeURIComponent(url.split("/").pop() || "") || "网络图片",
        preview: url,
      },
    ])
    setUploadUrlValue("")
  }

  function removeUploadItem(key: string) {
    setUploadItems((current) => current.filter((item) => item.key !== key))
  }

  function toggleUploadTag(raw: string) {
    const tag = normalizeTag(raw)
    if (!tag) return
    if (uploadTags.includes(tag)) {
      setUploadTags(uploadTags.filter((item) => item !== tag))
      return
    }
    if (uploadTags.length >= MAX_UPLOAD_TAGS) {
      toast.info(`最多选择 ${MAX_UPLOAD_TAGS} 个标签`)
      return
    }
    setUploadTags([...uploadTags, tag])
  }

  function commitUploadTagInput() {
    const parts = uploadTagInput
      .split(/[,，\s]+/)
      .map(normalizeTag)
      .filter(Boolean)
    if (parts.length === 0) return
    const next = [...uploadTags]
    for (const tag of parts) {
      if (next.includes(tag)) continue
      if (next.length >= MAX_UPLOAD_TAGS) {
        toast.info(`最多选择 ${MAX_UPLOAD_TAGS} 个标签`)
        break
      }
      next.push(tag)
    }
    setUploadTags(next)
    setUploadTagInput("")
  }

  function handleUploadDragEnter(event: ReactDragEvent<HTMLDivElement>) {
    event.preventDefault()
    event.stopPropagation()
    uploadDragDepthRef.current += 1
    setUploadDragging(true)
  }

  function handleUploadDragOver(event: ReactDragEvent<HTMLDivElement>) {
    event.preventDefault()
    event.stopPropagation()
    event.dataTransfer.dropEffect = "copy"
  }

  function handleUploadDragLeave(event: ReactDragEvent<HTMLDivElement>) {
    event.preventDefault()
    event.stopPropagation()
    uploadDragDepthRef.current = Math.max(0, uploadDragDepthRef.current - 1)
    if (uploadDragDepthRef.current === 0) setUploadDragging(false)
  }

  function handleUploadDrop(event: ReactDragEvent<HTMLDivElement>) {
    event.preventDefault()
    event.stopPropagation()
    uploadDragDepthRef.current = 0
    setUploadDragging(false)
    const files = Array.from(event.dataTransfer.files ?? [])
    if (files.length === 0) {
      toast.error("没有识别到可添加的图片文件")
      return
    }
    const paths = files
      .map((file) => window.desktop?.getFilePath?.(file) || "")
      .filter((filePath) => Boolean(filePath))
    if (paths.length === 0) {
      toast.error("无法读取拖入文件的路径，请点击「从文件夹选择」")
      return
    }
    appendUploadFiles(paths)
  }

  async function submitAssetUpload() {
    if (!assetApiReady()) return
    if (uploadItems.length === 0) {
      toast.error("请先添加要上传的图片")
      return
    }
    const filePaths = uploadItems.filter((item) => item.kind === "file").map((item) => item.value)
    const urls = uploadItems.filter((item) => item.kind === "url").map((item) => item.value)
    const tags = normalizeTagList([...uploadTags, ...uploadTagInput.split(/[,，\s]+/)])

    setUploadBusy(true)
    setUploadProgressText("正在导入…")
    let knownIds = new Set(assets.map((asset) => asset.id))
    try {
      const beforeAssets = await window.desktop.assets.list(libraryRoot!)
      knownIds = new Set(beforeAssets.map((asset) => asset.id))
    } catch {
      // 读取失败时退回内存快照，不阻断上传主流程
    }
    const addedIds = new Set<string>()
    let added = 0
    let skipped = 0
    let failed = 0
    let latestAssets: LibraryAsset[] | null = null

    try {
      if (filePaths.length > 0) {
        const result = await window.desktop.assets.importFiles(libraryRoot!, filePaths)
        latestAssets = result.assets
        added += result.added
        skipped += result.skipped
        for (const asset of result.assets) {
          if (!knownIds.has(asset.id)) addedIds.add(asset.id)
        }
      }

      for (let index = 0; index < urls.length; index += 1) {
        setUploadProgressText(`正在下载第 ${index + 1} / ${urls.length} 个链接…`)
        try {
          const result = await window.desktop.assets.importFromUrl(libraryRoot!, urls[index])
          latestAssets = result.assets
          added += result.added
          skipped += result.skipped
          for (const asset of result.assets) {
            if (!knownIds.has(asset.id)) addedIds.add(asset.id)
          }
        } catch (error) {
          failed += 1
          console.error("[assets] 链接导入失败：", urls[index], error)
        }
      }

      if (latestAssets) {
        setAssets(latestAssets)
        setAssetsLoaded(true)
      }

      if (tags.length > 0 && addedIds.size > 0) {
        setUploadProgressText("正在写入标签…")
        const meta = await window.desktop.assets.updateMeta(libraryRoot!, [...addedIds], { addTags: tags })
        setAssets(meta.assets)
      }

      if (added > 0) {
        toast.success(`已添加 ${added} 张图片${tags.length > 0 ? `，标签：${tags.join("、")}` : ""}`)
      }
      if (skipped > 0) toast.info(`${skipped} 张图片重复或格式不支持，已跳过`)
      if (failed > 0) toast.error(`${failed} 个链接导入失败，请检查链接是否可直接访问`)
      if (added === 0 && skipped === 0 && failed === 0) toast.info("没有新增图片")

      void recordLibraryEvent(libraryRoot, "asset.import", {
        source: "上传素材弹窗",
        added,
        skipped,
        failed,
        tags: tags.length,
      })

      if (failed === 0 || added > 0) {
        setAssetUploadOpen(false)
        resetUploadDraft()
      }
    } catch (error) {
      reportAssetError("上传素材", error)
    } finally {
      setUploadBusy(false)
      setUploadProgressText("")
    }
  }

  function selectedImagePaths() {
    const ids = new Set(selectedIds)
    return Array.from(
      new Set(
        elements
          .filter((element) => ids.has(element.id) && element.type === "image" && element.imagePath)
          .map((element) => element.imagePath),
      ),
    )
  }

  async function collectSelectedImages() {
    const paths = selectedImagePaths()
    if (paths.length === 0) {
      toast.info("请先在画布上选中图片元素")
      return
    }
    await runAssetImport(
      "收藏选中图片",
      () => window.desktop.assets.importFiles(libraryRoot!, paths),
      (result) => `已收藏 ${result.added} 张图片`,
    )
  }

  function handleCanvasAssetDragOver(event: ReactDragEvent<HTMLCanvasElement>) {
    if (!Array.from(event.dataTransfer.types).includes(ASSET_DRAG_MIME)) return
    event.preventDefault()
    event.dataTransfer.dropEffect = "copy"
  }

  function handleCanvasAssetDrop(event: ReactDragEvent<HTMLCanvasElement>) {
    const assetId = event.dataTransfer.getData(ASSET_DRAG_MIME)
    if (!assetId) return
    event.preventDefault()
    const asset = assets.find((item) => item.id === assetId)
    if (!asset) return
    const point = clientToCanvasPoint(event.clientX, event.clientY)
    if (point.x < 0 || point.y < 0 || point.x > canvasWidth || point.y > canvasHeight) return
    void onInsertAsset(asset, point)
  }

  function startAssetRename(asset: LibraryAsset) {
    assetRenameCancelRef.current = false
    setAssetRenamingId(asset.id)
    setAssetRenameValue(asset.name)
  }

  async function commitAssetRename() {
    const id = assetRenamingId
    if (!id) return
    if (assetRenameCancelRef.current) {
      assetRenameCancelRef.current = false
      setAssetRenamingId(null)
      return
    }
    const name = assetRenameValue.trim()
    setAssetRenamingId(null)
    const current = assets.find((item) => item.id === id)
    if (!name || current?.name === name) return
    try {
      const items = await window.desktop.assets.rename(libraryRoot!, id, name)
      setAssets(items)
    } catch (error) {
      reportAssetError("重命名", error)
    }
  }

  async function confirmDeleteAsset() {
    const target = assetDeleteTarget
    setAssetDeleteTarget(null)
    if (!target) return
    setAssetBusy(true)
    try {
      const items = await window.desktop.assets.remove(libraryRoot!, target.id)
      setAssets(items)
      setSelectedAssetIds((previous) => {
        const next = new Set(previous)
        next.delete(target.id)
        return next
      })
      toast.success("已删除资产")
      void recordLibraryEvent(libraryRoot, "asset.delete", { name: target.name })
    } catch (error) {
      reportAssetError("删除资产", error)
    } finally {
      setAssetBusy(false)
    }
  }

  async function revealAssetInFolder(asset: LibraryAsset) {
    try {
      await window.desktop.assets.reveal(libraryRoot!, asset.id)
    } catch (error) {
      reportAssetError("打开资产位置", error)
    }
  }

  function commitAssetPageInput() {
    if (assetPageInput === null) return
    const value = Number.parseInt(assetPageInput, 10)
    if (Number.isFinite(value)) setAssetPage(Math.min(assetPageCount, Math.max(1, value)))
    setAssetPageInput(null)
  }

  function toggleAssetSelected(id: string) {
    setSelectedAssetIds((previous) => {
      const next = new Set(previous)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  }

  function toggleSelectAllFiltered() {
    const shouldSelect = !allFilteredSelected
    setSelectedAssetIds((previous) => {
      const next = new Set(previous)
      for (const asset of assetFiltered) {
        if (shouldSelect) next.add(asset.id)
        else next.delete(asset.id)
      }
      return next
    })
  }

  async function applyAssetMeta(patch: AssetMetaPatch, successMessage: (count: number) => string) {
    if (!assetApiReady()) return false
    if (selectedAssets.length === 0) {
      toast.info("请先勾选资产")
      return false
    }
    setAssetBatchBusy(true)
    try {
      const result = await window.desktop.assets.updateMeta(libraryRoot!, [...selectedAssetIds], patch)
      setAssets(result.assets)
      toast.success(successMessage(result.updated))
      const tagMode = patch.setTags ? "replace" : patch.removeTags ? "remove" : patch.addTags ? "add" : undefined
      void recordLibraryEvent(libraryRoot, "asset.update", {
        count: result.updated,
        category: patch.category,
        tagMode,
      })
      return true
    } catch (error) {
      reportAssetError("批量修改资产", error)
      return false
    } finally {
      setAssetBatchBusy(false)
    }
  }

  async function submitAssetCategory() {
    const category = assetCategoryValue.trim()
    const ok = await applyAssetMeta(
      { category },
      (count) => (category ? `已把 ${count} 个资产移动到「${category}」` : `已把 ${count} 个资产移回未分类`),
    )
    if (ok) {
      setAssetCategoryOpen(false)
      setAssetCategoryValue("")
    }
  }

  async function submitAssetTags() {
    const tags = assetTagInput
      .split(/[,，\s]+/)
      .map((tag) => tag.trim())
      .filter(Boolean)
    if (tags.length === 0) {
      toast.error("请输入至少一个标签")
      return
    }
    const patch: AssetMetaPatch =
      assetTagMode === "add" ? { addTags: tags } : assetTagMode === "remove" ? { removeTags: tags } : { setTags: tags }
    const modeLabel = assetTagMode === "add" ? "添加标签" : assetTagMode === "remove" ? "移除标签" : "替换标签"
    const ok = await applyAssetMeta(patch, (count) => `已为 ${count} 个资产${modeLabel}`)
    if (ok) {
      setAssetTagOpen(false)
      setAssetTagInput("")
    }
  }

  async function confirmBatchDeleteAssets() {
    setAssetBatchDeleteOpen(false)
    if (!assetApiReady()) return
    if (selectedAssets.length === 0) return
    const ids = [...selectedAssetIds]
    setAssetBatchBusy(true)
    setAssetProgress({ kind: "delete", processed: 0, total: ids.length })
    try {
      const result = await window.desktop.assets.removeMany(libraryRoot!, ids)
      setAssets(result.assets)
      setSelectedAssetIds(new Set())
      if (result.failed.length > 0) {
        toast.error(`已删除 ${result.deleted} 个，${result.failed.length} 个失败`, {
          description: result.failed.slice(0, 5).map((item) => item.name).join("、"),
          duration: 8000,
        })
      } else {
        toast.success(`已删除 ${result.deleted} 个资产`)
      }
      void recordLibraryEvent(libraryRoot, "asset.delete", {
        count: result.deleted,
        failed: result.failed.length,
      })
    } catch (error) {
      reportAssetError("批量删除", error)
    } finally {
      setAssetBatchBusy(false)
      setAssetProgress(null)
    }
  }

  async function confirmBatchExportAssets() {
    setAssetExportOpen(false)
    if (!assetApiReady()) return
    if (selectedAssets.length === 0) return
    setAssetBatchBusy(true)
    setAssetProgress({ kind: "export", processed: 0, total: 0 })
    try {
      const result = await window.desktop.assets.exportAssets(libraryRoot!, [...selectedAssetIds])
      if (!result) return
      if (result.failed.length > 0) {
        toast.error(`已导出 ${result.exported} 个，${result.failed.length} 个失败`, {
          description: result.failed.slice(0, 5).map((item) => item.name).join("、"),
          duration: 8000,
        })
      } else {
        toast.success(`已导出 ${result.exported} 个资产`, {
          description: result.directory,
          duration: 8000,
          action: {
            label: createElement(
              "span",
              { className: "flex items-center", title: "在文件夹中显示" },
              createElement(FolderOpen, { className: "size-4" }),
              createElement("span", { className: "sr-only" }, "在文件夹中显示"),
            ),
            onClick: () => void window.desktop.revealInFolder(result.directory),
          },
        })
      }
      void recordLibraryEvent(libraryRoot, "asset.export", {
        count: result.exported,
        failed: result.failed.length,
      })
    } catch (error) {
      reportAssetError("批量导出", error)
    } finally {
      setAssetBatchBusy(false)
      setAssetProgress(null)
    }
  }

  return {
    assets,
    assetsLoading,
    assetsError,
    assetBusy,
    assetQuery,
    setAssetQuery,
    assetCategoryFilter,
    setAssetCategoryFilter,
    assetTagFilter,
    setAssetTagFilter,
    assetSort,
    setAssetSort,
    assetFilterOpen,
    setAssetFilterOpen,
    assetRenamingId,
    setAssetRenamingId,
    assetRenameValue,
    setAssetRenameValue,
    assetRenameCancelRef,
    assetDeleteTarget,
    setAssetDeleteTarget,
    selectedAssetIds,
    setSelectedAssetIds,
    assetPage,
    setAssetPage,
    assetPageSize,
    setAssetPageSize,
    assetPageInput,
    setAssetPageInput,
    assetCategoryOpen,
    setAssetCategoryOpen,
    assetCategoryValue,
    setAssetCategoryValue,
    assetTagOpen,
    setAssetTagOpen,
    assetTagMode,
    setAssetTagMode,
    assetTagInput,
    setAssetTagInput,
    assetBatchDeleteOpen,
    setAssetBatchDeleteOpen,
    assetExportOpen,
    setAssetExportOpen,
    assetBatchBusy,
    assetProgress,
    assetUploadOpen,
    setAssetUploadOpen,
    uploadItems,
    uploadTags,
    uploadTagInput,
    setUploadTagInput,
    uploadUrlValue,
    setUploadUrlValue,
    uploadDragging,
    uploadBusy,
    uploadProgressText,
    assetFiltered,
    assetPageCount,
    assetPageItems,
    assetCategories,
    assetAllTags,
    selectedAssets,
    allFilteredSelected,
    hasActiveAssetFilter,
    activeAssetFilterCount,
    resetAssetFilters,
    retryAssetsLoad,
    openAssetUpload,
    resetUploadDraft,
    pickUploadImages,
    pasteImagesFromSystemClipboard,
    appendUploadUrl,
    removeUploadItem,
    toggleUploadTag,
    commitUploadTagInput,
    handleUploadDragEnter,
    handleUploadDragOver,
    handleUploadDragLeave,
    handleUploadDrop,
    submitAssetUpload,
    selectedImagePaths,
    collectSelectedImages,
    insertAssetToCanvas: (asset: LibraryAsset, point?: { x: number; y: number }) => onInsertAsset(asset, point),
    handleCanvasAssetDragOver,
    handleCanvasAssetDrop,
    startAssetRename,
    commitAssetRename,
    confirmDeleteAsset,
    revealAssetInFolder,
    commitAssetPageInput,
    toggleAssetSelected,
    toggleSelectAllFiltered,
    submitAssetCategory,
    submitAssetTags,
    confirmBatchDeleteAssets,
    confirmBatchExportAssets,
  }
}

export type UseAssetLibraryReturn = ReturnType<typeof useAssetLibrary>
