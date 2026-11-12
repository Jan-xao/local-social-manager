import { useCallback, useEffect, useRef, useState } from "react"

import { mediaUrl } from "@/lib/file-system"
import type { PdfWatermarkElement } from "@/types/desktop"

interface UseEditorImagesOptions {
  open: boolean
  pagePaths: string[]
  pagePathsKey: string
  elements: PdfWatermarkElement[]
}

/**
 * 画布底图与水印图片解码缓存 Hook：
 * - 按绝对路径去重解码并记录加载状态（loading / ok / error）；
 * - 管理本地文件选择的 objectURL 预览地址并在替换或卸载时及时释放。
 */
export function useEditorImages({ open, pagePaths, pagePathsKey, elements }: UseEditorImagesOptions) {
  const [imageVersion, setImageVersion] = useState(0)
  const [imageStatus, setImageStatus] = useState<Record<string, "loading" | "ok" | "error">>({})
  const [localPreviews, setLocalPreviews] = useState<Record<string, string>>({})

  const pagePathsRef = useRef(pagePaths)
  pagePathsRef.current = pagePaths
  const pageImagesRef = useRef<Map<string, HTMLImageElement>>(new Map())
  const watermarkImagesRef = useRef<Map<string, HTMLImageElement>>(new Map())
  const loadingImagePathsRef = useRef<Set<string>>(new Set())
  const localPreviewsRef = useRef<Record<string, string>>({})

  useEffect(() => {
    localPreviewsRef.current = localPreviews
  }, [localPreviews])

  const isOpenRef = useRef(open)
  isOpenRef.current = open
  const mountedRef = useRef(true)
  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      Object.values(localPreviewsRef.current).forEach((url) => URL.revokeObjectURL(url))
    }
  }, [])

  // 弹窗关闭时清理未完成的加载标记，确保下次打开能干净重试
  useEffect(() => {
    if (!open) {
      loadingImagePathsRef.current.clear()
    }
  }, [open])

  /** 登记新的本地预览 ObjectURL，若同一路径已有旧 URL 则先释放避免内存泄漏 */
  const registerLocalPreviews = useCallback((entries: Array<[string, string]>) => {
    if (entries.length === 0) return
    setLocalPreviews((current) => {
      const next = { ...current }
      for (const [filePath, nextUrl] of entries) {
        const previousUrl = next[filePath]
        if (previousUrl && previousUrl !== nextUrl) {
          URL.revokeObjectURL(previousUrl)
        }
        next[filePath] = nextUrl
      }
      return next
    })
  }, [])

  // 各页底图异步解码
  useEffect(() => {
    const currentPagePaths = pagePathsRef.current
    const images = pageImagesRef.current
    for (const path of Array.from(images.keys())) {
      if (!currentPagePaths.includes(path)) images.delete(path)
    }
    let cancelled = false
    for (const path of currentPagePaths) {
      if (!path || images.has(path)) continue
      const image = new Image()
      image.onload = () => {
        if (cancelled) return
        images.set(path, image)
        setImageVersion((value) => value + 1)
      }
      image.onerror = () => {
        if (!cancelled) setImageVersion((value) => value + 1)
      }
      image.src = mediaUrl(path)
    }
    return () => {
      cancelled = true
    }
  }, [pagePathsKey])

  // 水印/贴图图片解码
  useEffect(() => {
    if (!open) return
    const paths = Array.from(
      new Set(elements.filter((element) => element.type === "image" && element.imagePath).map((element) => element.imagePath)),
    )
    for (const imagePath of paths) {
      if (watermarkImagesRef.current.has(imagePath)) {
        setImageStatus((current) => (current[imagePath] === "ok" ? current : { ...current, [imagePath]: "ok" }))
        continue
      }
      if (loadingImagePathsRef.current.has(imagePath)) continue
      loadingImagePathsRef.current.add(imagePath)
      setImageStatus((current) => (current[imagePath] === "loading" ? current : { ...current, [imagePath]: "loading" }))

      const previewUrl = localPreviews[imagePath]
      const fallbackUrl = mediaUrl(imagePath)
      let triedFallback = !previewUrl
      const image = new Image()

      image.onload = () => {
        loadingImagePathsRef.current.delete(imagePath)
        watermarkImagesRef.current.set(imagePath, image)
        if (!mountedRef.current || !isOpenRef.current) return
        setImageStatus((current) => ({ ...current, [imagePath]: "ok" }))
        setImageVersion((value) => value + 1)
      }

      image.onerror = () => {
        // 若本地 blob: 预览 URL 已失效，自动回退到 media:// 协议重试一次
        if (!triedFallback && mountedRef.current && isOpenRef.current) {
          triedFallback = true
          image.src = fallbackUrl
          return
        }
        loadingImagePathsRef.current.delete(imagePath)
        if (!mountedRef.current || !isOpenRef.current) return
        setImageStatus((current) => ({ ...current, [imagePath]: "error" }))
        setImageVersion((value) => value + 1)
      }

      image.src = previewUrl ?? fallbackUrl
    }
  }, [open, elements, localPreviews])

  return {
    imageVersion,
    setImageVersion,
    imageStatus,
    setImageStatus,
    localPreviews,
    setLocalPreviews,
    registerLocalPreviews,
    pageImagesRef,
    watermarkImagesRef,
  }
}
