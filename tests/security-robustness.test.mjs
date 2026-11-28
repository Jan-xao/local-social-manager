/**
 * 安全性与健壮性回归测试：
 * 1) 路径段合法性、目录边界判定与同前缀目录碰撞防护
 * 2) media:// 协议媒体扩展名白名单
 * 3) IPv4 / IPv6 保留地址段判断、SSRF URL 校验（含重定向复检）与流式响应体字节上限
 * 4) AuthorizedRootsRegistry 授权边界与受保护系统目录校验
 * 5) createWork / saveWorkDraft 防路径穿越，以及子目录同名文件回滚完整恢复集成测试
 *
 * 运行：npm test
 */
import test from "node:test"
import assert from "node:assert/strict"
import { createRequire } from "node:module"
import * as fsp from "node:fs/promises"
import * as http from "node:http"
import * as os from "node:os"
import * as path from "node:path"

const require = createRequire(import.meta.url)
const {
  AuthorizedRootsRegistry,
  assertPathInside,
  assertSafeRemoteUrl,
  createPinnedHttpFetch,
  fetchSafeRemoteImage,
  getMediaSecurityHeaders,
  isAllowedMediaExtension,
  isPathInside,
  isPrivateOrReservedIp,
  isProtectedLibrarySystemPath,
  isSafePathSegment,
  readResponseWithByteLimit,
  resolveSafeRemoteUrl,
} = require("../dist-electron/security.cjs")
const { createWork, saveWorkDraft } = require("../dist-electron/library.cjs")

test("路径安全判定：拦截相对穿越、控制字符与同前缀越界", () => {
  assert.equal(isSafePathSegment("2026-09-09"), true)
  assert.equal(isSafePathSegment("9月9日"), true)
  assert.equal(isSafePathSegment("秋日露营 Vlog"), true)
  assert.equal(isSafePathSegment(""), false)
  assert.equal(isSafePathSegment("."), false)
  assert.equal(isSafePathSegment(".."), false)
  assert.equal(isSafePathSegment("../etc"), false)
  assert.equal(isSafePathSegment("a\\b"), false)
  assert.equal(isSafePathSegment("bad\0name"), false)

  assert.equal(isPathInside("/tmp/lib", "/tmp/lib/works/a.jpg"), true)
  assert.equal(isPathInside("/tmp/lib", "/tmp/lib", false), false)
  assert.equal(isPathInside("/tmp/lib", "/tmp/lib", true), true)
  // 防同前缀碰撞：/tmp/lib-evil 不能被误判在 /tmp/lib 内
  assert.equal(isPathInside("/tmp/lib", "/tmp/lib-evil/a.jpg"), false)
  assert.equal(isPathInside("/tmp/lib", "/tmp/lib/../etc/passwd"), false)

  assert.throws(() => assertPathInside("/tmp/lib", "/tmp/lib/../secret.txt", "文件"), /超出允许的目录范围/)
})

test("media:// 扩展名白名单与授权根目录保护判定", () => {
  assert.equal(isAllowedMediaExtension("/tmp/works/cover.JPG"), true)
  assert.equal(isAllowedMediaExtension("/tmp/works/clip.mp4"), true)
  assert.equal(isAllowedMediaExtension("/tmp/works/icon.svg"), true)
  assert.equal(isAllowedMediaExtension("/etc/passwd"), false)
  assert.equal(isAllowedMediaExtension("/tmp/works/.env"), false)
  assert.equal(isAllowedMediaExtension("/tmp/works/index.json"), false)
  assert.equal(isAllowedMediaExtension("/tmp/works/copy.jpg\0.txt"), false)

  const registry = new AuthorizedRootsRegistry()
  const root = path.join(os.tmpdir(), "lsm-auth-root")
  registry.authorize(root)
  assert.equal(registry.isWithinAny(path.join(root, "works", "2026-10-01", "demo")), true)
  assert.equal(registry.isWithinAny(path.join(os.tmpdir(), "lsm-auth-root-2", "demo")), false)
  assert.equal(isProtectedLibrarySystemPath(root, root), true)
  assert.equal(isProtectedLibrarySystemPath(root, path.join(root, "works")), true)
  assert.equal(isProtectedLibrarySystemPath(root, path.join(root, "data")), true)
  assert.equal(isProtectedLibrarySystemPath(root, path.join(root, "works", "2026-10-01", "demo")), false)
  assert.equal(registry.isProtectedInAny(path.join(root, "works")), true)
})

test("SSRF 防护：拦截回环/内网/保留 IPv4 与 IPv6 及非公网 URL", async () => {
  // 私有与保留段均应被拦截
  for (const unsafeIp of [
    "127.0.0.1",
    "10.0.0.5",
    "172.16.0.1",
    "172.31.255.254",
    "192.168.1.1",
    "169.254.169.254",
    "100.64.0.1",
    "0.0.0.0",
    "224.0.0.1",
    "::1",
    "::",
    "fc00::1",
    "fd12:3456::1",
    "fe80::1",
    "::ffff:127.0.0.1",
    "::ffff:169.254.169.254",
  ]) {
    assert.equal(isPrivateOrReservedIp(unsafeIp), true, `${unsafeIp} 应判定为受限 IP`)
  }

  // 公网 IP 应放行
  assert.equal(isPrivateOrReservedIp("93.184.216.34"), false)
  assert.equal(isPrivateOrReservedIp("2606:2800:220:1:248:1893:25c8:1946"), false)

  await assert.rejects(() => assertSafeRemoteUrl("file:///etc/passwd"), /仅支持 http/)
  await assert.rejects(() => assertSafeRemoteUrl("http://localhost:8080/a.png"), /不允许访问本地或内网地址/)
  await assert.rejects(() => assertSafeRemoteUrl("http://169.254.169.254/latest/meta-data"), /不允许访问内网或保留 IP/)
  await assert.rejects(() => assertSafeRemoteUrl("http://[::ffff:127.0.0.1]/a.png"), /不允许访问内网或保留 IP/)
})

test("远程图片安全拉取：逐跳复检重定向、Content-Type 与流式字节上限", async () => {
  // 1) 重定向到内网地址必须在二次跳转前被拦截（mock fetcher 验证只发出第一跳）
  let fetchCount = 0
  const redirectToLocalFetcher = async () => {
    fetchCount += 1
    return new Response(null, {
      status: 302,
      headers: { location: "http://127.0.0.1/secret.png" },
    })
  }
  await assert.rejects(
    () => fetchSafeRemoteImage("https://93.184.216.34/pic.png", redirectToLocalFetcher),
    /不允许访问内网或保留 IP/,
  )
  assert.equal(fetchCount, 1)

  // 2) 非图片 Content-Type 拒绝
  await assert.rejects(
    () =>
      fetchSafeRemoteImage("https://93.184.216.34/page.html", async () =>
        new Response("<html></html>", { status: 200, headers: { "content-type": "text/html" } }),
      ),
    /不是图片/,
  )

  // 3) 流式读取超限立即中止（即便缺失 Content-Length）
  const chunkedOversizeStream = new ReadableStream({
    start(controller) {
      controller.enqueue(new Uint8Array([1, 2, 3, 4]))
      controller.enqueue(new Uint8Array([5, 6, 7, 8]))
      controller.close()
    },
  })
  const oversizeResponse = new Response(chunkedOversizeStream, {
    status: 200,
    headers: { "content-type": "image/png" },
  })
  await assert.rejects(() => readResponseWithByteLimit(oversizeResponse, 6), /超过 40MB 上限/)

  // 4) 合法公网图片正确返回 Buffer
  const validStream = new ReadableStream({
    start(controller) {
      controller.enqueue(new Uint8Array([137, 80, 78]))
      controller.enqueue(new Uint8Array([71, 13, 10]))
      controller.close()
    },
  })
  const ok = await fetchSafeRemoteImage(
    "https://93.184.216.34/demo.png",
    async () => new Response(validStream, { status: 200, headers: { "content-type": "image/png" } }),
    { maxBytes: 1024 },
  )
  assert.deepEqual(ok.buffer, Buffer.from([137, 80, 78, 71, 13, 10]))
})

test("createWork 与 saveWorkDraft：防路径穿越且子目录同名文件回滚不相互覆盖", async () => {
  const tmpRoot = await fsp.mkdtemp(path.join(os.tmpdir(), "lsm-sec-work-"))
  try {
    // 1) createWork 拦截日期/标题穿越
    await assert.rejects(
      () => createWork(tmpRoot, "../escape", "正常标题", [], "正文"),
      /日期目录名不合法/,
    )
    await assert.rejects(
      () => createWork(tmpRoot, "2026-10-01", "../escape", [], "正文"),
      /作品标题不合法/,
    )

    // 2) 创建带有 0.jpg 与 sub/0.jpg（同名不同内容）的作品，触发 saveWorkDraft 失败回滚
    const created = await createWork(tmpRoot, "2026-10-01", "同名回滚测试", [], "初始文案")
    const workAbs = path.join(tmpRoot, created.parentName, created.directoryName)
    await fsp.mkdir(path.join(workAbs, "sub"), { recursive: true })
    await fsp.writeFile(path.join(workAbs, "0.jpg"), Buffer.from("ROOT_IMAGE_DATA"))
    await fsp.writeFile(path.join(workAbs, "sub", "0.jpg"), Buffer.from("SUB_IMAGE_DATA"))

    // 尝试更新一个越界 TXT 路径，触发步骤 4 异常并执行完整回滚
    const outsideTxt = path.join(tmpRoot, "outside.txt")
    await fsp.writeFile(outsideTxt, "keep", "utf8")

    await assert.rejects(
      () =>
        saveWorkDraft({
          workAbsPath: workAbs,
          directoryName: created.directoryName,
          rootPath: tmpRoot,
          dateKey: "2026-10-01",
          title: "同名回滚测试",
          currentDateKey: "2026-10-01",
          currentTitle: "同名回滚测试",
          media: [{ name: "0.jpg", absolutePath: path.join(workAbs, "0.jpg") }],
          textUpdates: [{ absolutePath: outsideTxt, text: "恶意覆盖" }],
        }),
      /文本文件路径超出允许的目录范围/,
    )

    // 验证外部文件未被修改，且若在移动后发生错误时两个同名文件也均按独立备份还原
    assert.equal(await fsp.readFile(outsideTxt, "utf8"), "keep")

    // 再测一次步骤 2 备份 + 步骤 4 写文件失败（dir.txt 是目录导致 EISDIR）场景，真正触发备份目录双向回滚：
    // 确保 0.jpg 与 sub/0.jpg 备份时不会同名覆盖，且回滚后内容双双完好无损
    const dirNamedTxt = path.join(workAbs, "dir.txt")
    await fsp.mkdir(dirNamedTxt, { recursive: true })
    await assert.rejects(() =>
      saveWorkDraft({
        workAbsPath: workAbs,
        directoryName: created.directoryName,
        rootPath: tmpRoot,
        dateKey: "2026-10-01",
        title: "同名回滚测试",
        currentDateKey: "2026-10-01",
        currentTitle: "同名回滚测试",
        media: [{ name: "0.jpg", absolutePath: path.join(workAbs, "0.jpg") }],
        textUpdates: [{ absolutePath: dirNamedTxt, text: "无法写入目录" }],
      }),
    )
    assert.equal((await fsp.readFile(path.join(workAbs, "0.jpg"))).toString(), "ROOT_IMAGE_DATA")
    assert.equal((await fsp.readFile(path.join(workAbs, "sub", "0.jpg"))).toString(), "SUB_IMAGE_DATA")
  } finally {
    await fsp.rm(tmpRoot, { recursive: true, force: true })
  }
})

test("只读媒体白名单、符号链接兼容与 SVG 安全响应头", async () => {
  const tmpDir = await fsp.mkdtemp(path.join(os.tmpdir(), "lsm-read-auth-"))
  try {
    const libDir = path.join(tmpDir, "library")
    const pasteDir = path.join(tmpDir, "paste-temp")
    const outsideDir = path.join(tmpDir, "outside")
    await fsp.mkdir(path.join(libDir, "works"), { recursive: true })
    await fsp.mkdir(pasteDir, { recursive: true })
    await fsp.mkdir(outsideDir, { recursive: true })

    const libFile = path.join(libDir, "works", "cover.jpg")
    const pasteFile = path.join(pasteDir, "paste-1.png")
    const pickedFile = path.join(outsideDir, "picked.webp")
    const secretOutside = path.join(outsideDir, "secret.png")
    const nonMediaOutside = path.join(outsideDir, "secret.txt")
    await fsp.writeFile(libFile, "a")
    await fsp.writeFile(pasteFile, "b")
    await fsp.writeFile(pickedFile, "c")
    await fsp.writeFile(secretOutside, "d")
    await fsp.writeFile(nonMediaOutside, "e")

    // 创建指向库内目录的符号链接（模拟 macOS /var -> /private/var）
    const linkLib = path.join(tmpDir, "library-link")
    await fsp.symlink(libDir, linkLib)

    const registry = new AuthorizedRootsRegistry()
    registry.authorize(linkLib)
    registry.authorizeReadDir(pasteDir)
    registry.authorizeReadFiles([pickedFile, nonMediaOutside])

    assert.equal(registry.canReadMediaFile(libFile), true)
    assert.equal(registry.canReadMediaFile(pasteFile), true)
    assert.equal(registry.canReadMediaFile(pickedFile), true)
    assert.equal(registry.canReadMediaFile(secretOutside), false)
    assert.equal(registry.canReadMediaFile(nonMediaOutside), false)

    assert.throws(() => registry.assertReadableMediaPath(secretOutside), /未获得读取授权/)
    assert.throws(() => registry.authorizeReadFile(nonMediaOutside), /不支持的媒体文件类型/)

    const svgHeaders = getMediaSecurityHeaders("/tmp/demo/icon.SVG")
    assert.equal(svgHeaders["X-Content-Type-Options"], "nosniff")
    assert.match(svgHeaders["Content-Security-Policy"], /^sandbox;/)

    const pngHeaders = getMediaSecurityHeaders("/tmp/demo/photo.png")
    assert.equal(pngHeaders["X-Content-Type-Options"], "nosniff")
    assert.equal(pngHeaders["Content-Security-Policy"], undefined)
  } finally {
    await fsp.rm(tmpDir, { recursive: true, force: true })
  }
})

test("resolveSafeRemoteUrl 拦截内网 IP，createPinnedHttpFetch 强制连接固定 IP", async () => {
  await assert.rejects(() => resolveSafeRemoteUrl("http://127.0.0.1/a.png"), /不允许访问内网或保留 IP 地址/)
  await assert.rejects(() => resolveSafeRemoteUrl("https://10.0.0.8/a.png"), /不允许访问内网或保留 IP 地址/)
  await assert.rejects(() => resolveSafeRemoteUrl("https://localhost:3000/a.png"), /不允许访问本地或内网地址/)

  const publicIpResult = await resolveSafeRemoteUrl("https://93.184.216.34/pic.png")
  assert.equal(publicIpResult.address, "93.184.216.34")
  assert.equal(publicIpResult.family, 4)

  const pngBytes = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
  const server = http.createServer((req, res) => {
    res.writeHead(200, { "Content-Type": "image/png" })
    res.end(pngBytes)
  })
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve))
  try {
    const addr = server.address()
    assert.ok(addr && typeof addr === "object")
    const pinnedFetch = createPinnedHttpFetch({ address: "127.0.0.1", family: 4 })
    // 即使是不可解析的域名，也通过 custom lookup 强制建连到固定 127.0.0.1
    const directRes = await pinnedFetch(`http://pinned.invalid:${addr.port}/demo.png`)
    assert.equal(directRes.status, 200)
    assert.deepEqual(Buffer.from(await directRes.arrayBuffer()), pngBytes)
  } finally {
    await new Promise((resolve) => server.close(resolve))
  }
})
