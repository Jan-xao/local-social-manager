/**
 * 本地只读 Bridge 服务集成测试：
 * 1) Token 持久化与轮换；
 * 2) Origin 白名单与 CORS 响应校验（放行 chrome-extension://*，拦截普通网站 Origin）；
 * 3) Token 鉴权（/api/health 免鉴权且不泄密，其他端点拦截无/错 Token）；
 * 4) /api/libraries 与 /api/works 查询、关键词检索、类型过滤与缓存失效；
 * 5) /api/media/:fileId 越界路径、非媒体文件、外部符号链接拦截与缩略图/原图读取。
 */

import test from "node:test"
import assert from "node:assert/strict"
import { createRequire } from "node:module"
import * as fsp from "node:fs/promises"
import * as os from "node:os"
import * as path from "node:path"

const require = createRequire(import.meta.url)
const {
  createBridgeServer,
  loadOrCreateBridgeToken,
  rotateBridgeToken,
} = require("../dist-electron/bridge.cjs")
const { AuthorizedRootsRegistry } = require("../dist-electron/security.cjs")

function encodeId(value) {
  return Buffer.from(value, "utf8").toString("base64url")
}

test("Bridge 令牌持久化与轮换", async () => {
  const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), "lsm-bridge-token-"))
  try {
    const cfgPath = path.join(tmpDir, "bridge-config.json")
    const first = await loadOrCreateBridgeToken(cfgPath)
    assert.match(first, /^[a-f0-9]{48}$/)

    const second = await loadOrCreateBridgeToken(cfgPath)
    assert.equal(second, first)

    const rotated = await rotateBridgeToken(cfgPath)
    assert.match(rotated, /^[a-f0-9]{48}$/)
    assert.notEqual(rotated, first)

    const afterRotate = await loadOrCreateBridgeToken(cfgPath)
    assert.equal(afterRotate, rotated)
  } finally {
    await fsp.rm(tmpDir, { recursive: true, force: true })
  }
})

test("Bridge HTTP 接口鉴权、Origin 白名单、检索与媒体安全边界", async () => {
  const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), "lsm-bridge-http-"))
  const libDir = path.join(tmpDir, "library")
  const outsideDir = path.join(tmpDir, "outside")
  await fsp.mkdir(path.join(libDir, "works", "2026-10-01", "autumn-coffee__20261001-120000"), { recursive: true })
  await fsp.mkdir(path.join(libDir, "works", "2026-10-02", "vlog-clip__20261002-120000"), { recursive: true })
  await fsp.mkdir(outsideDir, { recursive: true })

  const pngBytes = Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
    "base64",
  )
  const coffeeImg = path.join(libDir, "works", "2026-10-01", "autumn-coffee__20261001-120000", "cover.png")
  const coffeeTxt = path.join(libDir, "works", "2026-10-01", "autumn-coffee__20261001-120000", "文案.txt")
  const vlogVideo = path.join(libDir, "works", "2026-10-02", "vlog-clip__20261002-120000", "clip.mp4")
  const secretTxt = path.join(outsideDir, "secret.txt")
  const outsideImg = path.join(outsideDir, "outside.png")
  const symlinkEscape = path.join(libDir, "works", "2026-10-01", "autumn-coffee__20261001-120000", "escape.png")

  await fsp.writeFile(coffeeImg, pngBytes)
  await fsp.writeFile(coffeeTxt, "秋日极简咖啡馆探店笔记", "utf8")
  await fsp.writeFile(vlogVideo, Buffer.from("fake-mp4-content"))
  await fsp.writeFile(secretTxt, "top-secret", "utf8")
  await fsp.writeFile(outsideImg, pngBytes)
  await fsp.symlink(outsideImg, symlinkEscape)

  const registry = new AuthorizedRootsRegistry()
  registry.authorize(libDir)

  let scanCount = 0
  const handle = await createBridgeServer({
    port: 0,
    token: "test-token-1234567890abcdef",
    appVersion: "0.5.0",
    getLibraries: () => [{ id: libDir, name: "主作品库", path: libDir, isActive: true }],
    getActiveRootPath: () => libDir,
    canReadRoot: (rootPath) => registry.isWithinAny(rootPath, true),
    scanWorks: async () => {
      scanCount += 1
      return [
        {
          dateLabel: "2026-10-01",
          dateKey: "2026-10-01",
          directoryName: "autumn-coffee__20261001-120000",
          title: "秋日咖啡探店",
          path: "works/2026-10-01/autumn-coffee__20261001-120000",
          absolutePath: path.join(libDir, "works", "2026-10-01", "autumn-coffee__20261001-120000"),
          files: [
            {
              id: "1",
              name: "cover.png",
              path: "works/2026-10-01/autumn-coffee__20261001-120000/cover.png",
              absolutePath: coffeeImg,
              type: "image",
              size: pngBytes.byteLength,
              modified: 1000,
              text: "",
            },
            {
              id: "2",
              name: "文案.txt",
              path: "works/2026-10-01/autumn-coffee__20261001-120000/文案.txt",
              absolutePath: coffeeTxt,
              type: "text",
              size: 30,
              modified: 1000,
              text: "秋日极简咖啡馆探店笔记",
            },
          ],
        },
        {
          dateLabel: "2026-10-02",
          dateKey: "2026-10-02",
          directoryName: "vlog-clip__20261002-120000",
          title: "周末骑行 Vlog",
          path: "works/2026-10-02/vlog-clip__20261002-120000",
          absolutePath: path.join(libDir, "works", "2026-10-02", "vlog-clip__20261002-120000"),
          files: [
            {
              id: "3",
              name: "clip.mp4",
              path: "works/2026-10-02/vlog-clip__20261002-120000/clip.mp4",
              absolutePath: vlogVideo,
              type: "video",
              size: 16,
              modified: 2000,
              text: "",
            },
          ],
        },
      ]
    },
    canReadMediaFile: (filePath) => registry.canReadMediaFile(filePath),
  })

  try {
    // 1. /api/health 无需 Token 且不泄露磁盘路径
    const healthRes = await fetch(`${handle.url}/api/health`)
    assert.equal(healthRes.status, 200)
    const healthJson = await healthRes.json()
    assert.equal(healthJson.ok, true)
    assert.equal(healthJson.app, "local-social-manager")
    assert.equal("path" in healthJson, false)

    // 2. 非法网站 Origin 必须 403
    const evilOriginRes = await fetch(`${handle.url}/api/health`, {
      headers: { Origin: "https://evil.example.com" },
    })
    assert.equal(evilOriginRes.status, 403)

    // 3. 合法扩展 Origin 正常返回动态 CORS 与 Vary
    const extOrigin = "chrome-extension://aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
    const extHealthRes = await fetch(`${handle.url}/api/health`, {
      headers: { Origin: extOrigin },
    })
    assert.equal(extHealthRes.status, 200)
    assert.equal(extHealthRes.headers.get("access-control-allow-origin"), extOrigin)
    assert.equal(extHealthRes.headers.get("vary"), "Origin")

    // 4. 缺失或错误 Token 返回 401
    const noAuthRes = await fetch(`${handle.url}/api/libraries`)
    assert.equal(noAuthRes.status, 401)
    const badAuthRes = await fetch(`${handle.url}/api/libraries`, {
      headers: { "X-LSM-Token": "wrong-token" },
    })
    assert.equal(badAuthRes.status, 401)

    // 5. 合法 Token 读取库列表与作品列表（含过滤、搜索与缓存）
    const authHeaders = { "X-LSM-Token": "test-token-1234567890abcdef", Origin: extOrigin }
    const libsRes = await fetch(`${handle.url}/api/libraries`, { headers: authHeaders })
    assert.equal(libsRes.status, 200)
    const libsData = await libsRes.json()
    assert.equal(libsData.libraries.length, 1)
    assert.equal(libsData.libraries[0].isActive, true)

    const worksRes = await fetch(`${handle.url}/api/works`, { headers: authHeaders })
    const worksData = await worksRes.json()
    assert.equal(worksData.total, 2)
    assert.equal(worksData.works[0].title, "周末骑行 Vlog")
    assert.equal(worksData.works[1].primaryText, "秋日极简咖啡馆探店笔记")
    assert.equal(scanCount, 1)

    // 短时间内再次查询命中缓存，refresh=1 强制刷新
    const searchRes = await fetch(`${handle.url}/api/works?q=${encodeURIComponent("咖啡")}&type=image`, {
      headers: authHeaders,
    })
    const searchData = await searchRes.json()
    assert.equal(searchData.total, 1)
    assert.equal(searchData.works[0].title, "秋日咖啡探店")
    assert.equal(scanCount, 1)

    await fetch(`${handle.url}/api/works?refresh=1`, { headers: authHeaders })
    assert.equal(scanCount, 2)

    // 6. 读取授权媒体文件成功
    const coverFileId = searchData.works[0].coverFileId
    const mediaRes = await fetch(`${handle.url}/api/media/${coverFileId}`, { headers: authHeaders })
    assert.equal(mediaRes.status, 200)
    assert.equal(mediaRes.headers.get("content-type"), "image/png")
    const fetchedBuf = Buffer.from(await mediaRes.arrayBuffer())
    assert.deepEqual(fetchedBuf, pngBytes)

    // 7. 安全拦截：非媒体文件、库外图片、符号链接越界、未授权根目录
    const txtRes = await fetch(`${handle.url}/api/media/${encodeId(coffeeTxt)}`, { headers: authHeaders })
    assert.equal(txtRes.status, 403)

    const outsideRes = await fetch(`${handle.url}/api/media/${encodeId(outsideImg)}`, { headers: authHeaders })
    assert.equal(outsideRes.status, 403)

    const symlinkRes = await fetch(`${handle.url}/api/media/${encodeId(symlinkEscape)}`, { headers: authHeaders })
    assert.equal(symlinkRes.status, 403)

    const forbiddenRootRes = await fetch(`${handle.url}/api/works?root=${encodeId(outsideDir)}`, {
      headers: authHeaders,
    })
    assert.equal(forbiddenRootRes.status, 403)
  } finally {
    await handle.close()
    await fsp.rm(tmpDir, { recursive: true, force: true })
  }
})
