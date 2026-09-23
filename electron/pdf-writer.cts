/**
 * 原生 PDF 1.7 二进制组装内核（零第三方 PDF 库依赖，仅使用 Node 内置 zlib）。
 *
 * 关键特性（严格遵循 ISO 32000-1）：
 * 1) 支持 PDF 1.5+ 对象流（/ObjStm）与压缩交叉引用流（/XRef），大幅压缩文档骨架开销；
 * 2) 支持 Image XObject 全局去重、/Indexed 调色板、/DecodeParms (PNG Predictor 15)、/Mask 与 /SMask；
 * 3) 支持 Form XObject 全局去重（供文字矢量轮廓、形状、手绘、SVG 全文档跨页与平铺复用）；
 * 4) 支持 ExtGState（/ca /CA）原生透明度，彻底规避光栅化。
 */

import * as zlib from "node:zlib"

/** PDF 矩阵 [a, b, c, d, e, f] */
export type PdfMatrix = [number, number, number, number, number, number]

export interface PdfSmaskSpec {
  width: number
  height: number
  bitsPerComponent: number
  filter: "/FlateDecode"
  data: Uint8Array
  decodeParms?: Record<string, number>
}

export type PdfColorSpaceSpec =
  | "/DeviceRGB"
  | "/DeviceGray"
  | "/DeviceCMYK"
  | { indexed: { hival: number; palette: Uint8Array } }

export interface PdfImageSpec {
  width: number
  height: number
  bitsPerComponent: number
  colorSpace: PdfColorSpaceSpec
  filter: "/DCTDecode" | "/FlateDecode"
  data: Uint8Array
  decodeParms?: Record<string, number>
  decode?: number[]
  mask?: number[]
  smask?: PdfSmaskSpec
}

export interface PdfRegisteredImage {
  name: string
  width: number
  height: number
}

export interface PdfFormXObjectSpec {
  bbox: [number, number, number, number]
  content: string
  extGStates?: string[]
  xObjects?: string[]
}

/** 格式化数字：最多保留 4 位小数，去掉多余尾零和 -0 */
export function fmt(value: number): string {
  if (!Number.isFinite(value)) return "0"
  const rounded = Math.round(value * 10000) / 10000
  if (Math.abs(rounded) < 1e-7) return "0"
  const text = rounded.toFixed(4)
  return text.includes(".") ? text.replace(/\.?0+$/, "") : text
}

/** 矩阵乘法 m1 * m2（列向量变换顺序：先施加 m2，再施加 m1） */
export function mulMatrix(m1: PdfMatrix, m2: PdfMatrix): PdfMatrix {
  return [
    m1[0] * m2[0] + m1[2] * m2[1],
    m1[1] * m2[0] + m1[3] * m2[1],
    m1[0] * m2[2] + m1[2] * m2[3],
    m1[1] * m2[2] + m1[3] * m2[3],
    m1[0] * m2[4] + m1[2] * m2[5] + m1[4],
    m1[1] * m2[4] + m1[3] * m2[5] + m1[5],
  ]
}

export function translateMatrix(tx: number, ty: number): PdfMatrix {
  return [1, 0, 0, 1, tx, ty]
}

export function scaleMatrix(sx: number, sy: number): PdfMatrix {
  return [sx, 0, 0, sy, 0, 0]
}

/** PDF Y-up 坐标系下，视觉上的顺时针旋转角度 deg（对应数学弧度 -deg） */
export function rotateClockwiseMatrix(deg: number): PdfMatrix {
  const rad = (-deg * Math.PI) / 180
  const cos = Math.cos(rad)
  const sin = Math.sin(rad)
  return [cos, sin, -sin, cos, 0, 0]
}

export function matrixToPdfOp(m: PdfMatrix): string {
  return `${fmt(m[0])} ${fmt(m[1])} ${fmt(m[2])} ${fmt(m[3])} ${fmt(m[4])} ${fmt(m[5])} cm`
}

/** #rrggbb → [0..1, 0..1, 0..1] */
export function hexToRgb(hex: string | undefined, fallback: [number, number, number] = [0, 0, 0]): [number, number, number] {
  if (!hex || !/^#[0-9a-fA-F]{6}$/.test(hex)) return fallback
  const r = parseInt(hex.slice(1, 3), 16) / 255
  const g = parseInt(hex.slice(3, 5), 16) / 255
  const b = parseInt(hex.slice(5, 7), 16) / 255
  return [r, g, b]
}

function serializeDictEntries(entries: Record<string, string | number | undefined>): string {
  const parts: string[] = []
  for (const [key, value] of Object.entries(entries)) {
    if (value === undefined) continue
    parts.push(`/${key} ${value}`)
  }
  return `<< ${parts.join(" ")} >>`
}

function serializeDecodeParms(parms: Record<string, number> | undefined): string | undefined {
  if (!parms) return undefined
  const parts = Object.entries(parms).map(([key, value]) => `/${key} ${Math.trunc(value)}`)
  return parts.length > 0 ? `<< ${parts.join(" ")} >>` : undefined
}

interface StreamObjectRecord {
  id: number
  dictText: string
  data: Uint8Array
}

interface CompressedObjectRecord {
  id: number
  body: string
}

interface PageRecord {
  pageObjId: number
  contentObjId: number
  widthPt: number
  heightPt: number
  usedXObjects: string[]
  usedExtGStates: string[]
}

const OBJSTM_MAX_OBJECTS = 200

/**
 * 原生 PDF 1.7 文档构造器：
 * - 对象 ID 布局：1 = Catalog, 2 = Pages, 后续按需分配
 * - 流对象直接作为顶层间接对象输出，非流字典/数组对象归入 /ObjStm 压缩
 */
export class PdfDocumentBuilder {
  private nextObjId = 3
  private readonly catalogObjId = 1
  private readonly pagesObjId = 2

  private readonly streams: StreamObjectRecord[] = []
  private readonly compressed: CompressedObjectRecord[] = []
  private readonly pages: PageRecord[] = []

  private readonly extGStates = new Map<string, { name: string; objId: number }>()
  private readonly extGStateNames = new Map<string, number>()

  private readonly images = new Map<string, { info: PdfRegisteredImage; objId: number }>()
  private readonly forms = new Map<string, { name: string; objId: number }>()
  private readonly xObjectNames = new Map<string, number>()

  private readonly paletteStreams = new Map<string, number>()
  private extCounter = 0
  private imgCounter = 0
  private formCounter = 0

  private allocId(): number {
    return this.nextObjId++
  }

  /** 注册透明度图形状态（按 4 位小数去重），返回 /GSn */
  registerExtGState(opacity: number): string {
    const clamped = Math.min(1, Math.max(0, Number.isFinite(opacity) ? opacity : 1))
    const key = clamped.toFixed(4)
    const existing = this.extGStates.get(key)
    if (existing) return existing.name

    const name = `/GS${++this.extCounter}`
    const objId = this.allocId()
    const opStr = fmt(clamped)
    this.compressed.push({
      id: objId,
      body: `<< /Type /ExtGState /ca ${opStr} /CA ${opStr} /BM /Normal >>`,
    })
    this.extGStates.set(key, { name, objId })
    this.extGStateNames.set(name, objId)
    return name
  }

  /** 注册调色板流（相同调色板字节只存一份） */
  private ensurePaletteObjId(palette: Uint8Array): number {
    const hashKey = Buffer.from(palette).toString("base64")
    const existing = this.paletteStreams.get(hashKey)
    if (existing !== undefined) return existing

    const objId = this.allocId()
    const compressed = zlib.deflateSync(palette, { level: 9 })
    // 如果压缩后反而变大（极短调色板），则不压缩
    const useFlate = compressed.length < palette.length
    const data = useFlate ? compressed : palette
    const dictText = serializeDictEntries({
      Length: data.length,
      Filter: useFlate ? "/FlateDecode" : undefined,
    })
    this.streams.push({ id: objId, dictText, data })
    this.paletteStreams.set(hashKey, objId)
    return objId
  }

  /** 按 dedupeKey 全局注册 Image XObject（含可选 SMask） */
  registerImage(dedupeKey: string, spec: PdfImageSpec): PdfRegisteredImage {
    const existing = this.images.get(dedupeKey)
    if (existing) return existing.info

    let smaskObjId: number | undefined
    if (spec.smask) {
      smaskObjId = this.allocId()
      const smaskDict = serializeDictEntries({
        Type: "/XObject",
        Subtype: "/Image",
        Width: Math.trunc(spec.smask.width),
        Height: Math.trunc(spec.smask.height),
        ColorSpace: "/DeviceGray",
        BitsPerComponent: Math.trunc(spec.smask.bitsPerComponent),
        Filter: spec.smask.filter,
        DecodeParms: serializeDecodeParms(spec.smask.decodeParms),
        Length: spec.smask.data.length,
      })
      this.streams.push({ id: smaskObjId, dictText: smaskDict, data: spec.smask.data })
    }

    let colorSpaceText: string
    if (typeof spec.colorSpace === "string") {
      colorSpaceText = spec.colorSpace
    } else {
      const paletteId = this.ensurePaletteObjId(spec.colorSpace.indexed.palette)
      colorSpaceText = `[/Indexed /DeviceRGB ${Math.trunc(spec.colorSpace.indexed.hival)} ${paletteId} 0 R]`
    }

    const objId = this.allocId()
    const name = `/Im${++this.imgCounter}`
    const dictText = serializeDictEntries({
      Type: "/XObject",
      Subtype: "/Image",
      Width: Math.trunc(spec.width),
      Height: Math.trunc(spec.height),
      ColorSpace: colorSpaceText,
      BitsPerComponent: Math.trunc(spec.bitsPerComponent),
      Filter: spec.filter,
      DecodeParms: serializeDecodeParms(spec.decodeParms),
      Decode: spec.decode ? `[${spec.decode.map((v) => fmt(v)).join(" ")}]` : undefined,
      Mask: spec.mask ? `[${spec.mask.map((v) => Math.trunc(v)).join(" ")}]` : undefined,
      SMask: smaskObjId !== undefined ? `${smaskObjId} 0 R` : undefined,
      Length: spec.data.length,
    })
    this.streams.push({ id: objId, dictText, data: spec.data })

    const info: PdfRegisteredImage = { name, width: spec.width, height: spec.height }
    this.images.set(dedupeKey, { info, objId })
    this.xObjectNames.set(name, objId)
    return info
  }

  /** 按 dedupeKey 全局注册矢量 Form XObject */
  registerFormXObject(dedupeKey: string, spec: PdfFormXObjectSpec): string {
    const existing = this.forms.get(dedupeKey)
    if (existing) return existing.name

    const objId = this.allocId()
    const name = `/Fm${++this.formCounter}`
    const rawBytes = Buffer.from(spec.content, "utf8")
    const compressed = zlib.deflateSync(rawBytes, { level: 9 })
    const useFlate = compressed.length < rawBytes.length
    const data = useFlate ? compressed : rawBytes

    const resourcesParts: string[] = []
    const gsEntries = (spec.extGStates ?? [])
      .map((gsName) => {
        const id = this.extGStateNames.get(gsName)
        return id !== undefined ? `${gsName} ${id} 0 R` : ""
      })
      .filter(Boolean)
    if (gsEntries.length > 0) resourcesParts.push(`/ExtGState << ${gsEntries.join(" ")} >>`)

    const xoEntries = (spec.xObjects ?? [])
      .map((xoName) => {
        const id = this.xObjectNames.get(xoName)
        return id !== undefined ? `${xoName} ${id} 0 R` : ""
      })
      .filter(Boolean)
    if (xoEntries.length > 0) resourcesParts.push(`/XObject << ${xoEntries.join(" ")} >>`)

    const resourcesText = resourcesParts.length > 0 ? `<< ${resourcesParts.join(" ")} >>` : "<< >>"
    const bboxText = `[${spec.bbox.map((v) => fmt(v)).join(" ")}]`

    const dictText = serializeDictEntries({
      Type: "/XObject",
      Subtype: "/Form",
      FormType: 1,
      BBox: bboxText,
      Resources: resourcesText,
      Filter: useFlate ? "/FlateDecode" : undefined,
      Length: data.length,
    })
    this.streams.push({ id: objId, dictText, data })
    this.forms.set(dedupeKey, { name, objId })
    this.xObjectNames.set(name, objId)
    return name
  }

  /** 添加一页（内容流使用 FlateDecode level 9 压缩） */
  addPage(
    widthPt: number,
    heightPt: number,
    content: string,
    usedResources: { xObjects: string[]; extGStates: string[] },
  ): void {
    const pageObjId = this.allocId()
    const contentObjId = this.allocId()
    const rawBytes = Buffer.from(content, "utf8")
    const compressed = zlib.deflateSync(rawBytes, { level: 9 })
    const useFlate = compressed.length < rawBytes.length
    const data = useFlate ? compressed : rawBytes

    const contentDict = serializeDictEntries({
      Filter: useFlate ? "/FlateDecode" : undefined,
      Length: data.length,
    })
    this.streams.push({ id: contentObjId, dictText: contentDict, data })

    this.pages.push({
      pageObjId,
      contentObjId,
      widthPt,
      heightPt,
      usedXObjects: Array.from(new Set(usedResources.xObjects)),
      usedExtGStates: Array.from(new Set(usedResources.extGStates)),
    })
  }

  /** 序列化整份 PDF 1.7（含 /ObjStm + /XRef 压缩交叉引用流） */
  toBuffer(): Buffer {
    const compressedObjects: CompressedObjectRecord[] = [...this.compressed]
    const kidRefs = this.pages.map((p) => `${p.pageObjId} 0 R`).join(" ")

    // 1: Catalog, 2: Pages
    compressedObjects.push({
      id: this.catalogObjId,
      body: `<< /Type /Catalog /Pages ${this.pagesObjId} 0 R >>`,
    })
    compressedObjects.push({
      id: this.pagesObjId,
      body: `<< /Type /Pages /Count ${this.pages.length} /Kids [${kidRefs}] >>`,
    })

    // Page dictionaries
    for (const page of this.pages) {
      const box = `[0 0 ${fmt(page.widthPt)} ${fmt(page.heightPt)}]`
      const resParts: string[] = []
      const xoEntries = page.usedXObjects
        .map((name) => {
          const id = this.xObjectNames.get(name)
          return id !== undefined ? `${name} ${id} 0 R` : ""
        })
        .filter(Boolean)
      if (xoEntries.length > 0) resParts.push(`/XObject << ${xoEntries.join(" ")} >>`)

      const gsEntries = page.usedExtGStates
        .map((name) => {
          const id = this.extGStateNames.get(name)
          return id !== undefined ? `${name} ${id} 0 R` : ""
        })
        .filter(Boolean)
      if (gsEntries.length > 0) resParts.push(`/ExtGState << ${gsEntries.join(" ")} >>`)

      const resources = resParts.length > 0 ? `<< ${resParts.join(" ")} >>` : "<< >>"
      compressedObjects.push({
        id: page.pageObjId,
        body: `<< /Type /Page /Parent ${this.pagesObjId} 0 R /MediaBox ${box} /CropBox ${box} /Resources ${resources} /Contents ${page.contentObjId} 0 R >>`,
      })
    }

    // 升序排列便于对象流内部二分索引
    compressedObjects.sort((a, b) => a.id - b.id)

    // 把非流对象打包进一个或多个 /ObjStm
    const objStmStreams: StreamObjectRecord[] = []
    type XRefEntry = { type: 0 | 1 | 2; field2: number; field3: number }
    const xrefMap = new Map<number, XRefEntry>()

    for (let i = 0; i < compressedObjects.length; i += OBJSTM_MAX_OBJECTS) {
      const batch = compressedObjects.slice(i, i + OBJSTM_MAX_OBJECTS)
      const objStmId = this.allocId()
      const headerParts: string[] = []
      const bodyParts: Buffer[] = []
      let bodyOffset = 0

      for (let indexInStm = 0; indexInStm < batch.length; indexInStm++) {
        const item = batch[indexInStm]
        headerParts.push(`${item.id} ${bodyOffset}`)
        const chunk = Buffer.from(`${item.body}\n`, "utf8")
        bodyParts.push(chunk)
        bodyOffset += chunk.length
        xrefMap.set(item.id, { type: 2, field2: objStmId, field3: indexInStm })
      }

      const headerStr = `${headerParts.join(" ")}\n`
      const headerBuf = Buffer.from(headerStr, "utf8")
      const rawStream = Buffer.concat([headerBuf, ...bodyParts])
      const deflated = zlib.deflateSync(rawStream, { level: 9 })
      const useFlate = deflated.length < rawStream.length
      const data = useFlate ? deflated : rawStream

      const dictText = serializeDictEntries({
        Type: "/ObjStm",
        N: batch.length,
        First: headerBuf.length,
        Filter: useFlate ? "/FlateDecode" : undefined,
        Length: data.length,
      })
      objStmStreams.push({ id: objStmId, dictText, data })
    }

    // 合并所有顶层流对象并按对象号升序写出
    const topLevelStreams = [...this.streams, ...objStmStreams].sort((a, b) => a.id - b.id)
    const chunks: Buffer[] = []
    let cursor = 0
    const pushBuf = (buf: Buffer) => {
      chunks.push(buf)
      cursor += buf.length
    }

    // PDF 1.7 文件头 + 4 字节高位二进制注释
    pushBuf(Buffer.from([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37, 0x0a, 0x25, 0xe2, 0xe3, 0xcf, 0xd3, 0x0a]))

    for (const stream of topLevelStreams) {
      xrefMap.set(stream.id, { type: 1, field2: cursor, field3: 0 })
      pushBuf(Buffer.from(`${stream.id} 0 obj\n${stream.dictText}\nstream\n`, "utf8"))
      pushBuf(Buffer.isBuffer(stream.data) ? stream.data : Buffer.from(stream.data))
      pushBuf(Buffer.from("\nendstream\nendobj\n", "utf8"))
    }

    // 分配 XRef 流对象 ID
    const xrefObjId = this.allocId()
    const xrefOffset = cursor
    xrefMap.set(xrefObjId, { type: 1, field2: xrefOffset, field3: 0 })

    const totalSize = xrefObjId + 1
    // 根据最大 offset 决定 field2 字节数（4 字节覆盖至 4GB）
    const field2Bytes = Math.max(xrefOffset, xrefObjId) > 0xffffffff ? 6 : 4
    const field3Bytes = 2
    const rowWidth = 1 + field2Bytes + field3Bytes
    const rawXref = Buffer.alloc(totalSize * rowWidth)

    // Object 0: free entry
    rawXref[0] = 0
    rawXref.writeUIntBE(0, 1, field2Bytes)
    rawXref.writeUInt16BE(0xffff, 1 + field2Bytes)

    for (let id = 1; id < totalSize; id++) {
      const entry = xrefMap.get(id) ?? { type: 0 as const, field2: 0, field3: 0xffff }
      const base = id * rowWidth
      rawXref[base] = entry.type
      rawXref.writeUIntBE(entry.field2, base + 1, field2Bytes)
      rawXref.writeUInt16BE(entry.field3, base + 1 + field2Bytes)
    }

    const compressedXref = zlib.deflateSync(rawXref, { level: 9 })
    const useFlateXref = compressedXref.length < rawXref.length
    const xrefData = useFlateXref ? compressedXref : rawXref

    const xrefDict = serializeDictEntries({
      Type: "/XRef",
      Size: totalSize,
      Root: `${this.catalogObjId} 0 R`,
      W: `[1 ${field2Bytes} ${field3Bytes}]`,
      Filter: useFlateXref ? "/FlateDecode" : undefined,
      Length: xrefData.length,
    })

    pushBuf(Buffer.from(`${xrefObjId} 0 obj\n${xrefDict}\nstream\n`, "utf8"))
    pushBuf(xrefData)
    pushBuf(Buffer.from(`\nendstream\nendobj\nstartxref\n${xrefOffset}\n%%EOF\n`, "utf8"))

    return Buffer.concat(chunks)
  }
}
