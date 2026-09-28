/**
 * PDF 导出 Worker 线程：在独立线程运行原生 PDF 1.7 引擎与图像编解码，避免阻塞主进程事件循环。
 * 单次批量导出期间复用同一份 watermarkCache，任务结束或取消后即销毁线程释放内存。
 */

import { parentPort } from "node:worker_threads"
import { generateWorkPdfBuffer } from "./pdf-engine.cjs"
import type { PreparedImageAsset } from "./pdf-image.cjs"
import type { PdfWatermarkSettings, PdfWorkInput } from "./pdf.cjs"

interface PdfWorkerRequest {
  id: number
  type: "generate"
  work: PdfWorkInput
  settings: PdfWatermarkSettings
}

const watermarkCache = new Map<string, PreparedImageAsset>()

if (parentPort) {
  const port = parentPort
  port.on("message", async (message: PdfWorkerRequest) => {
    if (!message || message.type !== "generate") return
    try {
      const buffer = await generateWorkPdfBuffer(message.work, message.settings, { watermarkCache })
      const bytes = new Uint8Array(buffer.buffer, buffer.byteOffset, buffer.byteLength)
      const arrayBuffer =
        bytes.buffer instanceof ArrayBuffer &&
        bytes.byteOffset === 0 &&
        bytes.byteLength === bytes.buffer.byteLength
          ? bytes.buffer
          : Uint8Array.from(bytes).buffer
      const transferable = new Uint8Array(arrayBuffer)
      port.postMessage({ id: message.id, ok: true, buffer: transferable }, [arrayBuffer])
    } catch (error) {
      port.postMessage({
        id: message.id,
        ok: false,
        error: error instanceof Error ? error.message : String(error),
      })
    }
  })
}
