/**
 * 主进程本地文件日志（带 2MB 体积轮转，最多保留 3 份归档）。
 *
 * 写入位置：app.getPath("userData")/logs/main.log
 * 所有写入均串行排队且内部兜底，绝不因日志磁盘故障影响应用主流程。
 */

import { app } from "electron"
import * as fsp from "node:fs/promises"
import * as path from "node:path"

const MAX_LOG_BYTES = 2 * 1024 * 1024
const MAX_ROTATED_FILES = 3

type LogLevel = "INFO" | "WARN" | "ERROR"

let writeQueue: Promise<void> = Promise.resolve()

function getLogFilePath(): string {
  return path.join(app.getPath("userData"), "logs", "main.log")
}

function formatDetail(detail: unknown): string {
  if (detail === undefined) return ""
  if (detail instanceof Error) {
    return detail.stack || `${detail.name}: ${detail.message}`
  }
  if (typeof detail === "string") return detail
  try {
    return JSON.stringify(detail)
  } catch {
    return String(detail)
  }
}

async function rotateIfNeeded(filePath: string) {
  try {
    const stat = await fsp.stat(filePath)
    if (stat.size < MAX_LOG_BYTES) return
  } catch {
    // 日志文件尚未创建，无需轮转
    return
  }

  for (let index = MAX_ROTATED_FILES; index >= 1; index -= 1) {
    const target = `${filePath}.${index}`
    const source = index === 1 ? filePath : `${filePath}.${index - 1}`
    try {
      await fsp.rm(target, { force: true })
      await fsp.rename(source, target)
    } catch {
      // 历史分片不存在时直接跳过
    }
  }
}

function enqueueLog(level: LogLevel, scope: string, message: string, detail?: unknown) {
  const timestamp = new Date().toISOString()
  const detailText = formatDetail(detail)
  const line = detailText
    ? `[${timestamp}] [${level}] [${scope}] ${message} | ${detailText}\n`
    : `[${timestamp}] [${level}] [${scope}] ${message}\n`

  writeQueue = writeQueue.then(async () => {
    try {
      const filePath = getLogFilePath()
      await fsp.mkdir(path.dirname(filePath), { recursive: true })
      await rotateIfNeeded(filePath)
      await fsp.appendFile(filePath, line, "utf8")
    } catch (error) {
      console.error("[logger] 写入主进程日志失败：", error)
    }
  })
}

export function logInfo(scope: string, message: string, detail?: unknown) {
  enqueueLog("INFO", scope, message, detail)
}

export function logWarn(scope: string, message: string, detail?: unknown) {
  console.warn(`[${scope}] ${message}`, detail ?? "")
  enqueueLog("WARN", scope, message, detail)
}

export function logError(scope: string, message: string, detail?: unknown) {
  console.error(`[${scope}] ${message}`, detail ?? "")
  enqueueLog("ERROR", scope, message, detail)
}
