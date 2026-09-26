/**
 * 形状 / 手绘笔迹 / SVG 水印 → 纯矢量 PDF Form XObject 引擎。
 *
 * 1) 形状 & 手绘（1:1 对齐画布 drawStrokeContent）：
 *    在元素本地中心坐标系（已处理 Y 轴翻转，保留 scaleX/scaleY 由外层矩阵施加）生成矢量路径，
 *    支持 rect（含圆角）、ellipse、line、arrow、draw（单点圆点/多点折线）、虚线、填充/描边；
 * 2) SVG 水印：
 *    解析 SVG 矢量图元（path 含弧线 A/a 与二次/三次贝塞尔、rect、circle、ellipse、line、polyline、polygon、g）
 *    与常见样式/transform，封装为标准化单位盒子 [0, 0, 1, aspect] 的 Form XObject，放大无限清晰。
 */

import { fmt, hexToRgb, mulMatrix, PdfDocumentBuilder, type PdfMatrix } from "./pdf-writer.cjs"
import type { PdfWatermarkElement } from "./pdf.cjs"

function clamp(value: number, min: number, max: number) {
  if (!Number.isFinite(value)) return min
  return Math.min(max, Math.max(min, value))
}

const KAPPA = 0.5522847498

/** 生成 PDF 椭圆/圆路径（以 cx, cy 为中心，半轴 rx, ry） */
function buildEllipsePath(cx: number, cy: number, rx: number, ry: number): string {
  const kx = rx * KAPPA
  const ky = ry * KAPPA
  return [
    `${fmt(cx + rx)} ${fmt(cy)} m`,
    `${fmt(cx + rx)} ${fmt(cy + ky)} ${fmt(cx + kx)} ${fmt(cy + ry)} ${fmt(cx)} ${fmt(cy + ry)} c`,
    `${fmt(cx - kx)} ${fmt(cy + ry)} ${fmt(cx - rx)} ${fmt(cy + ky)} ${fmt(cx - rx)} ${fmt(cy)} c`,
    `${fmt(cx - rx)} ${fmt(cy - ky)} ${fmt(cx - kx)} ${fmt(cy - ry)} ${fmt(cx)} ${fmt(cy - ry)} c`,
    `${fmt(cx + kx)} ${fmt(cy - ry)} ${fmt(cx + rx)} ${fmt(cy - ky)} ${fmt(cx + rx)} ${fmt(cy)} c`,
    "h",
  ].join(" ")
}

/** 生成 PDF 圆角矩形路径（x, y 为左下角） */
function buildRoundedRectPath(x: number, y: number, w: number, h: number, rx: number, ry: number): string {
  const rX = Math.min(Math.max(0, rx), w / 2)
  const rY = Math.min(Math.max(0, ry), h / 2)
  if (rX <= 0.001 || rY <= 0.001) {
    return `${fmt(x)} ${fmt(y)} ${fmt(w)} ${fmt(h)} re`
  }
  const kx = rX * (1 - KAPPA)
  const ky = rY * (1 - KAPPA)
  return [
    `${fmt(x + rX)} ${fmt(y)} m`,
    `${fmt(x + w - rX)} ${fmt(y)} l`,
    `${fmt(x + w - kx)} ${fmt(y)} ${fmt(x + w)} ${fmt(y + ky)} ${fmt(x + w)} ${fmt(y + rY)} c`,
    `${fmt(x + w)} ${fmt(y + h - rY)} l`,
    `${fmt(x + w)} ${fmt(y + h - ky)} ${fmt(x + w - kx)} ${fmt(y + h)} ${fmt(x + w - rX)} ${fmt(y + h)} c`,
    `${fmt(x + rX)} ${fmt(y + h)} l`,
    `${fmt(x + kx)} ${fmt(y + h)} ${fmt(x)} ${fmt(y + h - ky)} ${fmt(x)} ${fmt(y + h - rY)} c`,
    `${fmt(x)} ${fmt(y + rY)} l`,
    `${fmt(x)} ${fmt(y + ky)} ${fmt(x + kx)} ${fmt(y)} ${fmt(x + rX)} ${fmt(y)} c`,
    "h",
  ].join(" ")
}

/**
 * 构建手绘/形状元素矢量 Form XObject（以 (0,0) 为元素中心，尺寸为 baseWidthPt × baseHeightPt）。
 * 外部绘制时直接施加 scale(scaleX * flipX, scaleY * flipY)，与画布缩放线宽完全一致。
 */
export function buildStrokeVectorForm(
  doc: PdfDocumentBuilder,
  element: PdfWatermarkElement,
  pageWidthPt: number,
): string | null {
  const rawPoints = Array.isArray(element.points) ? element.points : []
  if (rawPoints.length === 0) return null

  const baseW = (pageWidthPt * clamp(Number(element.sizePercent), 1, 100)) / 100
  const aspect = clamp(Number(element.aspect ?? 1), 0.02, 20)
  const baseH = baseW * aspect
  const strokePt = Math.max(0.36, (pageWidthPt * clamp(Number(element.strokeWidth ?? 0.6), 0.1, 5)) / 100)
  const strokeColorHex = /^#[0-9a-fA-F]{6}$/.test(element.strokeColor ?? "") ? (element.strokeColor as string) : "#111827"
  const fillColorHex =
    (element.shapeKind === "rect" || element.shapeKind === "ellipse") &&
    /^#[0-9a-fA-F]{6}$/.test(element.fillColor ?? "")
      ? (element.fillColor as string)
      : ""
  const dashStyle = element.dashStyle ?? "solid"
  const cornerRadius = Number(element.cornerRadius) || 0

  const dedupeKey = JSON.stringify({
    k: "stroke",
    type: element.type,
    shapeKind: element.shapeKind ?? "",
    baseW: Number(baseW.toFixed(4)),
    aspect: Number(aspect.toFixed(4)),
    strokePt: Number(strokePt.toFixed(4)),
    strokeColorHex,
    fillColorHex,
    dashStyle,
    cornerRadius,
    points: rawPoints.map((p) => [Number(clamp(Number(p?.x), 0, 1).toFixed(4)), Number(clamp(Number(p?.y), 0, 1).toFixed(4))]),
  })

  const [sr, sg, sb] = hexToRgb(strokeColorHex, [17 / 255, 24 / 255, 39 / 255])
  const dashOp =
    dashStyle === "dashed"
      ? `[${fmt(strokePt * 3)} ${fmt(strokePt * 2)}] 0 d`
      : dashStyle === "dotted"
        ? `[${fmt(Math.max(0.75, strokePt * 0.4))} ${fmt(strokePt * 1.6)}] 0 d`
        : dashStyle === "dotted-large"
          ? `[${fmt(Math.max(0.75, strokePt * 1.2))} ${fmt(strokePt * 2)}] 0 d`
          : "[] 0 d"

  const ops: string[] = [
    `${fmt(sr)} ${fmt(sg)} ${fmt(sb)} RG`,
    `${fmt(strokePt)} w 1 J 1 j`,
    dashOp,
  ]

  // 先在 Canvas Y-down 中心坐标系算出全部点位，写入 PDF 时统一取反 Y（y_pdf = -y_canvas）
  const canvasPoints = rawPoints.map((p) => ({
    x: (clamp(Number(p?.x), 0, 1) - 0.5) * baseW,
    y: (clamp(Number(p?.y), 0, 1) - 0.5) * baseH,
  }))

  if (element.type === "draw") {
    if (canvasPoints.length <= 1) {
      const pt = canvasPoints[0] ?? { x: 0, y: 0 }
      ops.push(`${fmt(sr)} ${fmt(sg)} ${fmt(sb)} rg`)
      ops.push(buildEllipsePath(pt.x, -pt.y, strokePt / 2, strokePt / 2))
      ops.push("f")
    } else {
      ops.push(`${fmt(canvasPoints[0].x)} ${fmt(-canvasPoints[0].y)} m`)
      for (let i = 1; i < canvasPoints.length; i++) {
        ops.push(`${fmt(canvasPoints[i].x)} ${fmt(-canvasPoints[i].y)} l`)
      }
      ops.push("S")
    }
  } else if (element.shapeKind === "rect") {
    const r = Math.max(0, Math.min((baseW * cornerRadius) / 100, Math.min(baseW, baseH) / 2))
    ops.push(buildRoundedRectPath(-baseW / 2, -baseH / 2, baseW, baseH, r, r))
    if (fillColorHex) {
      const [fr, fg, fb] = hexToRgb(fillColorHex)
      ops.push(`${fmt(fr)} ${fmt(fg)} ${fmt(fb)} rg B`)
    } else {
      ops.push("S")
    }
  } else if (element.shapeKind === "ellipse") {
    ops.push(buildEllipsePath(0, 0, Math.max(0.36, baseW / 2), Math.max(0.36, baseH / 2)))
    if (fillColorHex) {
      const [fr, fg, fb] = hexToRgb(fillColorHex)
      ops.push(`${fmt(fr)} ${fmt(fg)} ${fmt(fb)} rg B`)
    } else {
      ops.push("S")
    }
  } else {
    // 直线 / 箭头
    const start = canvasPoints[0] ?? { x: -baseW / 2, y: 0 }
    const end = canvasPoints[canvasPoints.length - 1] ?? { x: baseW / 2, y: 0 }
    ops.push(`${fmt(start.x)} ${fmt(-start.y)} m ${fmt(end.x)} ${fmt(-end.y)} l S`)
    if (element.shapeKind === "arrow") {
      const angle = Math.atan2(end.y - start.y, end.x - start.x)
      const head = Math.max(
        strokePt * 3.2,
        Math.min(Math.abs(end.x - start.x), Math.abs(end.y - start.y)) * 0.18,
      )
      const w1x = end.x - head * Math.cos(angle - 0.5)
      const w1y = end.y - head * Math.sin(angle - 0.5)
      const w2x = end.x - head * Math.cos(angle + 0.5)
      const w2y = end.y - head * Math.sin(angle + 0.5)
      ops.push(`${fmt(w1x)} ${fmt(-w1y)} m ${fmt(end.x)} ${fmt(-end.y)} l ${fmt(w2x)} ${fmt(-w2y)} l S`)
    }
  }

  const pad = Math.max(strokePt * 4, 8)
  const bbox: [number, number, number, number] = [
    -(baseW / 2 + pad),
    -(baseH / 2 + pad),
    baseW / 2 + pad,
    baseH / 2 + pad,
  ]

  return doc.registerFormXObject(dedupeKey, {
    bbox,
    content: ops.join("\n"),
  })
}

// ============================================================================
// SVG 矢量水印直转 PDF Form XObject
// ============================================================================

const NAMED_COLORS: Record<string, [number, number, number]> = {
  black: [0, 0, 0],
  white: [1, 1, 1],
  red: [1, 0, 0],
  green: [0, 128 / 255, 0],
  blue: [0, 0, 1],
  yellow: [1, 1, 0],
  cyan: [0, 1, 1],
  magenta: [1, 0, 1],
  gray: [128 / 255, 128 / 255, 128 / 255],
  grey: [128 / 255, 128 / 255, 128 / 255],
  orange: [1, 165 / 255, 0],
  purple: [128 / 255, 0, 128 / 255],
  transparent: [0, 0, 0],
}

function parseSvgColor(raw: string | undefined): [number, number, number] | "none" | null {
  if (!raw) return null
  const val = raw.trim().toLowerCase()
  if (!val) return null
  if (val === "none" || val === "transparent") return "none"
  if (/^#[0-9a-f]{6}$/.test(val)) return hexToRgb(val)
  if (/^#[0-9a-f]{3}$/.test(val)) {
    const r = parseInt(val[1] + val[1], 16) / 255
    const g = parseInt(val[2] + val[2], 16) / 255
    const b = parseInt(val[3] + val[3], 16) / 255
    return [r, g, b]
  }
  const rgbMatch = /^rgba?\(\s*([\d.]+)\s*[,\s]\s*([\d.]+)\s*[,\s]\s*([\d.]+)/.exec(val)
  if (rgbMatch) {
    return [
      clamp(Number(rgbMatch[1]) / 255, 0, 1),
      clamp(Number(rgbMatch[2]) / 255, 0, 1),
      clamp(Number(rgbMatch[3]) / 255, 0, 1),
    ]
  }
  return NAMED_COLORS[val] ?? null
}

function parseSvgTransform(raw: string | undefined): PdfMatrix {
  if (!raw) return [1, 0, 0, 1, 0, 0]
  let acc: PdfMatrix = [1, 0, 0, 1, 0, 0]
  const regex = /([a-zA-Z]+)\s*\(([^)]*)\)/g
  let match: RegExpExecArray | null
  while ((match = regex.exec(raw)) !== null) {
    const fn = match[1].toLowerCase()
    const args = match[2]
      .trim()
      .split(/[\s,]+/)
      .filter(Boolean)
      .map(Number)
    let m: PdfMatrix = [1, 0, 0, 1, 0, 0]
    if (fn === "matrix" && args.length >= 6) {
      m = [args[0], args[1], args[2], args[3], args[4], args[5]]
    } else if (fn === "translate" && args.length >= 1) {
      m = [1, 0, 0, 1, args[0] || 0, args[1] || 0]
    } else if (fn === "scale" && args.length >= 1) {
      const sx = args[0] ?? 1
      const sy = args[1] ?? sx
      m = [sx, 0, 0, sy, 0, 0]
    } else if (fn === "rotate" && args.length >= 1) {
      const rad = ((args[0] || 0) * Math.PI) / 180
      const cos = Math.cos(rad)
      const sin = Math.sin(rad)
      if (args.length >= 3) {
        const cx = args[1] || 0
        const cy = args[2] || 0
        m = mulMatrix([1, 0, 0, 1, cx, cy], mulMatrix([cos, sin, -sin, cos, 0, 0], [1, 0, 0, 1, -cx, -cy]))
      } else {
        m = [cos, sin, -sin, cos, 0, 0]
      }
    } else if (fn === "skewx" && args.length >= 1) {
      m = [1, 0, Math.tan(((args[0] || 0) * Math.PI) / 180), 1, 0, 0]
    } else if (fn === "skewy" && args.length >= 1) {
      m = [1, Math.tan(((args[0] || 0) * Math.PI) / 180), 0, 1, 0, 0]
    }
    acc = mulMatrix(acc, m)
  }
  return acc
}

/** SVG 椭圆弧 (rx, ry, xAxisRot, largeArc, sweep, x, y) → 多段三次贝塞尔曲线 */
function svgArcToCubicBeziers(
  x1: number,
  y1: number,
  rxIn: number,
  ryIn: number,
  phiDeg: number,
  largeArc: number,
  sweep: number,
  x2: number,
  y2: number,
): Array<[number, number, number, number, number, number]> {
  if (x1 === x2 && y1 === y2) return []
  let rx = Math.abs(rxIn)
  let ry = Math.abs(ryIn)
  if (rx === 0 || ry === 0) return [[x1, y1, x2, y2, x2, y2]]

  const phi = (phiDeg * Math.PI) / 180
  const cosPhi = Math.cos(phi)
  const sinPhi = Math.sin(phi)

  const dx2 = (x1 - x2) / 2
  const dy2 = (y1 - y2) / 2
  const x1p = cosPhi * dx2 + sinPhi * dy2
  const y1p = -sinPhi * dx2 + cosPhi * dy2

  const rx2 = rx * rx
  const ry2 = ry * ry
  const x1p2 = x1p * x1p
  const y1p2 = y1p * y1p

  const lambda = x1p2 / rx2 + y1p2 / ry2
  if (lambda > 1) {
    const s = Math.sqrt(lambda)
    rx *= s
    ry *= s
  }

  const rxSq = rx * rx
  const rySq = ry * ry
  const num = Math.max(0, rxSq * rySq - rxSq * y1p2 - rySq * x1p2)
  const den = rxSq * y1p2 + rySq * x1p2
  const factor = (largeArc === sweep ? -1 : 1) * (den === 0 ? 0 : Math.sqrt(num / den))
  const cxp = factor * ((rx * y1p) / ry)
  const cyp = factor * (-(ry * x1p) / rx)

  const cx = cosPhi * cxp - sinPhi * cyp + (x1 + x2) / 2
  const cy = sinPhi * cxp + cosPhi * cyp + (y1 + y2) / 2

  const vecAngle = (ux: number, uy: number, vx: number, vy: number) => {
    const dot = ux * vx + uy * vy
    const len = Math.hypot(ux, uy) * Math.hypot(vx, vy)
    const ratio = len === 0 ? 1 : clamp(dot / len, -1, 1)
    const sign = ux * vy - uy * vx < 0 ? -1 : 1
    return sign * Math.acos(ratio)
  }

  const ux = (x1p - cxp) / rx
  const uy = (y1p - cyp) / ry
  const vx = (-x1p - cxp) / rx
  const vy = (-y1p - cyp) / ry

  const theta1 = vecAngle(1, 0, ux, uy)
  let dTheta = vecAngle(ux, uy, vx, vy)
  if (!sweep && dTheta > 0) dTheta -= 2 * Math.PI
  if (sweep && dTheta < 0) dTheta += 2 * Math.PI

  const segments = Math.max(1, Math.ceil(Math.abs(dTheta) / (Math.PI / 2)))
  const delta = dTheta / segments
  const t = (4 / 3) * Math.tan(delta / 4)

  const out: Array<[number, number, number, number, number, number]> = []
  let prevAngle = theta1
  for (let i = 0; i < segments; i++) {
    const nextAngle = prevAngle + delta
    const cos1 = Math.cos(prevAngle)
    const sin1 = Math.sin(prevAngle)
    const cos2 = Math.cos(nextAngle)
    const sin2 = Math.sin(nextAngle)

    const p1x = cos1 - t * sin1
    const p1y = sin1 + t * cos1
    const p2x = cos2 + t * sin2
    const p2y = sin2 - t * cos2
    const p3x = cos2
    const p3y = sin2

    const mapPt = (px: number, py: number): [number, number] => [
      cosPhi * (rx * px) - sinPhi * (ry * py) + cx,
      sinPhi * (rx * px) + cosPhi * (ry * py) + cy,
    ]
    const [c1x, c1y] = mapPt(p1x, p1y)
    const [c2x, c2y] = mapPt(p2x, p2y)
    const [ex, ey] = mapPt(p3x, p3y)
    out.push([c1x, c1y, c2x, c2y, ex, ey])
    prevAngle = nextAngle
  }
  return out
}

/** 将 SVG path `d` 字符串转为 PDF 路径操作（坐标保持 SVG 坐标系，由上层矩阵负责翻转） */
function svgPathDToPdfOps(d: string): string {
  const tokens = d.match(/[a-zA-Z]|[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?/g)
  if (!tokens || tokens.length === 0) return ""

  const ops: string[] = []
  let idx = 0
  let cmd = ""
  let cx = 0
  let cy = 0
  let sx = 0
  let sy = 0
  let lastCpX = 0
  let lastCpY = 0
  let lastCmd = ""

  const isCmd = (tok: string | undefined) => Boolean(tok && /^[a-zA-Z]$/.test(tok))
  const nextNum = () => Number(tokens[idx++])

  while (idx < tokens.length) {
    if (isCmd(tokens[idx])) {
      cmd = tokens[idx++]
      if (cmd === "z" || cmd === "Z") {
        ops.push("h")
        cx = sx
        cy = sy
        lastCmd = cmd
        continue
      }
    } else if (!cmd) {
      break
    }

    const rel = cmd === cmd.toLowerCase()
    const upper = cmd.toUpperCase()

    if (upper === "M") {
      const x = nextNum() + (rel ? cx : 0)
      const y = nextNum() + (rel ? cy : 0)
      ops.push(`${fmt(x)} ${fmt(y)} m`)
      cx = x
      cy = y
      sx = x
      sy = y
      cmd = rel ? "l" : "L"
      lastCmd = upper
    } else if (upper === "L") {
      const x = nextNum() + (rel ? cx : 0)
      const y = nextNum() + (rel ? cy : 0)
      ops.push(`${fmt(x)} ${fmt(y)} l`)
      cx = x
      cy = y
      lastCmd = upper
    } else if (upper === "H") {
      const x = nextNum() + (rel ? cx : 0)
      ops.push(`${fmt(x)} ${fmt(cy)} l`)
      cx = x
      lastCmd = upper
    } else if (upper === "V") {
      const y = nextNum() + (rel ? cy : 0)
      ops.push(`${fmt(cx)} ${fmt(y)} l`)
      cy = y
      lastCmd = upper
    } else if (upper === "C") {
      const x1 = nextNum() + (rel ? cx : 0)
      const y1 = nextNum() + (rel ? cy : 0)
      const x2 = nextNum() + (rel ? cx : 0)
      const y2 = nextNum() + (rel ? cy : 0)
      const x = nextNum() + (rel ? cx : 0)
      const y = nextNum() + (rel ? cy : 0)
      ops.push(`${fmt(x1)} ${fmt(y1)} ${fmt(x2)} ${fmt(y2)} ${fmt(x)} ${fmt(y)} c`)
      lastCpX = x2
      lastCpY = y2
      cx = x
      cy = y
      lastCmd = upper
    } else if (upper === "S") {
      const x1 = lastCmd === "C" || lastCmd === "S" ? 2 * cx - lastCpX : cx
      const y1 = lastCmd === "C" || lastCmd === "S" ? 2 * cy - lastCpY : cy
      const x2 = nextNum() + (rel ? cx : 0)
      const y2 = nextNum() + (rel ? cy : 0)
      const x = nextNum() + (rel ? cx : 0)
      const y = nextNum() + (rel ? cy : 0)
      ops.push(`${fmt(x1)} ${fmt(y1)} ${fmt(x2)} ${fmt(y2)} ${fmt(x)} ${fmt(y)} c`)
      lastCpX = x2
      lastCpY = y2
      cx = x
      cy = y
      lastCmd = upper
    } else if (upper === "Q") {
      const qx = nextNum() + (rel ? cx : 0)
      const qy = nextNum() + (rel ? cy : 0)
      const x = nextNum() + (rel ? cx : 0)
      const y = nextNum() + (rel ? cy : 0)
      const c1x = cx + (2 / 3) * (qx - cx)
      const c1y = cy + (2 / 3) * (qy - cy)
      const c2x = x + (2 / 3) * (qx - x)
      const c2y = y + (2 / 3) * (qy - y)
      ops.push(`${fmt(c1x)} ${fmt(c1y)} ${fmt(c2x)} ${fmt(c2y)} ${fmt(x)} ${fmt(y)} c`)
      lastCpX = qx
      lastCpY = qy
      cx = x
      cy = y
      lastCmd = upper
    } else if (upper === "T") {
      const qx = lastCmd === "Q" || lastCmd === "T" ? 2 * cx - lastCpX : cx
      const qy = lastCmd === "Q" || lastCmd === "T" ? 2 * cy - lastCpY : cy
      const x = nextNum() + (rel ? cx : 0)
      const y = nextNum() + (rel ? cy : 0)
      const c1x = cx + (2 / 3) * (qx - cx)
      const c1y = cy + (2 / 3) * (qy - cy)
      const c2x = x + (2 / 3) * (qx - x)
      const c2y = y + (2 / 3) * (qy - y)
      ops.push(`${fmt(c1x)} ${fmt(c1y)} ${fmt(c2x)} ${fmt(c2y)} ${fmt(x)} ${fmt(y)} c`)
      lastCpX = qx
      lastCpY = qy
      cx = x
      cy = y
      lastCmd = upper
    } else if (upper === "A") {
      const rx = nextNum()
      const ry = nextNum()
      const xRot = nextNum()
      const largeArc = nextNum()
      const sweep = nextNum()
      const x = nextNum() + (rel ? cx : 0)
      const y = nextNum() + (rel ? cy : 0)
      for (const seg of svgArcToCubicBeziers(cx, cy, rx, ry, xRot, largeArc, sweep, x, y)) {
        ops.push(`${fmt(seg[0])} ${fmt(seg[1])} ${fmt(seg[2])} ${fmt(seg[3])} ${fmt(seg[4])} ${fmt(seg[5])} c`)
      }
      cx = x
      cy = y
      lastCmd = upper
    } else {
      break
    }
  }
  return ops.join(" ")
}

function parseAttributes(attrText: string): Record<string, string> {
  const attrs: Record<string, string> = {}
  const regex = /([a-zA-Z_:][\w:.-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g
  let m: RegExpExecArray | null
  while ((m = regex.exec(attrText)) !== null) {
    attrs[m[1].toLowerCase()] = m[2] ?? m[3] ?? ""
  }
  // 展开 style="fill:...;stroke:..."
  if (attrs.style) {
    for (const part of attrs.style.split(";")) {
      const colon = part.indexOf(":")
      if (colon <= 0) continue
      const k = part.slice(0, colon).trim().toLowerCase()
      const v = part.slice(colon + 1).trim()
      if (k && v) attrs[k] = v
    }
  }
  return attrs
}

interface InheritedSvgStyle {
  fill: [number, number, number] | "none"
  stroke: [number, number, number] | "none"
  strokeWidth: number
  fillOpacity: number
  strokeOpacity: number
  fillRule: "nonzero" | "evenodd"
  lineCap: number
  lineJoin: number
  dashArray: string
}

export interface BuiltSvgForm {
  formName: string
  /** 高度 / 宽度 比例（外层按 widthPt, widthPt * aspect 缩放） */
  aspect: number
}

/**
 * 将 SVG 水印文件文本解析并封装为标准化单位盒子 [0, 0, 1, aspect] 的纯矢量 PDF Form XObject。
 * 如果遇到引擎无法识别的高级 SVG 特性（如 <filter>/<mask>/<image>/渐变标签），返回 null 由调用方安全兜底。
 */
export function buildSvgVectorForm(
  doc: PdfDocumentBuilder,
  svgText: string,
  dedupeKey: string,
): BuiltSvgForm | null {
  if (/<(filter|linearGradient|radialGradient|pattern|mask|foreignObject|image)\b/i.test(svgText)) {
    return null
  }

  const svgOpenMatch = /<svg\b([^>]*)>/i.exec(svgText)
  if (!svgOpenMatch) return null
  const svgAttrs = parseAttributes(svgOpenMatch[1])

  let vbX = 0
  let vbY = 0
  let vbW = 0
  let vbH = 0
  if (svgAttrs.viewbox) {
    const nums = svgAttrs.viewbox.trim().split(/[\s,]+/).map(Number)
    if (nums.length >= 4 && nums[2] > 0 && nums[3] > 0) {
      ;[vbX, vbY, vbW, vbH] = nums
    }
  }
  if (vbW <= 0 || vbH <= 0) {
    vbW = parseFloat(svgAttrs.width || "100") || 100
    vbH = parseFloat(svgAttrs.height || "100") || 100
  }
  if (vbW <= 0 || vbH <= 0) return null

  const aspect = vbH / vbW
  const defaultStyle: InheritedSvgStyle = {
    fill: [0, 0, 0],
    stroke: "none",
    strokeWidth: 1,
    fillOpacity: 1,
    strokeOpacity: 1,
    fillRule: "nonzero",
    lineCap: 0,
    lineJoin: 0,
    dashArray: "[] 0 d",
  }

  const applyStyle = (parent: InheritedSvgStyle, attrs: Record<string, string>): InheritedSvgStyle => {
    const groupOpacity = attrs.opacity !== undefined ? clamp(Number(attrs.opacity), 0, 1) : 1
    const fill = parseSvgColor(attrs.fill) ?? parent.fill
    const stroke = parseSvgColor(attrs.stroke) ?? parent.stroke
    const strokeWidth =
      attrs["stroke-width"] !== undefined ? Math.max(0, parseFloat(attrs["stroke-width"]) || 0) : parent.strokeWidth
    const fillOpacity =
      (attrs["fill-opacity"] !== undefined ? clamp(Number(attrs["fill-opacity"]), 0, 1) : parent.fillOpacity) *
      groupOpacity
    const strokeOpacity =
      (attrs["stroke-opacity"] !== undefined ? clamp(Number(attrs["stroke-opacity"]), 0, 1) : parent.strokeOpacity) *
      groupOpacity
    const fillRule =
      attrs["fill-rule"] === "evenodd" ? "evenodd" : attrs["fill-rule"] === "nonzero" ? "nonzero" : parent.fillRule
    const lineCap =
      attrs["stroke-linecap"] === "round" ? 1 : attrs["stroke-linecap"] === "square" ? 2 : parent.lineCap
    const lineJoin =
      attrs["stroke-linejoin"] === "round" ? 1 : attrs["stroke-linejoin"] === "bevel" ? 2 : parent.lineJoin
    let dashArray = parent.dashArray
    if (attrs["stroke-dasharray"] !== undefined) {
      const nums = attrs["stroke-dasharray"]
        .trim()
        .split(/[\s,]+/)
        .map(Number)
        .filter((n) => Number.isFinite(n) && n >= 0)
      dashArray = nums.length > 0 ? `[${nums.map((n) => fmt(n)).join(" ")}] 0 d` : "[] 0 d"
    }
    return { fill, stroke, strokeWidth, fillOpacity, strokeOpacity, fillRule, lineCap, lineJoin, dashArray }
  }

  const rootStyle = applyStyle(defaultStyle, svgAttrs)
  const ops: string[] = []
  const usedGs: string[] = []

  // 把 SVG [vbX, vbY, vbW, vbH] (Y 向下) 映射到 Form XObject [0, 0, 1, aspect] (Y 向上)
  const sx = 1 / vbW
  const sy = -aspect / vbH
  const tx = -vbX * sx
  const ty = aspect - vbY * sy
  ops.push(`${fmt(sx)} 0 0 ${fmt(sy)} ${fmt(tx)} ${fmt(ty)} cm`)

  const styleStack: InheritedSvgStyle[] = [rootStyle]
  const tagRegex = /<(\/)?([a-zA-Z0-9:_-]+)([^>]*?)(\/)?>/g
  let tagMatch: RegExpExecArray | null
  let renderedCount = 0

  while ((tagMatch = tagRegex.exec(svgText)) !== null) {
    const isClose = Boolean(tagMatch[1])
    const tag = tagMatch[2].toLowerCase()
    const selfClose = Boolean(tagMatch[4])

    if (tag === "svg" || tag === "defs" || tag === "title" || tag === "desc") continue
    if (isClose) {
      if (tag === "g" && styleStack.length > 1) {
        ops.push("Q")
        styleStack.pop()
      }
      continue
    }

    const attrs = parseAttributes(tagMatch[3] || "")
    const curStyle = applyStyle(styleStack[styleStack.length - 1], attrs)

    if (tag === "g") {
      if (!selfClose) {
        ops.push("q")
        if (attrs.transform) {
          const m = parseSvgTransform(attrs.transform)
          ops.push(`${fmt(m[0])} ${fmt(m[1])} ${fmt(m[2])} ${fmt(m[3])} ${fmt(m[4])} ${fmt(m[5])} cm`)
        }
        styleStack.push(curStyle)
      }
      continue
    }

    let pathOps = ""
    if (tag === "path" && attrs.d) {
      pathOps = svgPathDToPdfOps(attrs.d)
    } else if (tag === "rect") {
      const x = parseFloat(attrs.x || "0") || 0
      const y = parseFloat(attrs.y || "0") || 0
      const w = parseFloat(attrs.width || "0") || 0
      const h = parseFloat(attrs.height || "0") || 0
      const rx = parseFloat(attrs.rx || attrs.ry || "0") || 0
      const ry = parseFloat(attrs.ry || attrs.rx || "0") || 0
      if (w > 0 && h > 0) pathOps = buildRoundedRectPath(x, y, w, h, rx, ry)
    } else if (tag === "circle") {
      const cx = parseFloat(attrs.cx || "0") || 0
      const cy = parseFloat(attrs.cy || "0") || 0
      const r = parseFloat(attrs.r || "0") || 0
      if (r > 0) pathOps = buildEllipsePath(cx, cy, r, r)
    } else if (tag === "ellipse") {
      const cx = parseFloat(attrs.cx || "0") || 0
      const cy = parseFloat(attrs.cy || "0") || 0
      const rx = parseFloat(attrs.rx || "0") || 0
      const ry = parseFloat(attrs.ry || "0") || 0
      if (rx > 0 && ry > 0) pathOps = buildEllipsePath(cx, cy, rx, ry)
    } else if (tag === "line") {
      const x1 = parseFloat(attrs.x1 || "0") || 0
      const y1 = parseFloat(attrs.y1 || "0") || 0
      const x2 = parseFloat(attrs.x2 || "0") || 0
      const y2 = parseFloat(attrs.y2 || "0") || 0
      pathOps = `${fmt(x1)} ${fmt(y1)} m ${fmt(x2)} ${fmt(y2)} l`
    } else if ((tag === "polyline" || tag === "polygon") && attrs.points) {
      const pts = attrs.points.trim().split(/[\s,]+/).map(Number).filter(Number.isFinite)
      if (pts.length >= 4) {
        const segs = [`${fmt(pts[0])} ${fmt(pts[1])} m`]
        for (let i = 2; i + 1 < pts.length; i += 2) {
          segs.push(`${fmt(pts[i])} ${fmt(pts[i + 1])} l`)
        }
        if (tag === "polygon") segs.push("h")
        pathOps = segs.join(" ")
      }
    }

    if (!pathOps) continue
    renderedCount++

    const hasFill = curStyle.fill !== "none" && curStyle.fillOpacity > 0
    const hasStroke = curStyle.stroke !== "none" && curStyle.strokeWidth > 0 && curStyle.strokeOpacity > 0
    if (!hasFill && !hasStroke) continue

    ops.push("q")
    if (attrs.transform) {
      const m = parseSvgTransform(attrs.transform)
      ops.push(`${fmt(m[0])} ${fmt(m[1])} ${fmt(m[2])} ${fmt(m[3])} ${fmt(m[4])} ${fmt(m[5])} cm`)
    }
    if (hasFill) {
      const gs = doc.registerExtGState(curStyle.fillOpacity)
      usedGs.push(gs)
      const [fr, fg, fb] = curStyle.fill as [number, number, number]
      ops.push(`${gs} gs ${fmt(fr)} ${fmt(fg)} ${fmt(fb)} rg`)
      ops.push(pathOps)
      ops.push(curStyle.fillRule === "evenodd" ? "f*" : "f")
    }
    if (hasStroke) {
      const gs = doc.registerExtGState(curStyle.strokeOpacity)
      usedGs.push(gs)
      const [sr, sg, sb] = curStyle.stroke as [number, number, number]
      ops.push(
        `${gs} gs ${fmt(sr)} ${fmt(sg)} ${fmt(sb)} RG ${fmt(curStyle.strokeWidth)} w ${curStyle.lineCap} J ${curStyle.lineJoin} j ${curStyle.dashArray}`,
      )
      ops.push(pathOps)
      ops.push("S")
    }
    ops.push("Q")
  }

  if (renderedCount === 0) return null

  const formName = doc.registerFormXObject(dedupeKey, {
    bbox: [0, 0, 1, aspect],
    content: ops.join("\n"),
    extGStates: usedGs,
  })
  return { formName, aspect }
}
