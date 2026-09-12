/**
 * 「最近打开的作品库」持久化。
 *
 * 网页版原来用 IndexedDB 存 FileSystemDirectoryHandle 句柄 + localStorage 存最后使用的目录 id，
 * 因为浏览器拿不到真实磁盘路径，还要额外维护一份「根目录 id → 本机绝对路径」映射。
 *
 * 桌面版主进程能直接拿到真实绝对路径，所以这里简化为一个 JSON 文件：
 *   app.getPath("userData")/recent-directories.json
 * 记录形如 { id, name, path, selectedAt }，其中 id 直接就是绝对路径（天然唯一，
 * 取代原来的 crypto.randomUUID + isSameEntry 去重），path 供随时重新打开使用。
 */

import { app } from "electron"
import * as fsp from "node:fs/promises"
import * as path from "node:path"

/** 最近列表最多保留的条数（与网页版一致） */
const maximumEntries = 10

export interface RecentDirectoryRecord {
  id: string
  name: string
  path: string
  selectedAt: number
}

interface StoreShape {
  lastId: string
  directories: RecentDirectoryRecord[]
}

function storeFilePath() {
  return path.join(app.getPath("userData"), "recent-directories.json")
}

/** 读取整个存储文件；损坏或不存在时回退为空数据，保证启动流程不被历史脏数据卡住 */
async function readStore(): Promise<StoreShape> {
  try {
    const raw = await fsp.readFile(storeFilePath(), "utf8")
    const parsed = JSON.parse(raw) as Partial<StoreShape> | null
    const directories = Array.isArray(parsed?.directories)
      ? parsed!.directories.filter(
        (entry): entry is RecentDirectoryRecord =>
          Boolean(entry) && typeof entry.id === "string" && typeof entry.path === "string" && typeof entry.name === "string",
      )
      : []
    return {
      lastId: typeof parsed?.lastId === "string" ? parsed.lastId : "",
      directories,
    }
  } catch {
    return { lastId: "", directories: [] }
  }
}

/** 串行队列：防止连续增删最近目录时并发覆盖 JSON 文件 */
let storeTaskQueue: Promise<unknown> = Promise.resolve()
function enqueueStoreTask<T>(task: () => Promise<T>): Promise<T> {
  const next = storeTaskQueue.then(task, task)
  storeTaskQueue = next.catch(() => undefined)
  return next
}

async function writeStore(shape: StoreShape) {
  const target = storeFilePath()
  await fsp.mkdir(path.dirname(target), { recursive: true })
  const temporary = `${target}.tmp`
  await fsp.writeFile(temporary, JSON.stringify(shape, null, 2), "utf8")
  await fsp.rename(temporary, target)
}

/** 读取最近打开的目录列表（按最近使用时间倒序） */
export async function loadRecentDirectories(): Promise<RecentDirectoryRecord[]> {
  const { directories } = await readStore()
  return directories.slice().sort((left, right) => right.selectedAt - left.selectedAt)
}

/** 记住一个刚打开/新建的目录：以绝对路径为 id 去重后插到最前，并同时记为该「最后使用」目录 */
export function rememberDirectory(rootPath: string, name: string): Promise<RecentDirectoryRecord[]> {
  return enqueueStoreTask(async () => {
    const { directories } = await readStore()
    const entry: RecentDirectoryRecord = { id: rootPath, name, path: rootPath, selectedAt: Date.now() }
    const next = [entry, ...directories.filter((item) => item.id !== rootPath)].slice(0, maximumEntries)
    await writeStore({ lastId: rootPath, directories: next })
    return next.slice().sort((left, right) => right.selectedAt - left.selectedAt)
  })
}

/** 移除指定最近目录记录后，计算按时间倒序的列表及新的 lastId（纯函数，便于单测） */
export function computeNextRecentStateAfterRemove(
  directories: RecentDirectoryRecord[],
  lastId: string,
  id: string,
): StoreShape {
  const next = directories
    .filter((item) => item.id !== id)
    .slice()
    .sort((left, right) => right.selectedAt - left.selectedAt)
  const nextLastId = lastId === id ? (next[0]?.id ?? "") : lastId
  return {
    lastId: next.length === 0 ? "" : nextLastId,
    directories: next,
  }
}

/** 从最近列表移除一项；若删除的正是当前「最后使用」目录，则同步回退到最新一项或空字符串 */
export function removeRecentDirectory(id: string): Promise<RecentDirectoryRecord[]> {
  return enqueueStoreTask(async () => {
    const { directories, lastId } = await readStore()
    const nextState = computeNextRecentStateAfterRemove(directories, lastId, id)
    await writeStore(nextState)
    return nextState.directories
  })
}

/** 读取「最后使用的目录 id」（即绝对路径）；不存在时返回空字符串 */
export async function getLastDirectoryId(): Promise<string> {
  const { lastId } = await readStore()
  return lastId
}
