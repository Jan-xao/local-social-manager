/**
 * 缩略图生成 Worker 线程：脱离 Electron 主进程主线程解码与等比缩放图片。
 */

import { parentPort } from "node:worker_threads"
import { generateThumbnailImage } from "./pdf-image.cjs"

interface ThumbnailWorkerRequest {
  id: number
  filePath: string
  requestedWidth: number
}

if (parentPort) {
  const port = parentPort
  port.on("message", async (message: ThumbnailWorkerRequest) => {
    if (!message) return
    try {
      const result = await generateThumbnailImage(message.filePath, message.requestedWidth)
      if (!result) {
        port.postMessage({ id: message.id, ok: true, result: null })
        return
      }
      const arrayBuffer =
        result.data.buffer instanceof ArrayBuffer &&
        result.data.byteOffset === 0 &&
        result.data.byteLength === result.data.buffer.byteLength
          ? result.data.buffer
          : Uint8Array.from(result.data).buffer
      const bytes = new Uint8Array(arrayBuffer)
      port.postMessage(
        { id: message.id, ok: true, result: { data: bytes, contentType: result.contentType } },
        [arrayBuffer],
      )
    } catch (error) {
      port.postMessage({
        id: message.id,
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      })
    }
  })
}
