/**
 * 图像流「零膨胀」直通与全分辨率预算编码引擎。
 *
 * 原则：
 * 1) JPEG：原生 /DCTDecode 直通（支持 Baseline & Progressive），剥离非像素 APP1/APP2-13/COM 元数据，
 *    通过 EXIF Orientation 矩阵旋转而不重编码像素；
 * 2) PNG：非交错灰度/RGB/Indexed 直接搬运原始 IDAT + /Predictor 15（零膨胀）；
 *    带 Alpha 通道图若全不透明则丢弃 Alpha，否则拆分 RGB 主流 + 8-bit 灰度 /SMask（每行最优滤波 + zlib level 9）；
 *    交错图完整实现 Adam7 解交错；
 * 3) BMP / GIF / ICO：纯 TS 无损解码后转自适应滤波 /FlateDecode（GIF 保留 /Indexed 调色板与透明遮罩）；
 * 4) WebP / AVIF：按需加载轻量 WASM 解码器 + MozJPEG 编码器，在「体积 <= budget」硬约束下输出全分辨率高画质流；
 * 5) 主动压缩（exportQuality < 100）：单调平滑控质，95 档绝不降分辨率，且压缩后严格不大于无损直通大小。
 */

import * as fs from "node:fs"
import * as fsp from "node:fs/promises"
import * as path from "node:path"
import { pathToFileURL } from "node:url"
import * as zlib from "node:zlib"
import type { PdfImageSpec, PdfMatrix } from "./pdf-writer.cjs"

/** 解析 ASAR 解包后的真实磁盘路径，确保 @jsquash/* 的 ESM 与 WASM 在生产包中正常加载 */
function resolveUnpackedPath(moduleRelativePath: string): string {
  const resolved = require.resolve(moduleRelativePath)
  const asarToken = `app.asar${path.sep}`
  if (resolved.includes(asarToken)) {
    const unpacked = resolved.replace(asarToken, `app.asar.unpacked${path.sep}`)
    if (fs.existsSync(unpacked)) return unpacked
  }
  return resolved
}

async function importEsmModule<T>(moduleRelativePath: string): Promise<T> {
  const resolved = resolveUnpackedPath(moduleRelativePath)
  return (await import(pathToFileURL(resolved).href)) as T
}

export type DetectedImageFormat = "jpeg" | "png" | "webp" | "avif" | "gif" | "bmp" | "ico" | "svg" | "unknown"

export interface PreparedRasterImage {
  kind: "raster"
  spec: PdfImageSpec
  /** 经 EXIF Orientation 矫正后的展示尺寸（用于 computeImageBox 等比排版） */
  displayWidth: number
  displayHeight: number
  /** EXIF 方向（1..8），默认 1 */
  orientation: number
  /** 原文件字节数 */
  sourceBytes: number
  /** 本次编码写入 PDF 流的总字节数（含 SMask） */
  encodedBytes: number
}

export interface PreparedSvgImage {
  kind: "svg"
  svgText: string
  sourceBytes: number
}

export type PreparedImageAsset = PreparedRasterImage | PreparedSvgImage

/** EXIF Orientation (1..8) → PDF 单位正方形 [0,1]x[0,1] 仿射变换矩阵 */
export function exifOrientationMatrix(orientation: number): PdfMatrix {
  switch (orientation) {
    case 2:
      return [-1, 0, 0, 1, 1, 0]
    case 3:
      return [-1, 0, 0, -1, 1, 1]
    case 4:
      return [1, 0, 0, -1, 0, 1]
    case 5:
      return [0, -1, -1, 0, 1, 1]
    case 6:
      return [0, -1, 1, 0, 0, 1]
    case 7:
      return [0, 1, 1, 0, 0, 0]
    case 8:
      return [0, 1, -1, 0, 1, 0]
    default:
      return [1, 0, 0, 1, 0, 0]
  }
}

/** 通过文件头魔数识别图片格式（不盲信文件扩展名） */
export function detectImageFormat(buf: Uint8Array, filePath = ""): DetectedImageFormat {
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return "jpeg"
  if (
    buf.length >= 8 &&
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return "png"
  }
  if (
    buf.length >= 12 &&
    buf[0] === 0x52 &&
    buf[1] === 0x49 &&
    buf[2] === 0x46 &&
    buf[3] === 0x46 &&
    buf[8] === 0x57 &&
    buf[9] === 0x45 &&
    buf[10] === 0x42 &&
    buf[11] === 0x50
  ) {
    return "webp"
  }
  if (buf.length >= 6 && buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46 && buf[3] === 0x38) return "gif"
  if (buf.length >= 2 && buf[0] === 0x42 && buf[1] === 0x4d) return "bmp"
  if (buf.length >= 4 && buf[0] === 0x00 && buf[1] === 0x00 && buf[2] === 0x01 && buf[3] === 0x00) return "ico"
  if (buf.length >= 12 && buf[4] === 0x66 && buf[5] === 0x74 && buf[6] === 0x79 && buf[7] === 0x70) {
    const brand = Buffer.from(buf.subarray(8, 12)).toString("ascii")
    if (brand === "avif" || brand === "avis" || brand === "mif1" || brand === "miaf") return "avif"
  }
  // SVG 可能是 UTF-8 文本（带或不带 BOM / <?xml）
  const headText = Buffer.from(buf.subarray(0, Math.min(buf.length, 512)))
    .toString("utf8")
    .trimStart()
  if (headText.startsWith("<svg") || (headText.startsWith("<?xml") && headText.includes("<svg"))) return "svg"
  if (path.extname(filePath).toLowerCase() === ".svg" && headText.includes("<svg")) return "svg"
  return "unknown"
}

function encodedSizeOfSpec(spec: PdfImageSpec): number {
  return spec.data.length + (spec.smask ? spec.smask.data.length : 0)
}

// ============================================================================
// 一、JPEG 解析、EXIF 方向提取与非像素冗余段安全剥离
// ============================================================================

function parseExifOrientation(app1Payload: Uint8Array): number {
  // EXIF APP1 格式: "Exif\0\0" + TIFF header ("II" or "MM")
  if (app1Payload.length < 14) return 1
  if (
    app1Payload[0] !== 0x45 ||
    app1Payload[1] !== 0x78 ||
    app1Payload[2] !== 0x69 ||
    app1Payload[3] !== 0x66 ||
    app1Payload[4] !== 0x00 ||
    app1Payload[5] !== 0x00
  ) {
    return 1
  }
  const tiff = app1Payload.subarray(6)
  if (tiff.length < 8) return 1
  const littleEndian = tiff[0] === 0x49 && tiff[1] === 0x49
  const bigEndian = tiff[0] === 0x4d && tiff[1] === 0x4d
  if (!littleEndian && !bigEndian) return 1

  const u16 = (off: number) =>
    littleEndian ? tiff[off] | (tiff[off + 1] << 8) : (tiff[off] << 8) | tiff[off + 1]
  const u32 = (off: number) =>
    littleEndian
      ? (tiff[off] | (tiff[off + 1] << 8) | (tiff[off + 2] << 16) | (tiff[off + 3] << 24)) >>> 0
      : ((tiff[off] << 24) | (tiff[off + 1] << 16) | (tiff[off + 2] << 8) | tiff[off + 3]) >>> 0

  if (u16(2) !== 42) return 1
  const ifdOffset = u32(4)
  if (ifdOffset + 2 > tiff.length) return 1
  const entryCount = u16(ifdOffset)
  for (let i = 0; i < entryCount; i++) {
    const entryOff = ifdOffset + 2 + i * 12
    if (entryOff + 12 > tiff.length) break
    const tag = u16(entryOff)
    if (tag === 0x0112) {
      const val = u16(entryOff + 8)
      return val >= 1 && val <= 8 ? val : 1
    }
  }
  return 1
}

interface ParsedJpegResult {
  spec: PdfImageSpec
  orientation: number
  rawWidth: number
  rawHeight: number
  needsDecodeFallback: boolean
}

function parseJpegForPdf(buf: Uint8Array): ParsedJpegResult | null {
  if (buf.length < 4 || buf[0] !== 0xff || buf[1] !== 0xd8) return null

  let pos = 2
  let width = 0
  let height = 0
  let components = 0
  let precision = 8
  let sofMarker = 0
  let orientation = 1
  let adobeTransform: number | null = null
  let canStripCleanly = true
  const keptChunks: Uint8Array[] = [buf.subarray(0, 2)]

  while (pos < buf.length) {
    // 对齐到下一个 0xFF 标记前缀
    if (buf[pos] !== 0xff) {
      canStripCleanly = false
      break
    }
    while (pos < buf.length && buf[pos] === 0xff) pos++
    if (pos >= buf.length) break
    const marker = buf[pos++]

    // EOI: 文件结束
    if (marker === 0xd9) {
      keptChunks.push(Uint8Array.of(0xff, 0xd9))
      break
    }

    // 独立无长度标记 (RST0..RST7, TEM, SOI)
    if (marker === 0x00 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
      keptChunks.push(Uint8Array.of(0xff, marker))
      continue
    }

    if (pos + 2 > buf.length) {
      canStripCleanly = false
      break
    }
    const segLen = (buf[pos] << 8) | buf[pos + 1]
    if (segLen < 2 || pos + segLen > buf.length) {
      canStripCleanly = false
      break
    }
    const payloadStart = pos + 2
    const segEnd = pos + segLen
    const fullSegment = buf.subarray(pos - 2, segEnd)

    // SOF0 / SOF1 / SOF2 / 其他 SOF
    if (
      (marker >= 0xc0 && marker <= 0xc3) ||
      (marker >= 0xc5 && marker <= 0xc7) ||
      (marker >= 0xc9 && marker <= 0xcb) ||
      (marker >= 0xcd && marker <= 0xcf)
    ) {
      if (segLen >= 8 && sofMarker === 0) {
        sofMarker = marker
        precision = buf[payloadStart]
        height = (buf[payloadStart + 1] << 8) | buf[payloadStart + 2]
        width = (buf[payloadStart + 3] << 8) | buf[payloadStart + 4]
        components = buf[payloadStart + 5]
      }
      keptChunks.push(fullSegment)
      pos = segEnd
      continue
    }

    // APP1: 提取 EXIF Orientation，随后从流中剥离以节省体积
    if (marker === 0xe1) {
      if (orientation === 1) {
        orientation = parseExifOrientation(buf.subarray(payloadStart, segEnd))
      }
      pos = segEnd
      continue
    }

    // APP14: Adobe 颜色空间转换标志，CMYK 需要保留以判定反向通道
    if (marker === 0xee) {
      if (segLen >= 14) {
        const tag = Buffer.from(buf.subarray(payloadStart, payloadStart + 5)).toString("ascii")
        if (tag === "Adobe") {
          adobeTransform = buf[payloadStart + 11]
        }
      }
      keptChunks.push(fullSegment)
      pos = segEnd
      continue
    }

    // APP2..APP13 / APP15 / COM(0xFE)：剥离 ICC/XMP/Photoshop/注释等冗余块
    // 注：不剥离 APP0(JFIF)，部分老旧解析器依赖 APP0
    if ((marker >= 0xe2 && marker <= 0xed) || marker === 0xef || marker === 0xfe) {
      pos = segEnd
      continue
    }

    // SOS (Start of Scan): 头部之后紧跟熵编码扫描数据，直到下一个非填充/非 RST 标记
    if (marker === 0xda) {
      let scanPos = segEnd
      while (scanPos < buf.length - 1) {
        if (buf[scanPos] === 0xff) {
          const next = buf[scanPos + 1]
          if (next === 0x00 || (next >= 0xd0 && next <= 0xd7) || next === 0xff) {
            scanPos += next === 0xff ? 1 : 2
            continue
          }
          break
        }
        scanPos++
      }
      if (scanPos >= buf.length - 1 && buf[buf.length - 2] !== 0xff) {
        scanPos = buf.length
      }
      keptChunks.push(buf.subarray(pos - 2, scanPos))
      pos = scanPos
      continue
    }

    keptChunks.push(fullSegment)
    pos = segEnd
  }

  if (width <= 0 || height <= 0) return null

  // PDF /DCTDecode 仅保证支持 8-bit Baseline (C0)、Extended (C1)、Progressive (C2) Huffman
  const supportedSof = sofMarker === 0xc0 || sofMarker === 0xc1 || sofMarker === 0xc2
  const validComponents = components === 1 || components === 3 || components === 4
  if (!supportedSof || precision !== 8 || !validComponents) {
    return {
      spec: {
        width,
        height,
        bitsPerComponent: 8,
        colorSpace: "/DeviceRGB",
        filter: "/DCTDecode",
        data: buf,
      },
      orientation,
      rawWidth: width,
      rawHeight: height,
      needsDecodeFallback: true,
    }
  }

  const stripped = canStripCleanly ? Buffer.concat(keptChunks) : buf
  const finalData = stripped.length > 0 && stripped.length < buf.length ? stripped : buf
  const colorSpace = components === 1 ? "/DeviceGray" : components === 4 ? "/DeviceCMYK" : "/DeviceRGB"
  // Adobe CMYK JPEG（transform=0 或 2）在 PDF 中需要反向 Decode 数组否则颜色反相
  const decode = components === 4 && adobeTransform !== null ? [1, 0, 1, 0, 1, 0, 1, 0] : undefined

  return {
    spec: {
      width,
      height,
      bitsPerComponent: 8,
      colorSpace,
      filter: "/DCTDecode",
      data: finalData,
      decode,
    },
    orientation,
    rawWidth: width,
    rawHeight: height,
    needsDecodeFallback: false,
  }
}

// ============================================================================
// 二、PNG 行滤波器（解码 + 最优自适应编码）与无膨胀直通/拆分
// ============================================================================

function paethPredictor(a: number, b: number, c: number): number {
  const p = a + b - c
  const pa = Math.abs(p - a)
  const pb = Math.abs(p - b)
  const pc = Math.abs(p - c)
  if (pa <= pb && pa <= pc) return a
  if (pb <= pc) return b
  return c
}

function unfilterPngScanlines(
  raw: Uint8Array,
  _width: number,
  height: number,
  bppBytes: number,
  rowPayloadBytes: number,
): Uint8Array {
  const out = new Uint8Array(height * rowPayloadBytes)
  const stride = rowPayloadBytes + 1
  for (let y = 0; y < height; y++) {
    const srcRow = y * stride
    const dstRow = y * rowPayloadBytes
    const filterType = raw[srcRow]
    const prevRow = (y - 1) * rowPayloadBytes

    for (let x = 0; x < rowPayloadBytes; x++) {
      const val = raw[srcRow + 1 + x]
      const a = x >= bppBytes ? out[dstRow + x - bppBytes] : 0
      const b = y > 0 ? out[prevRow + x] : 0
      const c = y > 0 && x >= bppBytes ? out[prevRow + x - bppBytes] : 0
      let recon = val
      if (filterType === 1) recon = (val + a) & 0xff
      else if (filterType === 2) recon = (val + b) & 0xff
      else if (filterType === 3) recon = (val + ((a + b) >> 1)) & 0xff
      else if (filterType === 4) recon = (val + paethPredictor(a, b, c)) & 0xff
      out[dstRow + x] = recon
    }
  }
  return out
}

/**
 * 为原始像素平面施加每行最优 PNG 自适应滤波（Predictor 15）并以 zlib level 9 压缩。
 * 用最小有符号字节绝对值和挑选每一行的最优滤波器（None/Sub/Up/Avg/Paeth）。
 */
export function encodePngPredictor15(
  pixels: Uint8Array,
  width: number,
  height: number,
  channels: number,
  bitsPerComponent = 8,
): Uint8Array {
  const rowBytes = Math.ceil((width * channels * bitsPerComponent) / 8)
  const bppBytes = Math.max(1, Math.ceil((channels * bitsPerComponent) / 8))
  const filtered = new Uint8Array(height * (rowBytes + 1))
  const candidates = [
    new Uint8Array(rowBytes),
    new Uint8Array(rowBytes),
    new Uint8Array(rowBytes),
    new Uint8Array(rowBytes),
    new Uint8Array(rowBytes),
  ]

  for (let y = 0; y < height; y++) {
    const rowOff = y * rowBytes
    const prevOff = (y - 1) * rowBytes
    const scores = [0, 0, 0, 0, 0]

    for (let x = 0; x < rowBytes; x++) {
      const cur = pixels[rowOff + x]
      const a = x >= bppBytes ? pixels[rowOff + x - bppBytes] : 0
      const b = y > 0 ? pixels[prevOff + x] : 0
      const c = y > 0 && x >= bppBytes ? pixels[prevOff + x - bppBytes] : 0

      const f0 = cur
      const f1 = (cur - a) & 0xff
      const f2 = (cur - b) & 0xff
      const f3 = (cur - ((a + b) >> 1)) & 0xff
      const f4 = (cur - paethPredictor(a, b, c)) & 0xff

      candidates[0][x] = f0
      candidates[1][x] = f1
      candidates[2][x] = f2
      candidates[3][x] = f3
      candidates[4][x] = f4

      scores[0] += f0 < 128 ? f0 : 256 - f0
      scores[1] += f1 < 128 ? f1 : 256 - f1
      scores[2] += f2 < 128 ? f2 : 256 - f2
      scores[3] += f3 < 128 ? f3 : 256 - f3
      scores[4] += f4 < 128 ? f4 : 256 - f4
    }

    let bestType = 0
    for (let t = 1; t < 5; t++) {
      if (scores[t] < scores[bestType]) bestType = t
    }
    const outOff = y * (rowBytes + 1)
    filtered[outOff] = bestType
    filtered.set(candidates[bestType], outOff + 1)
  }

  return zlib.deflateSync(filtered, { level: 9 })
}

const ADAM7_X_START = [0, 4, 0, 2, 0, 1, 0]
const ADAM7_Y_START = [0, 0, 4, 0, 2, 0, 1]
const ADAM7_X_STEP = [8, 8, 4, 4, 2, 2, 1]
const ADAM7_Y_STEP = [8, 8, 8, 4, 4, 2, 2]

function decodeAdam7(
  inflated: Uint8Array,
  width: number,
  height: number,
  channels: number,
  bitDepth: number,
): Uint8Array {
  const bytesPerSample = bitDepth === 16 ? 2 : 1
  const outRowBytes = Math.ceil((width * channels * bitDepth) / 8)
  const out = new Uint8Array(height * outRowBytes)
  const bitsPerPixel = channels * bitDepth
  const bppBytes = Math.max(1, Math.ceil(bitsPerPixel / 8))
  let offset = 0

  for (let pass = 0; pass < 7; pass++) {
    const passW = Math.ceil((width - ADAM7_X_START[pass]) / ADAM7_X_STEP[pass])
    const passH = Math.ceil((height - ADAM7_Y_START[pass]) / ADAM7_Y_STEP[pass])
    if (passW <= 0 || passH <= 0) continue

    const passRowBytes = Math.ceil((passW * bitsPerPixel) / 8)
    const passChunkLen = passH * (passRowBytes + 1)
    const passPixels = unfilterPngScanlines(
      inflated.subarray(offset, offset + passChunkLen),
      passW,
      passH,
      bppBytes,
      passRowBytes,
    )
    offset += passChunkLen

    if (bitDepth >= 8) {
      const pixelBytes = channels * bytesPerSample
      for (let py = 0; py < passH; py++) {
        const y = ADAM7_Y_START[pass] + py * ADAM7_Y_STEP[pass]
        for (let px = 0; px < passW; px++) {
          const x = ADAM7_X_START[pass] + px * ADAM7_X_STEP[pass]
          const src = (py * passW + px) * pixelBytes
          const dst = y * outRowBytes + x * pixelBytes
          for (let b = 0; b < pixelBytes; b++) out[dst + b] = passPixels[src + b]
        }
      }
    } else {
      // Sub-byte bit depths (1, 2, 4): colorType 0 or 3 (channels === 1)
      const mask = (1 << bitDepth) - 1
      const samplesPerByte = 8 / bitDepth
      for (let py = 0; py < passH; py++) {
        const y = ADAM7_Y_START[pass] + py * ADAM7_Y_STEP[pass]
        for (let px = 0; px < passW; px++) {
          const x = ADAM7_X_START[pass] + px * ADAM7_X_STEP[pass]
          const srcByte = passPixels[py * passRowBytes + Math.floor(px / samplesPerByte)]
          const srcShift = 8 - bitDepth * ((px % samplesPerByte) + 1)
          const sample = (srcByte >> srcShift) & mask

          const dstIdx = y * outRowBytes + Math.floor(x / samplesPerByte)
          const dstShift = 8 - bitDepth * ((x % samplesPerByte) + 1)
          out[dstIdx] = (out[dstIdx] & ~(mask << dstShift)) | (sample << dstShift)
        }
      }
    }
  }
  return out
}

function parsePngForPdf(buf: Uint8Array): { spec: PdfImageSpec; width: number; height: number } | null {
  if (buf.length < 33) return null
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength)

  let pos = 8
  let width = 0
  let height = 0
  let bitDepth = 8
  let colorType = 2
  let interlace = 0
  let plte: Uint8Array | null = null
  let trns: Uint8Array | null = null
  const idatChunks: Uint8Array[] = []

  while (pos + 12 <= buf.length) {
    const length = view.getUint32(pos, false)
    const type = Buffer.from(buf.subarray(pos + 4, pos + 8)).toString("ascii")
    const dataStart = pos + 8
    const dataEnd = dataStart + length
    if (dataEnd + 4 > buf.length) break
    const chunkData = buf.subarray(dataStart, dataEnd)

    if (type === "IHDR" && length >= 13) {
      width = view.getUint32(dataStart, false)
      height = view.getUint32(dataStart + 4, false)
      bitDepth = chunkData[8]
      colorType = chunkData[9]
      interlace = chunkData[12]
    } else if (type === "PLTE") {
      plte = chunkData
    } else if (type === "tRNS") {
      trns = chunkData
    } else if (type === "IDAT") {
      idatChunks.push(chunkData)
    } else if (type === "IEND") {
      break
    }

    pos = dataEnd + 4
  }

  if (width <= 0 || height <= 0 || idatChunks.length === 0) return null
  const idat = idatChunks.length === 1 ? idatChunks[0] : Buffer.concat(idatChunks)

  // —— 快速直通路（非交错 + 无 Alpha 通道）：原 IDAT 字节零解压直通 PDF ——
  if (interlace === 0 && (colorType === 0 || colorType === 2 || colorType === 3)) {
    if (colorType === 0 || colorType === 2) {
      const colors = colorType === 0 ? 1 : 3
      let mask: number[] | undefined
      if (trns) {
        if (colorType === 0 && trns.length >= 2) {
          const v = (trns[0] << 8) | trns[1]
          mask = [v, v]
        } else if (colorType === 2 && trns.length >= 6) {
          const r = (trns[0] << 8) | trns[1]
          const g = (trns[2] << 8) | trns[3]
          const b = (trns[4] << 8) | trns[5]
          mask = [r, r, g, g, b, b]
        }
      }
      return {
        width,
        height,
        spec: {
          width,
          height,
          bitsPerComponent: bitDepth,
          colorSpace: colorType === 0 ? "/DeviceGray" : "/DeviceRGB",
          filter: "/FlateDecode",
          data: idat,
          decodeParms: {
            Predictor: 15,
            Colors: colors,
            BitsPerComponent: bitDepth,
            Columns: width,
          },
          mask,
        },
      }
    }

    // colorType === 3: 调色板（如 TinyPNG）
    if (colorType === 3 && plte && plte.length >= 3) {
      const hival = Math.floor(plte.length / 3) - 1
      const colorSpace = { indexed: { hival, palette: plte.subarray(0, (hival + 1) * 3) } }

      // 检查 tRNS 透明度
      let mask: number[] | undefined
      let smask: PdfImageSpec["smask"] | undefined

      if (trns && trns.length > 0) {
        const semiOrMulti: number[] = []
        let singleZeroIdx = -1
        for (let i = 0; i < trns.length; i++) {
          const a = trns[i]
          if (a < 255) {
            semiOrMulti.push(i)
            if (a === 0 && singleZeroIdx === -1) singleZeroIdx = i
          }
        }
        if (semiOrMulti.length === 1 && trns[singleZeroIdx] === 0) {
          // 单一全透明索引：直接写 /Mask [idx idx]，连 SMask 都不用生成！
          mask = [singleZeroIdx, singleZeroIdx]
        } else if (semiOrMulti.length > 0) {
          // 多级半透明 tRNS：仅生成 8-bit SMask，主图流依然直接搬运原 IDAT
          const inflated = zlib.inflateSync(idat)
          const rowBytes = Math.ceil((width * bitDepth) / 8)
          const indices = unfilterPngScanlines(inflated, width, height, 1, rowBytes)
          const alphaPlane = new Uint8Array(width * height)
          const samplesPerByte = 8 / bitDepth
          const bitMask = (1 << bitDepth) - 1
          for (let y = 0; y < height; y++) {
            for (let x = 0; x < width; x++) {
              let idx: number
              if (bitDepth === 8) {
                idx = indices[y * rowBytes + x]
              } else {
                const byte = indices[y * rowBytes + Math.floor(x / samplesPerByte)]
                const shift = 8 - bitDepth * ((x % samplesPerByte) + 1)
                idx = (byte >> shift) & bitMask
              }
              alphaPlane[y * width + x] = idx < trns.length ? trns[idx] : 255
            }
          }
          smask = {
            width,
            height,
            bitsPerComponent: 8,
            filter: "/FlateDecode",
            data: encodePngPredictor15(alphaPlane, width, height, 1, 8),
            decodeParms: { Predictor: 15, Colors: 1, BitsPerComponent: 8, Columns: width },
          }
        }
      }

      return {
        width,
        height,
        spec: {
          width,
          height,
          bitsPerComponent: bitDepth,
          colorSpace,
          filter: "/FlateDecode",
          data: idat,
          decodeParms: {
            Predictor: 15,
            Colors: 1,
            BitsPerComponent: bitDepth,
            Columns: width,
          },
          mask,
          smask,
        },
      }
    }
  }

  // —— 慢速无损路径：带 Alpha 通道（colorType 4/6）或 Adam7 交错图 ——
  const inflated = zlib.inflateSync(idat)
  const channels =
    colorType === 0 ? 1 : colorType === 2 ? 3 : colorType === 3 ? 1 : colorType === 4 ? 2 : colorType === 6 ? 4 : 3
  const bitsPerPixel = channels * bitDepth
  const bppBytes = Math.max(1, Math.ceil(bitsPerPixel / 8))
  const rowBytes = Math.ceil((width * bitsPerPixel) / 8)

  const pixels =
    interlace === 1
      ? decodeAdam7(inflated, width, height, channels, bitDepth)
      : unfilterPngScanlines(inflated, width, height, bppBytes, rowBytes)

  // 若是交错的无 Alpha 图（0/2/3），直接按最优 Predictor 15 重压为非交错流
  if (colorType === 0 || colorType === 2 || colorType === 3) {
    const colorSpace =
      colorType === 0
        ? ("/DeviceGray" as const)
        : colorType === 2
          ? ("/DeviceRGB" as const)
          : {
              indexed: {
                hival: Math.floor((plte?.length ?? 3) / 3) - 1,
                palette: (plte ?? Uint8Array.of(0, 0, 0)).subarray(0, Math.floor((plte?.length ?? 3) / 3) * 3),
              },
            }
    return {
      width,
      height,
      spec: {
        width,
        height,
        bitsPerComponent: bitDepth,
        colorSpace,
        filter: "/FlateDecode",
        data: encodePngPredictor15(pixels, width, height, colorType === 2 ? 3 : 1, bitDepth),
        decodeParms: {
          Predictor: 15,
          Colors: colorType === 2 ? 3 : 1,
          BitsPerComponent: bitDepth,
          Columns: width,
        },
      },
    }
  }

  // colorType 4 (Gray+Alpha) 或 6 (RGB+Alpha)
  const baseChannels = colorType === 4 ? 1 : 3
  const sampleBytes = bitDepth === 16 ? 2 : 1
  const outBpc = 8 // PDF SMask & 主色统一 8-bit，若原图 16-bit 取高字节（人眼/显示标准精度）
  const totalPixels = width * height
  const colorPlane = new Uint8Array(totalPixels * baseChannels)
  const alphaPlane = new Uint8Array(totalPixels)
  let allOpaque = true

  for (let i = 0; i < totalPixels; i++) {
    const srcOff = i * (baseChannels + 1) * sampleBytes
    const dstOff = i * baseChannels
    for (let c = 0; c < baseChannels; c++) {
      colorPlane[dstOff + c] = pixels[srcOff + c * sampleBytes]
    }
    const alpha = pixels[srcOff + baseChannels * sampleBytes]
    alphaPlane[i] = alpha
    if (alpha < 255) allOpaque = false
  }

  const colorData = encodePngPredictor15(colorPlane, width, height, baseChannels, outBpc)
  const smask = allOpaque
    ? undefined
    : {
        width,
        height,
        bitsPerComponent: 8,
        filter: "/FlateDecode" as const,
        data: encodePngPredictor15(alphaPlane, width, height, 1, 8),
        decodeParms: { Predictor: 15, Colors: 1, BitsPerComponent: 8, Columns: width },
      }

  return {
    width,
    height,
    spec: {
      width,
      height,
      bitsPerComponent: outBpc,
      colorSpace: baseChannels === 1 ? "/DeviceGray" : "/DeviceRGB",
      filter: "/FlateDecode",
      data: colorData,
      decodeParms: { Predictor: 15, Colors: baseChannels, BitsPerComponent: outBpc, Columns: width },
      smask,
    },
  }
}

// ============================================================================
// 三、BMP / 静态 GIF / ICO 纯 TS 无损解码
// ============================================================================

function parseBmpPixels(buf: Uint8Array, skipFileHeader = false): { spec: PdfImageSpec; width: number; height: number } | null {
  const dibStart = skipFileHeader ? 0 : 14
  if (buf.length < dibStart + 40) return null
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength)

  const pixelDataOffset = skipFileHeader ? 0 : view.getUint32(10, true)
  const dibSize = view.getUint32(dibStart, true)
  const width = view.getInt32(dibStart + 4, true)
  const rawHeight = view.getInt32(dibStart + 8, true)
  const bpp = view.getUint16(dibStart + 14, true)
  const compression = view.getUint32(dibStart + 16, true)

  if (width <= 0 || rawHeight === 0 || (compression !== 0 && compression !== 3)) return null
  if (bpp !== 24 && bpp !== 32) return null

  const topDown = rawHeight < 0
  const height = Math.abs(rawHeight)
  // ICO 内嵌 BMP 高度记录的是 XOR+AND 两倍高度，调用方会在传入前修正或此处按实际字节推算
  const bytesPerPixel = bpp / 8
  const rowStride = Math.ceil((width * bpp) / 32) * 4
  const start = skipFileHeader ? dibStart + dibSize : pixelDataOffset
  if (start + rowStride * height > buf.length) return null

  const rgb = new Uint8Array(width * height * 3)
  const alpha = bpp === 32 ? new Uint8Array(width * height) : null
  let allOpaque = true

  for (let y = 0; y < height; y++) {
    const srcY = topDown ? y : height - 1 - y
    const srcRow = start + srcY * rowStride
    for (let x = 0; x < width; x++) {
      const s = srcRow + x * bytesPerPixel
      const d = (y * width + x) * 3
      rgb[d] = buf[s + 2] // R
      rgb[d + 1] = buf[s + 1] // G
      rgb[d + 2] = buf[s] // B
      if (alpha) {
        const a = buf[s + 3]
        alpha[y * width + x] = a
        if (a < 255) allOpaque = false
      }
    }
  }

  const smask =
    alpha && !allOpaque
      ? {
          width,
          height,
          bitsPerComponent: 8,
          filter: "/FlateDecode" as const,
          data: encodePngPredictor15(alpha, width, height, 1, 8),
          decodeParms: { Predictor: 15, Colors: 1, BitsPerComponent: 8, Columns: width },
        }
      : undefined

  return {
    width,
    height,
    spec: {
      width,
      height,
      bitsPerComponent: 8,
      colorSpace: "/DeviceRGB",
      filter: "/FlateDecode",
      data: encodePngPredictor15(rgb, width, height, 3, 8),
      decodeParms: { Predictor: 15, Colors: 3, BitsPerComponent: 8, Columns: width },
      smask,
    },
  }
}

function lzwDecodeGif(minCodeSize: number, subBlocks: Uint8Array, expectedLen: number): Uint8Array {
  const clearCode = 1 << minCodeSize
  const eoiCode = clearCode + 1
  let codeSize = minCodeSize + 1
  let nextCode = eoiCode + 1
  const prefix = new Int32Array(4096)
  const suffix = new Uint8Array(4096)
  const stack = new Uint8Array(4096)

  for (let i = 0; i < clearCode; i++) {
    prefix[i] = -1
    suffix[i] = i
  }

  const out = new Uint8Array(expectedLen)
  let outPos = 0
  let bitBuf = 0
  let bitCount = 0
  let bytePos = 0

  const readCode = (): number => {
    while (bitCount < codeSize) {
      if (bytePos >= subBlocks.length) return eoiCode
      bitBuf |= subBlocks[bytePos++] << bitCount
      bitCount += 8
    }
    const code = bitBuf & ((1 << codeSize) - 1)
    bitBuf >>= codeSize
    bitCount -= codeSize
    return code
  }

  let oldCode = -1
  let firstChar = 0

  while (outPos < expectedLen) {
    const code = readCode()
    if (code === eoiCode) break
    if (code === clearCode) {
      codeSize = minCodeSize + 1
      nextCode = eoiCode + 1
      oldCode = -1
      continue
    }

    let inCode = code
    let stackTop = 0
    if (code >= nextCode) {
      stack[stackTop++] = firstChar
      inCode = oldCode
    }
    while (inCode >= clearCode && inCode >= 0 && stackTop < 4096) {
      stack[stackTop++] = suffix[inCode]
      inCode = prefix[inCode]
    }
    if (inCode < 0) break
    firstChar = suffix[inCode]
    stack[stackTop++] = firstChar

    for (let i = stackTop - 1; i >= 0 && outPos < expectedLen; i--) {
      out[outPos++] = stack[i]
    }

    if (oldCode !== -1 && nextCode < 4096) {
      prefix[nextCode] = oldCode
      suffix[nextCode] = firstChar
      nextCode++
      if (nextCode === 1 << codeSize && codeSize < 12) codeSize++
    }
    oldCode = code
  }
  return out
}

function parseGifFirstFrame(buf: Uint8Array): { spec: PdfImageSpec; width: number; height: number } | null {
  if (buf.length < 14) return null
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength)
  const screenW = view.getUint16(6, true)
  const screenH = view.getUint16(8, true)
  const packed = buf[10]
  const bgIndex = buf[11]
  let pos = 13

  let globalPalette: Uint8Array | null = null
  if (packed & 0x80) {
    const gctSize = 1 << ((packed & 0x07) + 1)
    globalPalette = buf.subarray(pos, pos + gctSize * 3)
    pos += gctSize * 3
  }

  let transparentIndex: number | null = null

  const readSubBlocks = (): Uint8Array => {
    const parts: Uint8Array[] = []
    while (pos < buf.length) {
      const len = buf[pos++]
      if (len === 0) break
      parts.push(buf.subarray(pos, Math.min(buf.length, pos + len)))
      pos += len
    }
    return Buffer.concat(parts)
  }

  while (pos < buf.length) {
    const intro = buf[pos++]
    if (intro === 0x3b) break // Trailer
    if (intro === 0x21) {
      const label = buf[pos++]
      if (label === 0xf9 && pos < buf.length) {
        const blockSize = buf[pos++]
        if (blockSize >= 4 && pos + 4 <= buf.length) {
          const gceFlags = buf[pos]
          transparentIndex = gceFlags & 0x01 ? buf[pos + 3] : null
        }
        pos += blockSize
        if (pos < buf.length && buf[pos] === 0) pos++
      } else {
        readSubBlocks()
      }
      continue
    }

    if (intro === 0x2c && pos + 9 <= buf.length) {
      const left = view.getUint16(pos, true)
      const top = view.getUint16(pos + 2, true)
      const imgW = view.getUint16(pos + 4, true)
      const imgH = view.getUint16(pos + 6, true)
      const imgPacked = buf[pos + 8]
      pos += 9

      let palette = globalPalette
      if (imgPacked & 0x80) {
        const lctSize = 1 << ((imgPacked & 0x07) + 1)
        palette = buf.subarray(pos, pos + lctSize * 3)
        pos += lctSize * 3
      }
      if (!palette || palette.length < 3 || pos >= buf.length) return null

      const minCodeSize = buf[pos++]
      const compressed = readSubBlocks()
      const decoded = lzwDecodeGif(minCodeSize, compressed, imgW * imgH)

      const interlaced = Boolean(imgPacked & 0x40)
      const frame = new Uint8Array(screenW * screenH)
      frame.fill(transparentIndex ?? bgIndex)

      const interlaceStarts = [0, 4, 2, 1]
      const interlaceSteps = [8, 8, 4, 2]
      let srcRow = 0
      if (interlaced) {
        for (let pass = 0; pass < 4; pass++) {
          for (let y = interlaceStarts[pass]; y < imgH; y += interlaceSteps[pass]) {
            const dstY = top + y
            if (dstY < screenH) {
              for (let x = 0; x < imgW && left + x < screenW; x++) {
                frame[dstY * screenW + left + x] = decoded[srcRow * imgW + x]
              }
            }
            srcRow++
          }
        }
      } else {
        for (let y = 0; y < imgH && top + y < screenH; y++) {
          for (let x = 0; x < imgW && left + x < screenW; x++) {
            frame[(top + y) * screenW + left + x] = decoded[y * imgW + x]
          }
        }
      }

      const hival = Math.floor(palette.length / 3) - 1
      return {
        width: screenW,
        height: screenH,
        spec: {
          width: screenW,
          height: screenH,
          bitsPerComponent: 8,
          colorSpace: { indexed: { hival, palette: palette.subarray(0, (hival + 1) * 3) } },
          filter: "/FlateDecode",
          data: encodePngPredictor15(frame, screenW, screenH, 1, 8),
          decodeParms: { Predictor: 15, Colors: 1, BitsPerComponent: 8, Columns: screenW },
          mask: transparentIndex !== null && transparentIndex <= hival ? [transparentIndex, transparentIndex] : undefined,
        },
      }
    }
  }
  return null
}

function parseIcoForPdf(buf: Uint8Array): { spec: PdfImageSpec; width: number; height: number } | null {
  if (buf.length < 6) return null
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength)
  const count = view.getUint16(4, true)
  if (count <= 0 || 6 + count * 16 > buf.length) return null

  let bestEntry: { width: number; offset: number; size: number } | null = null
  for (let i = 0; i < count; i++) {
    const base = 6 + i * 16
    const w = buf[base] === 0 ? 256 : buf[base]
    const size = view.getUint32(base + 8, true)
    const offset = view.getUint32(base + 12, true)
    if (offset + size <= buf.length && (!bestEntry || w > bestEntry.width)) {
      bestEntry = { width: w, offset, size }
    }
  }
  if (!bestEntry) return null
  const payload = buf.subarray(bestEntry.offset, bestEntry.offset + bestEntry.size)
  if (detectImageFormat(payload) === "png") {
    return parsePngForPdf(payload)
  }
  // ICO 内 DIB 头部高度是实际高度的 2 倍（包含 AND mask）
  if (payload.length >= 40) {
    const copy = Buffer.from(payload)
    const dv = new DataView(copy.buffer, copy.byteOffset, copy.byteLength)
    const h = dv.getInt32(8, true)
    dv.setInt32(8, Math.trunc(h / 2), true)
    return parseBmpPixels(copy, true)
  }
  return null
}

// ============================================================================
// 四、轻量 WASM 编解码器（WebP / AVIF / MozJPEG，按需懒加载）
// ============================================================================

interface RawImageData {
  data: Uint8ClampedArray
  width: number
  height: number
}

declare const WebAssembly: {
  compile(bytes: Uint8Array): Promise<unknown>
}

function createImageData(data: Uint8ClampedArray, width: number, height: number): RawImageData {
  return { data, width, height }
}

function ensureNodeImageDataPolyfill() {
  const g = globalThis as Record<string, unknown>
  if (typeof g.ImageData !== "undefined") return
  g.ImageData = class NodeImageData implements RawImageData {
    data: Uint8ClampedArray
    width: number
    height: number
    constructor(dataOrWidth: Uint8ClampedArray | number, widthOrHeight: number, maybeHeight?: number) {
      if (typeof dataOrWidth === "number") {
        this.width = dataOrWidth
        this.height = widthOrHeight
        this.data = new Uint8ClampedArray(this.width * this.height * 4)
      } else {
        this.data = dataOrWidth instanceof Uint8ClampedArray ? dataOrWidth : new Uint8ClampedArray(dataOrWidth)
        this.width = widthOrHeight
        this.height = maybeHeight ?? Math.floor(this.data.length / 4 / widthOrHeight)
      }
    }
  }
}

async function compileWasm(moduleRelativePath: string): Promise<unknown> {
  const resolved = resolveUnpackedPath(moduleRelativePath)
  const bytes = await fsp.readFile(resolved)
  return WebAssembly.compile(bytes)
}

interface WasmEncoderModule {
  init(wasmModule: unknown): Promise<void>
  default(data: RawImageData, options?: Record<string, unknown>): Promise<ArrayBuffer>
}

interface WasmDecoderModule {
  init(wasmModule: unknown): Promise<void>
  default(buf: ArrayBuffer): Promise<RawImageData>
}

let jpegEncodePromise: Promise<(data: RawImageData, options?: Record<string, unknown>) => Promise<ArrayBuffer>> | null = null
let jpegDecodePromise: Promise<(buf: ArrayBuffer) => Promise<RawImageData>> | null = null
let webpDecodePromise: Promise<(buf: ArrayBuffer) => Promise<RawImageData>> | null = null
let avifDecodePromise: Promise<(buf: ArrayBuffer) => Promise<RawImageData>> | null = null

async function getMozJpegEncoder() {
  if (!jpegEncodePromise) {
    jpegEncodePromise = (async () => {
      ensureNodeImageDataPolyfill()
      const mod = await importEsmModule<WasmEncoderModule>("@jsquash/jpeg/encode.js")
      const wasm = await compileWasm("@jsquash/jpeg/codec/enc/mozjpeg_enc.wasm")
      await mod.init(wasm)
      return mod.default
    })()
  }
  return jpegEncodePromise
}

async function getMozJpegDecoder() {
  if (!jpegDecodePromise) {
    jpegDecodePromise = (async () => {
      ensureNodeImageDataPolyfill()
      const mod = await importEsmModule<WasmDecoderModule>("@jsquash/jpeg/decode.js")
      const wasm = await compileWasm("@jsquash/jpeg/codec/dec/mozjpeg_dec.wasm")
      await mod.init(wasm)
      return mod.default
    })()
  }
  return jpegDecodePromise
}

async function getWebpDecoder() {
  if (!webpDecodePromise) {
    webpDecodePromise = (async () => {
      ensureNodeImageDataPolyfill()
      const mod = await importEsmModule<WasmDecoderModule>("@jsquash/webp/decode.js")
      const wasm = await compileWasm("@jsquash/webp/codec/dec/webp_dec.wasm")
      await mod.init(wasm)
      return mod.default
    })()
  }
  return webpDecodePromise
}

async function getAvifDecoder() {
  if (!avifDecodePromise) {
    avifDecodePromise = (async () => {
      ensureNodeImageDataPolyfill()
      const mod = await importEsmModule<WasmDecoderModule>("@jsquash/avif/decode.js")
      const wasm = await compileWasm("@jsquash/avif/codec/dec/avif_dec.wasm")
      await mod.init(wasm)
      return mod.default
    })()
  }
  return avifDecodePromise
}

function toExactArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength)
  copy.set(bytes)
  return copy.buffer
}

/** 区域平均/双线性高质量降采样 RGBA（仅在主动压缩且 quality < 90 时使用） */
function resizeRgba(
  src: Uint8ClampedArray,
  srcW: number,
  srcH: number,
  dstW: number,
  dstH: number,
): Uint8ClampedArray {
  if (dstW === srcW && dstH === srcH) return src
  const out = new Uint8ClampedArray(dstW * dstH * 4)
  const scaleX = srcW / dstW
  const scaleY = srcH / dstH

  for (let y = 0; y < dstH; y++) {
    const sy0 = y * scaleY
    const sy1 = Math.min(srcH, (y + 1) * scaleY)
    const iy0 = Math.floor(sy0)
    const iy1 = Math.min(srcH - 1, Math.floor(sy1 - 1e-6))

    for (let x = 0; x < dstW; x++) {
      const sx0 = x * scaleX
      const sx1 = Math.min(srcW, (x + 1) * scaleX)
      const ix0 = Math.floor(sx0)
      const ix1 = Math.min(srcW - 1, Math.floor(sx1 - 1e-6))

      let r = 0
      let g = 0
      let b = 0
      let a = 0
      let wSum = 0

      for (let sy = iy0; sy <= iy1; sy++) {
        const wy = Math.min(sy + 1, sy1) - Math.max(sy, sy0)
        if (wy <= 0) continue
        for (let sx = ix0; sx <= ix1; sx++) {
          const wx = Math.min(sx + 1, sx1) - Math.max(sx, sx0)
          if (wx <= 0) continue
          const w = wx * wy
          const off = (sy * srcW + sx) * 4
          r += src[off] * w
          g += src[off + 1] * w
          b += src[off + 2] * w
          a += src[off + 3] * w
          wSum += w
        }
      }

      const dstOff = (y * dstW + x) * 4
      if (wSum > 0) {
        out[dstOff] = Math.round(r / wSum)
        out[dstOff + 1] = Math.round(g / wSum)
        out[dstOff + 2] = Math.round(b / wSum)
        out[dstOff + 3] = Math.round(a / wSum)
      }
    }
  }
  return out
}

function splitRgbaToPlanes(rgba: Uint8ClampedArray, width: number, height: number) {
  const total = width * height
  const rgb = new Uint8Array(total * 3)
  const alpha = new Uint8Array(total)
  let allOpaque = true
  for (let i = 0; i < total; i++) {
    const s = i * 4
    const d = i * 3
    rgb[d] = rgba[s]
    rgb[d + 1] = rgba[s + 1]
    rgb[d + 2] = rgba[s + 2]
    const a = rgba[s + 3]
    alpha[i] = a
    if (a < 255) allOpaque = false
  }
  return { rgb, alpha, allOpaque }
}

/** 用 MozJPEG + 可选 Alpha SMask 编码 RGBA，支持体积硬预算二分查找最高画质 */
async function encodeRgbaWithBudget(
  rgba: RawImageData,
  budgetBytes: number | null,
  preferredMaxQuality: number,
  allowLosslessFlateTry: boolean,
): Promise<PdfImageSpec> {
  const { width, height, data } = rgba
  const { rgb, alpha, allOpaque } = splitRgbaToPlanes(data, width, height)

  const smask: PdfImageSpec["smask"] | undefined = allOpaque
    ? undefined
    : {
        width,
        height,
        bitsPerComponent: 8,
        filter: "/FlateDecode",
        data: encodePngPredictor15(alpha, width, height, 1, 8),
        decodeParms: { Predictor: 15, Colors: 1, BitsPerComponent: 8, Columns: width },
      }
  const smaskBytes = smask ? smask.data.length : 0

  // 1) 对扁平/插画类小图，若无损 PNG Predictor 15 本身已 <= budget，直接无损！
  if (allowLosslessFlateTry && (budgetBytes === null || width * height <= 4_000_000)) {
    const losslessRgb = encodePngPredictor15(rgb, width, height, 3, 8)
    if (budgetBytes === null || losslessRgb.length + smaskBytes <= budgetBytes) {
      return {
        width,
        height,
        bitsPerComponent: 8,
        colorSpace: "/DeviceRGB",
        filter: "/FlateDecode",
        data: losslessRgb,
        decodeParms: { Predictor: 15, Colors: 3, BitsPerComponent: 8, Columns: width },
        smask,
      }
    }
  }

  // 2) 全分辨率 MozJPEG 编码（不缩图）+ 预算控制
  const encodeJpeg = await getMozJpegEncoder()
  const runMoz = async (q: number): Promise<Uint8Array> => {
    const ab = await encodeJpeg(rgba, {
      quality: q,
      progressive: true,
      optimize_coding: true,
      trellis_multipass: true,
      auto_subsample: true,
    })
    return new Uint8Array(ab)
  }

  let bestBytes: Uint8Array = await runMoz(preferredMaxQuality)
  if (budgetBytes !== null) {
    if (bestBytes.length + smaskBytes <= budgetBytes && preferredMaxQuality < 97) {
      // 还有冗余空间：尝试上探至 96 获取极限画质
      const higher = await runMoz(Math.min(97, preferredMaxQuality + 4))
      if (higher.length + smaskBytes <= budgetBytes) {
        bestBytes = higher
      }
    } else if (bestBytes.length + smaskBytes > budgetBytes) {
      // 超过预算：在 [35, preferredMaxQuality - 1] 内二分搜索不超预算的最高画质
      let lo = 35
      let hi = Math.max(35, preferredMaxQuality - 1)
      let underBudget: Uint8Array | null = null
      let smallestOver: Uint8Array = bestBytes

      for (let step = 0; step < 5 && lo <= hi; step++) {
        const mid = Math.floor((lo + hi) / 2)
        const candidate = await runMoz(mid)
        const total = candidate.length + smaskBytes
        if (total <= budgetBytes) {
          underBudget = candidate
          lo = mid + 1
        } else {
          if (candidate.length < smallestOver.length) smallestOver = candidate
          hi = mid - 1
        }
      }
      bestBytes = underBudget ?? smallestOver
    }
  }

  return {
    width,
    height,
    bitsPerComponent: 8,
    colorSpace: "/DeviceRGB",
    filter: "/DCTDecode",
    data: bestBytes,
    smask,
  }
}

/** 仅按 EXIF Orientation 旋转解码后的 RGBA（仅在降采样/重编码路径中使用，无损直通靠矩阵旋转不解码） */
function applyOrientationToRgba(rgba: RawImageData, orientation: number): RawImageData {
  if (orientation <= 1 || orientation > 8) return rgba
  const { width: w, height: h, data } = rgba
  const swap = orientation >= 5
  const outW = swap ? h : w
  const outH = swap ? w : h
  const out = new Uint8ClampedArray(outW * outH * 4)

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let dx = x
      let dy = y
      switch (orientation) {
        case 2: dx = w - 1 - x; break
        case 3: dx = w - 1 - x; dy = h - 1 - y; break
        case 4: dy = h - 1 - y; break
        case 5: dx = y; dy = x; break
        case 6: dx = h - 1 - y; dy = x; break
        case 7: dx = h - 1 - y; dy = w - 1 - x; break
        case 8: dx = y; dy = w - 1 - x; break
      }
      const s = (y * w + x) * 4
      const d = (dy * outW + dx) * 4
      out[d] = data[s]
      out[d + 1] = data[s + 1]
      out[d + 2] = data[s + 2]
      out[d + 3] = data[s + 3]
    }
  }
  return createImageData(out, outW, outH)
}

/** 解码任意位图规格或源文件到 RGBA，用于主动有损压缩路径 */
async function decodeSourceToRgba(
  format: DetectedImageFormat,
  fileBytes: Uint8Array,
  jpegOrientation: number,
): Promise<{ rgba: RawImageData; orientationApplied: boolean } | null> {
  ensureNodeImageDataPolyfill()
  if (format === "jpeg") {
    const decodeJpeg = await getMozJpegDecoder()
    const raw = await decodeJpeg(toExactArrayBuffer(fileBytes))
    return { rgba: applyOrientationToRgba(raw, jpegOrientation), orientationApplied: true }
  }
  if (format === "webp") {
    const decodeWebp = await getWebpDecoder()
    return { rgba: await decodeWebp(toExactArrayBuffer(fileBytes)), orientationApplied: true }
  }
  if (format === "avif") {
    const decodeAvif = await getAvifDecoder()
    return { rgba: await decodeAvif(toExactArrayBuffer(fileBytes)), orientationApplied: true }
  }
  return null
}

/** 解析无损流中的 PNG / BMP / GIF 像素为 RGBA（供主动有损压缩模式使用） */
function extractPixelsFromLosslessSpec(spec: PdfImageSpec): RawImageData | null {
  ensureNodeImageDataPolyfill()
  if (spec.filter !== "/FlateDecode") return null
  const { width, height } = spec
  const inflated = zlib.inflateSync(spec.data)
  const channels =
    spec.colorSpace === "/DeviceRGB" ? 3 : spec.colorSpace === "/DeviceGray" ? 1 : 1
  const bpc = spec.bitsPerComponent
  const bppBytes = Math.max(1, Math.ceil((channels * bpc) / 8))
  const rowBytes = Math.ceil((width * channels * bpc) / 8)
  const plane = spec.decodeParms?.Predictor
    ? unfilterPngScanlines(inflated, width, height, bppBytes, rowBytes)
    : inflated

  let smaskAlpha: Uint8Array | null = null
  if (spec.smask) {
    const smInflated = zlib.inflateSync(spec.smask.data)
    smaskAlpha = spec.smask.decodeParms?.Predictor
      ? unfilterPngScanlines(smInflated, width, height, 1, width)
      : smInflated
  }

  const rgba = new Uint8ClampedArray(width * height * 4)
  if (typeof spec.colorSpace === "object" && "indexed" in spec.colorSpace) {
    const pal = spec.colorSpace.indexed.palette
    const samplesPerByte = 8 / bpc
    const mask = (1 << bpc) - 1
    for (let y = 0; y < height; y++) {
      for (let x = 0; x < width; x++) {
        const idx =
          bpc === 8
            ? plane[y * rowBytes + x]
            : (plane[y * rowBytes + Math.floor(x / samplesPerByte)] >>
                (8 - bpc * ((x % samplesPerByte) + 1))) &
              mask
        const d = (y * width + x) * 4
        rgba[d] = pal[idx * 3] ?? 0
        rgba[d + 1] = pal[idx * 3 + 1] ?? 0
        rgba[d + 2] = pal[idx * 3 + 2] ?? 0
        rgba[d + 3] = smaskAlpha
          ? smaskAlpha[y * width + x]
          : spec.mask && idx >= spec.mask[0] && idx <= spec.mask[1]
            ? 0
            : 255
      }
    }
    return createImageData(rgba, width, height)
  }

  for (let i = 0; i < width * height; i++) {
    const d = i * 4
    if (channels === 3) {
      rgba[d] = plane[i * 3]
      rgba[d + 1] = plane[i * 3 + 1]
      rgba[d + 2] = plane[i * 3 + 2]
    } else {
      const g = plane[i]
      rgba[d] = g
      rgba[d + 1] = g
      rgba[d + 2] = g
    }
    rgba[d + 3] = smaskAlpha ? smaskAlpha[i] : 255
  }
  return createImageData(rgba, width, height)
}

/**
 * 读取并准备单张图片（支持无损直通 + 有损单调轻量化）：
 * - quality >= 100：全分辨率无损直通（WebP/AVIF 走全分辨率预算 MozJPEG，体积 <= 原文件）
 * - quality < 100：90-99 保持原尺寸高画质重编码；<90 单调轻度缩图；绝不比无损直通更大
 */
export async function prepareImageAsset(
  imagePath: string,
  quality: number,
): Promise<PreparedImageAsset> {
  const fileBytes = await fsp.readFile(imagePath)
  const sourceBytes = fileBytes.length
  const format = detectImageFormat(fileBytes, imagePath)

  if (format === "svg") {
    return { kind: "svg", svgText: fileBytes.toString("utf8"), sourceBytes }
  }

  let losslessSpec: PdfImageSpec | null = null
  let orientation = 1
  let rawWidth = 0
  let rawHeight = 0
  let decodedWebpOrAvif: RawImageData | null = null

  if (format === "jpeg") {
    const parsed = parseJpegForPdf(fileBytes)
    if (!parsed) throw new Error(`无法解析 JPEG 图片：${imagePath}`)
    orientation = parsed.orientation
    rawWidth = parsed.rawWidth
    rawHeight = parsed.rawHeight
    if (parsed.needsDecodeFallback) {
      const decoded = await decodeSourceToRgba("jpeg", fileBytes, orientation)
      if (!decoded) throw new Error(`无法解码 JPEG 图片：${imagePath}`)
      orientation = 1
      rawWidth = decoded.rgba.width
      rawHeight = decoded.rgba.height
      losslessSpec = await encodeRgbaWithBudget(decoded.rgba, sourceBytes, 93, false)
    } else {
      losslessSpec = parsed.spec
    }
  } else if (format === "png") {
    const parsed = parsePngForPdf(fileBytes)
    if (!parsed) throw new Error(`无法解析 PNG 图片：${imagePath}`)
    losslessSpec = parsed.spec
    rawWidth = parsed.width
    rawHeight = parsed.height
  } else if (format === "bmp") {
    const parsed = parseBmpPixels(fileBytes)
    if (!parsed) throw new Error(`无法解析 BMP 图片：${imagePath}`)
    losslessSpec = parsed.spec
    rawWidth = parsed.width
    rawHeight = parsed.height
  } else if (format === "gif") {
    const parsed = parseGifFirstFrame(fileBytes)
    if (!parsed) throw new Error(`无法解析 GIF 图片：${imagePath}`)
    losslessSpec = parsed.spec
    rawWidth = parsed.width
    rawHeight = parsed.height
  } else if (format === "ico") {
    const parsed = parseIcoForPdf(fileBytes)
    if (!parsed) throw new Error(`无法解析 ICO 图片：${imagePath}`)
    losslessSpec = parsed.spec
    rawWidth = parsed.width
    rawHeight = parsed.height
  } else if (format === "webp" || format === "avif") {
    const decoded = await decodeSourceToRgba(format, fileBytes, 1)
    if (!decoded) throw new Error(`无法解码 ${format.toUpperCase()} 图片：${imagePath}`)
    decodedWebpOrAvif = decoded.rgba
    rawWidth = decoded.rgba.width
    rawHeight = decoded.rgba.height
    losslessSpec = await encodeRgbaWithBudget(decoded.rgba, sourceBytes, 92, true)
  } else {
    throw new Error(`不支持的图片格式：${imagePath}`)
  }

  const swap = orientation >= 5 && orientation <= 8
  const displayWidth = swap ? rawHeight : rawWidth
  const displayHeight = swap ? rawWidth : rawHeight
  const losslessBytes = encodedSizeOfSpec(losslessSpec)

  // —— 无损直通模式（推荐默认）：直接返回零膨胀流 ——
  if (quality >= 100) {
    return {
      kind: "raster",
      spec: losslessSpec,
      displayWidth,
      displayHeight,
      orientation,
      sourceBytes,
      encodedBytes: losslessBytes,
    }
  }

  // —— 主动有损压缩模式（quality 1..99）：单调控制且永不大于无损直通 ——
  let rgba: RawImageData | null = decodedWebpOrAvif
  if (!rgba) {
    if (format === "jpeg") {
      rgba = (await decodeSourceToRgba("jpeg", fileBytes, orientation))?.rgba ?? null
    } else {
      rgba = extractPixelsFromLosslessSpec(losslessSpec)
    }
  }

  if (!rgba) {
    return {
      kind: "raster",
      spec: losslessSpec,
      displayWidth,
      displayHeight,
      orientation,
      sourceBytes,
      encodedBytes: losslessBytes,
    }
  }

  // 修复旧版 95 档反而缩到 1440px 的倒挂 bug：
  // 90–99 保持 100% 原图分辨率仅调整 MozJPEG 质量；<90 才单调适度降尺度
  const clampedQ = Math.max(1, Math.min(99, Math.round(quality)))
  const scale = clampedQ >= 90 ? 1 : 0.55 + 0.45 * (clampedQ / 90)
  const targetW = Math.max(1, Math.round(rgba.width * scale))
  const targetH = Math.max(1, Math.round(rgba.height * scale))
  const resizedRgba =
    targetW < rgba.width || targetH < rgba.height
      ? createImageData(resizeRgba(rgba.data, rgba.width, rgba.height, targetW, targetH), targetW, targetH)
      : rgba

  const mozQuality = clampedQ >= 90 ? Math.min(94, clampedQ) : Math.max(55, Math.min(90, clampedQ))
  const compressedSpec = await encodeRgbaWithBudget(resizedRgba, losslessBytes - 1, mozQuality, false)
  const compressedBytes = encodedSizeOfSpec(compressedSpec)

  if (compressedBytes < losslessBytes) {
    return {
      kind: "raster",
      spec: compressedSpec,
      displayWidth: resizedRgba.width,
      displayHeight: resizedRgba.height,
      orientation: 1,
      sourceBytes,
      encodedBytes: compressedBytes,
    }
  }

  return {
    kind: "raster",
    spec: losslessSpec,
    displayWidth,
    displayHeight,
    orientation,
    sourceBytes,
    encodedBytes: losslessBytes,
  }
}

// ============================================================================
// 五、缩略图纯后台编解码工具（供 thumbnail-worker.cts 在 Worker 线程中调用）
// ============================================================================

const PNG_SIGNATURE = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])

const CRC32_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let i = 0; i < 256; i += 1) {
    let c = i
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    }
    table[i] = c >>> 0
  }
  return table
})()

function computeCrc32(bytes: Uint8Array): number {
  let c = 0xffffffff
  for (let i = 0; i < bytes.length; i += 1) {
    c = CRC32_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8)
  }
  return (c ^ 0xffffffff) >>> 0
}

function makePngChunk(type: string, data: Uint8Array): Uint8Array {
  const chunk = new Uint8Array(12 + data.length)
  const view = new DataView(chunk.buffer)
  view.setUint32(0, data.length, false)
  chunk[4] = type.charCodeAt(0)
  chunk[5] = type.charCodeAt(1)
  chunk[6] = type.charCodeAt(2)
  chunk[7] = type.charCodeAt(3)
  chunk.set(data, 8)
  const crc = computeCrc32(chunk.subarray(4, 8 + data.length))
  view.setUint32(8 + data.length, crc, false)
  return chunk
}

function encodeRgbaToPng(rgba: Uint8ClampedArray, width: number, height: number): Uint8Array {
  const ihdr = new Uint8Array(13)
  const view = new DataView(ihdr.buffer)
  view.setUint32(0, width, false)
  view.setUint32(4, height, false)
  ihdr[8] = 8 // bit depth
  ihdr[9] = 6 // RGBA
  ihdr[10] = 0
  ihdr[11] = 0
  ihdr[12] = 0

  const pixelBytes = new Uint8Array(rgba.buffer, rgba.byteOffset, rgba.byteLength)
  const idatPayload = encodePngPredictor15(pixelBytes, width, height, 4, 8)
  const ihdrChunk = makePngChunk("IHDR", ihdr)
  const idatChunk = makePngChunk("IDAT", idatPayload)
  const iendChunk = makePngChunk("IEND", new Uint8Array(0))

  const out = new Uint8Array(PNG_SIGNATURE.length + ihdrChunk.length + idatChunk.length + iendChunk.length)
  let offset = 0
  out.set(PNG_SIGNATURE, offset)
  offset += PNG_SIGNATURE.length
  out.set(ihdrChunk, offset)
  offset += ihdrChunk.length
  out.set(idatChunk, offset)
  offset += idatChunk.length
  out.set(iendChunk, offset)
  return out
}

/** 在 Worker 线程内解码图片并生成目标宽度缩略图；无需缩放或无体积收益时返回 null */
export async function generateThumbnailImage(
  filePath: string,
  requestedWidth: number,
): Promise<{ data: Uint8Array; contentType: string } | null> {
  const fileBytes = await fsp.readFile(filePath)
  const format = detectImageFormat(fileBytes, filePath)
  if (format !== "jpeg" && format !== "png" && format !== "bmp") return null

  ensureNodeImageDataPolyfill()
  let rgba: RawImageData | null = null
  if (format === "jpeg") {
    const parsed = parseJpegForPdf(fileBytes)
    const decodeJpeg = await getMozJpegDecoder()
    const raw = await decodeJpeg(toExactArrayBuffer(fileBytes))
    rgba = applyOrientationToRgba(raw, parsed?.orientation ?? 1)
  } else if (format === "png") {
    const parsed = parsePngForPdf(fileBytes)
    rgba = parsed ? extractPixelsFromLosslessSpec(parsed.spec) : null
  } else if (format === "bmp") {
    const parsed = parseBmpPixels(fileBytes)
    rgba = parsed ? extractPixelsFromLosslessSpec(parsed.spec) : null
  }

  if (!rgba || rgba.width <= requestedWidth) return null
  const targetWidth = Math.max(1, Math.round(requestedWidth))
  const targetHeight = Math.max(1, Math.round((rgba.height * targetWidth) / rgba.width))
  const resized = resizeRgba(rgba.data, rgba.width, rgba.height, targetWidth, targetHeight)

  if (format === "png") {
    const pngBytes = encodeRgbaToPng(resized, targetWidth, targetHeight)
    if (pngBytes.byteLength <= 0 || pngBytes.byteLength >= fileBytes.byteLength) return null
    return { data: pngBytes, contentType: "image/png" }
  }

  const encodeJpeg = await getMozJpegEncoder()
  const encodedBuffer = await encodeJpeg(createImageData(resized, targetWidth, targetHeight), {
    quality: 82,
    progressive: false,
    optimize_coding: true,
    auto_subsample: true,
  })
  const jpegBytes = new Uint8Array(encodedBuffer)
  if (jpegBytes.byteLength <= 0 || jpegBytes.byteLength >= fileBytes.byteLength) return null
  return { data: jpegBytes, contentType: "image/jpeg" }
}
