# 本地社交作品管理器 (Local Social Manager) v0.5

完全离线的本地社交作品管理桌面应用，基于 **Electron + React 19 + Vite + TypeScript + Tailwind CSS v4 + Base UI / shadcn** 构建，面向创作者提供从素材归档、手机端拟真排版预览到专业水印 PDF / ZIP 批量导出的全流程离线工作台。

---

## v2 目录模型

应用选择任意文件夹作为「作品库根目录」，支持自动识别旧版（v1 根目录直接平铺日期文件夹）并一键迁移为 v2 结构：

```text
作品库根目录/
├── .library.json                 # v2 作品库元信息（分类、记录文件名配置等）
├── works/                        # 作品主目录
│   ├── 2026-09-09/               # 第一层：日期目录（统一规范 YYYY-MM-DD，兼容多种中文/分隔格式识别）
│   │   ├── 秋日露营__20260909-101500/   # 第二层：作品文件夹（标题__YYYYMMDD-HHmmss 保证磁盘唯一）
│   │   │   ├── text.txt          # TXT 文案
│   │   │   ├── 0.png             # 按展示顺序编号的媒体（支持图片/视频）
│   │   │   └── 1.mp4
│   │   └── 另一个作品__20260909-140000/
│   └── 2026-09-10/
└── data/
    ├── assets/                   # 创作者全局图片资产库（供水印/贴图编辑器拖放复用）
    │   └── assets.json
    └── records/                  # JSONL 结构化行为记录日志
```

- 界面仅展示去除 `__YYYYMMDD-HHmmss` 时间戳后缀后的纯作品标题；无后缀的旧目录保持原样显示。
- 只有日期目录下的子文件夹会被识别为作品，日期目录下的散落文件自动忽略。
- 内置文件监听器（`LibraryWatcherManager`，800ms 防抖）与窗口聚焦静默刷新，忽略 `data/records/`、`.DS_Store` 和 `*.tmp`，外部增删改可自动同步。

---

## 核心功能

- **年度创作热力图与筛选检索**：按日历热力图直观展示每天创作数量；支持标题、正文关键词检索，包含/不包含内容类型筛选、分类与标签管理、多种排序方式。
- **作品详情编辑与双栏手机预览**：
  - 网格媒体支持本地选择器批量添加、访达直接拖入指定位置插入、HTML5 拖拽重排（含 FLIP 动画）、移除及预览图同步定位。
  - 9:16 真机比例多档位手机预览，以及全屏多媒体灯箱（缩放 10%–520%、90° 旋转、惯性滚轮翻页、视频控制、下载）。
- **专业导出编辑器（Canvas 2D + 原生 PDF 1.7）**：
  - 独立右侧可折叠胶囊面板：图层排序/编组/锁定/重命名、资产库管理（支持拖拽上画布及安全远程链接导入）、全局水印、逐页贴图、手绘/矩形/椭圆/直线/箭头绘图、行内文字编辑、页面比例/边距设置与导出体积预估。
  - 底层采用自研原生 PDF 1.7 二进制引擎（`/ObjStm` + `/XRef`），全分辨率保留、EXIF 方向校正、全局 XObject 单份复用、WASM 压缩可选（`@jsquash/jpeg` / `webp` / `avif`）。
  - PDF 导出与自定义协议缩略图生成均运行于独立 `worker_threads` 后台线程，不阻塞 Electron 主进程事件循环。
- **批量导出、进度与取消**：支持批量导出 PDF（单作品失败容错汇总、不中断同批其它作品）及零压缩流式 ZIP 打包；长任务支持进度展示、即时取消（`AbortSignal`）以及部分临时文件自动清理。
- **完整三态主题（浅色 / 深色 / 跟随系统）**：自定义轻量主题切换器（`light` / `dark` / `system`），持久化于 `localStorage`，窗口创建阶段即同步系统原生外观色防止白屏闪烁。

---

## 安全与架构

### Electron 主进程模块（`electron/`）

| 模块 | 职责说明 |
| --- | --- |
| `main.cts` | 单实例锁、窗口创建、应用生命周期与全量 IPC 注册、会话粘贴临时文件清理 |
| `preload.cts` | 基于 `contextBridge` 的最小化白名单 API（`window.desktop`） |
| `security.cts` | 路径规范化与 `AuthorizedRootsRegistry`（读写根目录 + 只读媒体白名单分离）、`media://` 安全响应头（`nosniff` 与 SVG CSP 沙盒）、SSRF URL 与固定 IP `createPinnedHttpFetch` 防护 |
| `protocol.cts` | 自定义 `app://`（含 `script-src 'self'` CSP）与 `media://`（Range 206 视频流、只读白名单校验、Worker 池并发缩略图缓存） |
| `library.cts` | 作品库结构探测、v1→v2 迁移、并发扫描、作品创建与原子回滚保存 |
| `assets.cts` | 资产库索引、拖拽落盘、远程图片安全导入（pinned fetch + 字节上限） |
| `pdf.cts` / `pdf-worker.cts` / `pdf-engine.cts` / `pdf-image.cts` | 独立 Worker 线程 PDF 1.7 导出、异步 ESM WASM 解编码、单作品容错与原子写盘 |
| `thumbnail-worker.cts` | `media://` 请求专用异步缩略图编码 Worker 池 |
| `zip.cts` | `fflate` 流式零压缩 ZIP 打包、条目名防穿越清洗与取消清理 |
| `watcher.cts` | 作品库文件系统监听与防抖通知 |
| `store.cts` | 最近打开目录（最多 10 个）持久化与删除回退计算 |
| `logger.cts` | 主进程 2MB 轮转文件日志（`userData/logs/main.log`） |

---

## 开发、测试与覆盖率

```bash
# 安装依赖
npm install

# 启动 Vite + Electron 开发模式
npm run electron:dev

# 类型检查（渲染层 + Electron 主进程）
npm run typecheck

# 严格代码规范检查（零错误零警告，禁止 any 与空 catch）
npm run lint

# 运行 Electron 主进程与前端单元测试
npm test

# 一键全量校验（typecheck + lint + test + vite build）
npm run check

# 生成 Electron + Web 测试覆盖率报告（输出于 coverage/）
npm run test:coverage
```

---

## 构建与发布

```bash
# 本地构建产物并用 Electron 运行验证
npm run electron:start

# 打包桌面安装包（macOS dmg/zip、Windows nsis、Linux AppImage，产物位于 release/）
npm run electron:build

# 离线目录构建验证（无需联网下载 Electron 二进制）
npx electron-builder --dir -c.electronDist=node_modules/electron/dist -c.electronVersion=33.4.11
```

打包配置已包含 `asarUnpack` 对 `node_modules/@jsquash/**/*.{wasm,js}` 的解包、精简剔除前端构建期依赖、`build/` 多平台应用图标及 `build/entitlements.mac.plist` Mac 硬化运行时权限配置。

---

## 隐私与离线承诺

所有媒体文件、文本、水印配置与资产库数据均保留在本地磁盘。除非用户主动使用「通过链接导入资产」功能拉取指定公开 HTTP/HTTPS 图片（且经过严格 SSRF 私网地址拦截与固定 IP 校验），应用不会发起任何网络请求或遥测上报。
