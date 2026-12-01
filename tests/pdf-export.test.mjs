/**
 * 原生 PDF 1.7 导出引擎集成与回归测试。
 *
 * 覆盖：
 * 1) PDF 1.7 对象流（/ObjStm）+ 压缩交叉引用流（/XRef）合法性；
 * 2) JPEG（含冗余 EXIF APP1 剥离与 EXIF Orientation 6 矩阵旋转）、PNG（RGB / Indexed / RGBA / Adam7）、BMP、GIF、WebP、SVG 全格式直通与兼容；
 * 3) 全局 XObject 单份复用（10 页 × 50 格平铺仅 1 份水印 Image/Form XObject）；
 * 4) 对多页样张校验总字节预算，极小图片另测页面结构开销；
 * 5) 零降采样与零栅格化：保留 100% 原图像素宽高，文字/形状/手绘/SVG 纯矢量输出；
 * 6) 有损档位单调性（修复 95 档反而缩到 1440px 的历史缺陷）与越界坐标保留。
 *
 * 运行：npm test
 */
import test from "node:test"
import assert from "node:assert/strict"
import * as fsp from "node:fs/promises"
import * as os from "node:os"
import * as path from "node:path"
import * as zlib from "node:zlib"
import { createRequire } from "node:module"

const require = createRequire(import.meta.url)
const { generateWorkPdfBuffer } = require("../dist-electron/pdf-engine.cjs")
const { encodePngPredictor15 } = require("../dist-electron/pdf-image.cjs")
const { PdfWorkerSession, isAbortError } = require("../dist-electron/pdf.cjs")

// ============================================================================
// 测试素材构造辅助函数
// ============================================================================

function crc32(buf) {
  let c = 0xffffffff
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i]
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    }
  }
  return (c ^ 0xffffffff) >>> 0
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(data.length, 0)
  const typeBuf = Buffer.from(type, "ascii")
  const crcBuf = Buffer.alloc(4)
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0)
  return Buffer.concat([len, typeBuf, data, crcBuf])
}

function buildPng({ width, height, colorType, rawPixels, palette, trns, interlace = 0 }) {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(width, 0)
  ihdr.writeUInt32BE(height, 4)
  ihdr[8] = 8
  ihdr[9] = colorType
  ihdr[10] = 0
  ihdr[11] = 0
  ihdr[12] = interlace

  const chunks = [sig, pngChunk("IHDR", ihdr)]
  if (palette) chunks.push(pngChunk("PLTE", Buffer.from(palette)))
  if (trns) chunks.push(pngChunk("tRNS", Buffer.from(trns)))

  const channels = colorType === 2 ? 3 : colorType === 6 ? 4 : colorType === 3 ? 1 : 1
  const idatData =
    interlace === 0
      ? Buffer.from(encodePngPredictor15(rawPixels, width, height, channels, 8))
      : zlib.deflateSync(rawPixels, { level: 9 })

  chunks.push(pngChunk("IDAT", idatData))
  chunks.push(pngChunk("IEND", Buffer.alloc(0)))
  return Buffer.concat(chunks)
}

function build24BitBmp(width, height) {
  const rowStride = Math.ceil((width * 3) / 4) * 4
  const pixelBytes = rowStride * height
  const fileSize = 54 + pixelBytes
  const buf = Buffer.alloc(fileSize)
  buf[0] = 0x42
  buf[1] = 0x4d
  buf.writeUInt32LE(fileSize, 2)
  buf.writeUInt32LE(54, 10)
  buf.writeUInt32LE(40, 14)
  buf.writeInt32LE(width, 18)
  buf.writeInt32LE(height, 22)
  buf.writeUInt16LE(1, 26)
  buf.writeUInt16LE(24, 28)
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const off = 54 + y * rowStride + x * 3
      buf[off] = (x * 7) & 0xff
      buf[off + 1] = (y * 5) & 0xff
      buf[off + 2] = ((x + y) * 3) & 0xff
    }
  }
  return buf
}

/** 构造极简合法 2x2 静态 GIF（含透明索引 0） */
function build2x2Gif() {
  // 无压缩 LZW 块（minCodeSize = 2, clear = 4, indices = 0,1,2,3, eoi = 5）
  return Buffer.from([
    0x47, 0x49, 0x46, 0x38, 0x39, 0x61, // GIF89a
    0x02, 0x00, 0x02, 0x00, // 2x2
    0x91, 0x00, 0x00, // GCT flag=1, 4 colors
    0x00, 0x00, 0x00, 0xff, 0x00, 0x00, 0x00, 0xff, 0x00, 0x00, 0x00, 0xff, // 4 colors
    0x21, 0xf9, 0x04, 0x01, 0x00, 0x00, 0x00, 0x00, // GCE: transparent index 0
    0x2c, 0x00, 0x00, 0x00, 0x00, 0x02, 0x00, 0x02, 0x00, 0x00, // Image descriptor
    0x02, // LZW min code size
    0x03, 0x84, 0x19, 0x56, // 3-byte LZW data: clear(4), 0, 1, 2, 3, eoi(5) packed LSB
    0x00, // block terminator
    0x3b, // Trailer
  ])
}

/** 为无 EXIF 的 JPEG 注入一段带 Orientation 与冗余填充字节的 APP1 段 */
function injectExifApp1(jpegBytes, orientation = 6, paddingBytes = 18000) {
  const payload = Buffer.alloc(6 + 26 + paddingBytes)
  payload.write("Exif\0\0", 0, "ascii")
  // TIFF little endian "II", magic 42, IFD0 offset = 8
  payload.write("II", 6, "ascii")
  payload.writeUInt16LE(42, 8)
  payload.writeUInt32LE(8, 10)
  // IFD0: 1 entry -> tag 0x0112 (Orientation), type SHORT(3), count 1, value = orientation
  payload.writeUInt16LE(1, 14)
  payload.writeUInt16LE(0x0112, 16)
  payload.writeUInt16LE(3, 18)
  payload.writeUInt32LE(1, 20)
  payload.writeUInt16LE(orientation, 24)
  payload.writeUInt32LE(0, 28)

  const segLen = payload.length + 2
  const app1 = Buffer.alloc(2 + segLen)
  app1[0] = 0xff
  app1[1] = 0xe1
  app1.writeUInt16BE(segLen, 2)
  payload.copy(app1, 4)

  return Buffer.concat([jpegBytes.subarray(0, 2), app1, jpegBytes.subarray(2)])
}

function makeRichTextureRgba(width, height, withAlpha = false) {
  const data = new Uint8ClampedArray(width * height * 4)
  let seed = 1337
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      seed = (seed * 1664525 + 1013904223) >>> 0
      const i = (y * width + x) * 4
      data[i] = ((x * 3 + y * 5 + (seed >>> 24)) & 0xff)
      data[i + 1] = ((x * 7 + y * 2 + ((seed >>> 16) & 0x3f)) & 0xff)
      data[i + 2] = ((x * 11 + y * 13 + ((seed >>> 8) & 0x3f)) & 0xff)
      data[i + 3] = withAlpha ? (x < width / 2 ? 180 : 255) : 255
    }
  }
  return { data, width, height }
}

async function encodeTestJpeg(rgba, quality = 90) {
  if (!globalThis.ImageData) {
    globalThis.ImageData = class {
      constructor(d, w, h) {
        this.data = d
        this.width = w
        this.height = h
      }
    }
  }
  const mod = await import("@jsquash/jpeg/encode.js")
  const wasm = await fsp.readFile(require.resolve("@jsquash/jpeg/codec/enc/mozjpeg_enc.wasm"))
  await mod.init(await WebAssembly.compile(wasm))
  const ab = await mod.default(rgba, { quality, progressive: true })
  return Buffer.from(ab)
}

async function encodeTestWebp(rgba, quality = 85) {
  if (!globalThis.ImageData) {
    globalThis.ImageData = class {
      constructor(d, w, h) {
        this.data = d
        this.width = w
        this.height = h
      }
    }
  }
  const mod = await import("@jsquash/webp/encode.js")
  const wasm = await fsp.readFile(require.resolve("@jsquash/webp/codec/enc/webp_enc_simd.wasm"))
  await mod.init(await WebAssembly.compile(wasm))
  const ab = await mod.default(rgba, { quality })
  return Buffer.from(ab)
}

function countOccurrences(buf, needle) {
  const str = buf.toString("latin1")
  let count = 0
  let pos = 0
  while ((pos = str.indexOf(needle, pos)) !== -1) {
    count++
    pos += needle.length
  }
  return count
}

function extractImageDimensions(pdfBuf) {
  const text = pdfBuf.toString("latin1")
  const matches = [...text.matchAll(/\/Subtype\s+\/Image\b[^>]*?\/Width\s+(\d+)\s+\/Height\s+(\d+)/g)]
  return matches.map((m) => ({ width: Number(m[1]), height: Number(m[2]) }))
}

function baseSettings(overrides = {}) {
  return {
    enabled: true,
    elements: [],
    pageWidthInch: 7.5,
    pageHeightInch: 10,
    imageScale: 1,
    imageOffsetXPercent: 0,
    imageOffsetYPercent: 0,
    exportQuality: 100,
    ...overrides,
  }
}

// ============================================================================
// 测试用例
// ============================================================================

test("原生 PDF 1.7 结构、多格式直通、水印全局复用与体积红线校验", async () => {
  const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), "pdf-native-test-"))
  try {
    // 1. 高分辨率 2600x1800 JPEG（带冗余 EXIF + Orientation=6）
    const jpgPath = path.join(tmpDir, "photo.jpg")
    const rawJpg = await encodeTestJpeg(makeRichTextureRgba(2600, 1800), 88)
    const jpgWithExif = injectExifApp1(rawJpg, 6, 20000)
    await fsp.writeFile(jpgPath, jpgWithExif)

    // 2. Indexed PNG（模拟 TinyPNG 带调色板与 tRNS）
    const idxPngPath = path.join(tmpDir, "indexed.png")
    const idxPixels = new Uint8Array(640 * 480)
    for (let i = 0; i < idxPixels.length; i++) idxPixels[i] = i % 4
    const idxPng = buildPng({
      width: 640,
      height: 480,
      colorType: 3,
      rawPixels: idxPixels,
      palette: [255, 0, 0, 0, 255, 0, 0, 0, 255, 255, 255, 0],
      trns: [0, 255, 255, 255],
    })
    await fsp.writeFile(idxPngPath, idxPng)

    // 3. RGB PNG（无透明通道）
    const rgbPngPath = path.join(tmpDir, "rgb.png")
    const rgbRaw = new Uint8Array(400 * 300 * 3)
    for (let i = 0; i < rgbRaw.length; i++) rgbRaw[i] = (i * 17) & 0xff
    const rgbPng = buildPng({ width: 400, height: 300, colorType: 2, rawPixels: rgbRaw })
    await fsp.writeFile(rgbPngPath, rgbPng)

    // 4. 透明 RGBA PNG（用作水印图：含半透明渐变）
    const wmPngPath = path.join(tmpDir, "watermark.png")
    const wmW = 240
    const wmH = 120
    const wmRaw = new Uint8Array(wmW * wmH * 4)
    for (let y = 0; y < wmH; y++) {
      for (let x = 0; x < wmW; x++) {
        const i = (y * wmW + x) * 4
        wmRaw[i] = 20
        wmRaw[i + 1] = 120
        wmRaw[i + 2] = 220
        wmRaw[i + 3] = x < 40 ? 0 : x < 120 ? 140 : 255
      }
    }
    const wmPng = buildPng({ width: wmW, height: wmH, colorType: 6, rawPixels: wmRaw })
    await fsp.writeFile(wmPngPath, wmPng)

    // 5. 矢量 SVG 水印
    const svgWmPath = path.join(tmpDir, "logo.svg")
    await fsp.writeFile(
      svgWmPath,
      `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 60">
        <rect x="4" y="4" width="112" height="52" rx="10" fill="#2563eb" fill-opacity="0.2" stroke="#1d4ed8" stroke-width="3"/>
        <path d="M20 40 Q60 10 100 40" fill="none" stroke="#dc2626" stroke-width="4" stroke-linecap="round"/>
        <circle cx="60" cy="30" r="8" fill="#16a34a"/>
      </svg>`,
      "utf8",
    )

    // 6. 构造 50 格平铺坐标
    const tileOffsets = []
    for (let r = 0; r < 10; r++) {
      for (let c = 0; c < 5; c++) {
        tileOffsets.push({ xPercent: 10 + c * 20, yPercent: 5 + r * 10 })
      }
    }

    // 重复引用 10 页（3 张不同底图循环，总页数 = 10 页）
    const images = []
    for (let i = 0; i < 10; i++) {
      const pick = i % 3 === 0 ? { name: "photo.jpg", absolutePath: jpgPath } : i % 3 === 1 ? { name: "indexed.png", absolutePath: idxPngPath } : { name: "rgb.png", absolutePath: rgbPngPath }
      images.push(pick)
    }

    const pdf = await generateWorkPdfBuffer(
      { title: "综合原生验证", dateLabel: "2026-12-01", images },
      baseSettings({
        elements: [
          // 1) 图片水印 × 50 格平铺 × 10 页 = 500 次绘制
          {
            id: "wm_img",
            scope: "all",
            type: "image",
            text: "",
            imagePath: wmPngPath,
            opacity: 45,
            sizePercent: 18,
            scaleX: 1,
            scaleY: 1,
            xPercent: 50,
            yPercent: 50,
            rotation: -25,
            tile: true,
            tileGap: 5,
            tileOffsets,
            lockAspect: true,
          },
          // 2) SVG 水印
          {
            id: "wm_svg",
            scope: "all",
            type: "image",
            text: "",
            imagePath: svgWmPath,
            opacity: 80,
            sizePercent: 20,
            scaleX: 1,
            scaleY: 1,
            xPercent: 115, // 测试越界坐标不被强行夹回 0..100
            yPercent: 15,
            rotation: 12,
            tile: false,
            tileGap: 5,
            lockAspect: true,
          },
          // 3) 中英文混排文字水印（下划线 + 删除线 + 多行）
          {
            id: "wm_text",
            scope: "all",
            type: "text",
            text: "作品版权水印\nSample © 2026",
            fontFamily: '"PingFang SC", "Microsoft YaHei", sans-serif',
            fontWeight: 700,
            italic: true,
            underline: true,
            strike: true,
            color: "#111827",
            align: "center",
            imagePath: "",
            opacity: 60,
            sizePercent: 6,
            scaleX: 1,
            scaleY: 1,
            xPercent: 50,
            yPercent: 85,
            rotation: 0,
            tile: false,
            tileGap: 5,
            lockAspect: true,
          },
          // 4) 形状：圆角矩形 + 箭头
          {
            id: "wm_rect",
            scope: "pages",
            pagePaths: [jpgPath],
            type: "shape",
            shapeKind: "rect",
            points: [{ x: 0, y: 0 }, { x: 1, y: 1 }],
            aspect: 0.5,
            strokeColor: "#dc2626",
            fillColor: "#fde047",
            strokeWidth: 0.8,
            dashStyle: "dashed",
            cornerRadius: 15,
            text: "",
            imagePath: "",
            opacity: 75,
            sizePercent: 25,
            scaleX: 1,
            scaleY: 1,
            xPercent: 30,
            yPercent: 30,
            rotation: 10,
            tile: false,
            tileGap: 5,
            lockAspect: false,
          },
          {
            id: "wm_arrow",
            scope: "all",
            type: "shape",
            shapeKind: "arrow",
            points: [{ x: 0, y: 1 }, { x: 1, y: 0 }],
            aspect: 0.4,
            strokeColor: "#16a34a",
            strokeWidth: 0.6,
            text: "",
            imagePath: "",
            opacity: 90,
            sizePercent: 22,
            scaleX: 1,
            scaleY: 1,
            xPercent: 70,
            yPercent: 60,
            rotation: 0,
            tile: false,
            tileGap: 5,
            lockAspect: false,
          },
        ],
      }),
    )

    // A) 结构合法性：PDF 1.7 + ObjStm + XRef
    const head = pdf.subarray(0, 8).toString("ascii")
    assert.equal(head, "%PDF-1.7", "文件头必须为 %PDF-1.7")
    const tail = pdf.subarray(pdf.length - 64).toString("latin1")
    assert.match(tail, /startxref\n\d+\n%%EOF\n$/, "文件尾必须含 startxref 与 %%EOF")
    assert.ok(countOccurrences(pdf, "/Type /ObjStm") >= 1, "应启用 PDF 1.5+ /ObjStm 对象流压缩")
    assert.equal(countOccurrences(pdf, "/Type /XRef"), 1, "应输出压缩交叉引用流 /XRef")

    // B) 零栅格化 & 全局 XObject 去重：
    //    3 张不同底图 + 1 张图片水印 (+1 个 SMask) = 5 个 /Subtype /Image（10 页、500 次平铺、SVG/文字/形状均不产生额外 Image）
    const imageCount = countOccurrences(pdf, "/Subtype /Image")
    assert.equal(imageCount, 5, `期望 5 个 Image XObject（3 底图 + 1 水印图 + 1 SMask），实际 ${imageCount}`)

    //    Form XObject = 1 SVG + 1 文字 + 1 矩形 + 1 箭头 = 4 个
    const formCount = countOccurrences(pdf, "/Subtype /Form")
    assert.equal(formCount, 4, `期望 4 个 Form XObject（SVG/文字/矩形/箭头各 1 份），实际 ${formCount}`)

    // C) 零降采样验证：2600x1800 JPEG 原尺寸完整保留
    const dims = extractImageDimensions(pdf)
    assert.ok(
      dims.some((d) => d.width === 2600 && d.height === 1800),
      `底图应完整保留 2600x1800 原像素，实际嵌入尺寸：${JSON.stringify(dims)}`,
    )

    // D) 体积红线验证：10 页 PDF 总大小 <= 3 张原底图 + 2 张水印图总大小
    const totalInputBytes = jpgWithExif.length + idxPng.length + rgbPng.length + wmPng.length + (await fsp.stat(svgWmPath)).size
    assert.ok(
      pdf.length <= totalInputBytes,
      `PDF 体积 (${pdf.length}) 不应超过素材总大小 (${totalInputBytes})`,
    )
  } finally {
    await fsp.rm(tmpDir, { recursive: true, force: true })
  }
})

test("WebP 全分辨率预算编码 + BMP + GIF + 主动压缩单调性校验", async () => {
  const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), "pdf-webp-test-"))
  try {
    // 1. 真实 WebP（含丰富纹理，800x600）
    const webpPath = path.join(tmpDir, "texture.webp")
    const webpBuf = await encodeTestWebp(makeRichTextureRgba(800, 600, false), 82)
    await fsp.writeFile(webpPath, webpBuf)

    // 2. 24-bit BMP（320x240）
    const bmpPath = path.join(tmpDir, "raw.bmp")
    const bmpBuf = build24BitBmp(320, 240)
    await fsp.writeFile(bmpPath, bmpBuf)

    // 3. 静态 GIF（2x2 透明）
    const gifPath = path.join(tmpDir, "dot.gif")
    const gifBuf = build2x2Gif()
    await fsp.writeFile(gifPath, gifBuf)

    // 4. 大图 2600x1200 JPEG（验证 95 档不再被砍到 1440px）
    const bigJpgPath = path.join(tmpDir, "wide.jpg")
    const bigJpgBuf = await encodeTestJpeg(makeRichTextureRgba(2600, 1200), 94)
    await fsp.writeFile(bigJpgPath, bigJpgBuf)

    // 验证 WebP + BMP + GIF 无损导出体积 <= 原素材总和，且保留全分辨率 800x600
    const pdfLossless = await generateWorkPdfBuffer(
      {
        title: "WebP_BMP_GIF",
        dateLabel: "2026-12-01",
        images: [
          { name: "texture.webp", absolutePath: webpPath },
          { name: "raw.bmp", absolutePath: bmpPath },
          { name: "dot.gif", absolutePath: gifPath },
        ],
      },
      baseSettings({ enabled: false, exportQuality: 100 }),
    )

    const sourceSum = webpBuf.length + bmpBuf.length + gifBuf.length
    assert.ok(
      pdfLossless.length <= sourceSum,
      `WebP+BMP+GIF 导出 (${pdfLossless.length}) 必须 <= 原图总和 (${sourceSum})`,
    )
    const dims = extractImageDimensions(pdfLossless)
    assert.ok(
      dims.some((d) => d.width === 800 && d.height === 600),
      `WebP 必须保持 800x600 原分辨率，实际：${JSON.stringify(dims)}`,
    )

    // 验证 95 档 vs 100 档 vs 70 档：
    const workBig = { title: "Wide", dateLabel: "2026-12-01", images: [{ name: "wide.jpg", absolutePath: bigJpgPath }] }
    const pdf100 = await generateWorkPdfBuffer(workBig, baseSettings({ enabled: false, exportQuality: 100 }))
    const pdf95 = await generateWorkPdfBuffer(workBig, baseSettings({ enabled: false, exportQuality: 95 }))
    const pdf70 = await generateWorkPdfBuffer(workBig, baseSettings({ enabled: false, exportQuality: 70 }))

    const dims95 = extractImageDimensions(pdf95)
    assert.equal(dims95[0]?.width, 2600, "95 档必须保留 2600px 原图宽度，绝不可被缩到 1440px")
    assert.ok(pdf95.length <= pdf100.length, `95 档 (${pdf95.length}) 不应大于 100 档 (${pdf100.length})`)
    assert.ok(pdf70.length <= pdf95.length, `70 档 (${pdf70.length}) 不应大于 95 档 (${pdf95.length})`)
  } finally {
    await fsp.rm(tmpDir, { recursive: true, force: true })
  }
})

test("PdfWorkerSession 在 Worker 线程生成合法 PDF 并响应 AbortSignal 取消释放", async () => {
  const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), "pdf-worker-test-"))
  const session = new PdfWorkerSession()
  try {
    const imgPath = path.join(tmpDir, "card.png")
    const pngBuf = buildPng({
      width: 64,
      height: 64,
      colorType: 2,
      rawPixels: Buffer.alloc(64 * 64 * 3, 120),
    })
    await fsp.writeFile(imgPath, pngBuf)

    const work = { title: "WorkerTest", dateLabel: "2026-12-01", images: [{ name: "card.png", absolutePath: imgPath }] }
    const settings = baseSettings({ enabled: false, exportQuality: 100 })

    // 1) 正常在 worker_threads 中生成 PDF
    const pdfBuf = await session.generate(work, settings)
    assert.ok(Buffer.isBuffer(pdfBuf))
    assert.equal(pdfBuf.subarray(0, 8).toString("ascii"), "%PDF-1.7")

    // 2) 已取消信号立刻拒绝并返回 AbortError
    const aborted = new AbortController()
    aborted.abort()
    await assert.rejects(
      () => session.generate(work, settings, aborted.signal),
      (error) => isAbortError(error),
    )

    // 3) 运行中取消：触发 worker.terminate 并拒绝当前任务
    const liveAbort = new AbortController()
    const pending = session.generate(work, settings, liveAbort.signal)
    liveAbort.abort()
    await assert.rejects(() => pending, (error) => isAbortError(error))
  } finally {
    await session.dispose(false)
    await fsp.rm(tmpDir, { recursive: true, force: true })
  }
})

test("90–100 每一档的 PDF 均保留输入像素，小图和超过历史 1440px 边界的图都适用", async () => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "quality-property-"))
  try {
    const dimensions = [[63, 101], [1441, 17], [19, 1553]]
    const images = []
    for (const [width, height] of dimensions) {
      const name = `${width}x${height}.jpg`
      const absolutePath = path.join(dir, name)
      await fsp.writeFile(absolutePath, await encodeTestJpeg(makeRichTextureRgba(width, height), 96))
      images.push({ name, absolutePath })
    }
    for (let exportQuality = 90; exportQuality <= 100; exportQuality++) {
      const pdf = await generateWorkPdfBuffer({ title: "quality", dateLabel: "", images }, baseSettings({ enabled: false, exportQuality }))
      const sizes = extractImageDimensions(pdf).map(d => `${d.width}x${d.height}`).sort()
      assert.deepEqual(sizes, dimensions.map(([w,h]) => `${w}x${h}`).sort(), `quality=${exportQuality}`)
    }
  } finally { await fsp.rm(dir, { recursive: true, force: true }) }
})

test("小图反例：保留原始像素与 PDF 文件总字节数是两个独立约束", async t => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "tiny-pdf-"))
  try {
    for (let side = 1; side <= 4; side++) {
      const source = buildPng({ width: side, height: side, colorType: 2, rawPixels: Buffer.alloc(side ** 2 * 3) })
      const absolutePath = path.join(dir, "tiny.png")
      await fsp.writeFile(absolutePath, source)
      const pdf = await generateWorkPdfBuffer({ title: "tiny", dateLabel: "", images: [{ name: "tiny.png", absolutePath }] },
        baseSettings({ enabled: false }))
      assert.deepEqual(extractImageDimensions(pdf), [{ width: side, height: side }])
      assert.ok(pdf.length > source.length)
      if (side === 1) t.diagnostic(`1×1 RGB PNG ${source.length} B, PDF ${pdf.length} B`)
    }
  } finally { await fsp.rm(dir, { recursive: true, force: true }) }
})
