/**
 * 资产导出：把选中的资产文件复制到用户指定目录。
 *
 * 纯 Node 实现，不依赖 Electron，便于集成测试直接调用：
 * - 导出文件名使用资产展示名 + 原扩展名；
 * - 非法字符自动清洗；
 * - 重名自动追加 (2)、(3)；
 * - 按字节回报进度（大文件也能平滑推进），单个失败不中断其余文件。
 */

import { createReadStream } from "node:fs"
import { pipeline } from "node:stream/promises"
import * as fsp from "node:fs/promises"
import * as path from "node:path"

import { resolveUniqueFileName, sanitizeExportBaseName } from "./asset-utils.cjs"

/** 一个待导出的资产文件 */
export interface AssetExportEntry {
  /** 展示名称（用作导出文件名主体） */
  name: string
  /** 资产库内的真实文件名（用于取扩展名） */
  fileName: string
  /** 源文件绝对路径 */
  sourcePath: string
  /** 文件体积（字节）：用于进度统计 */
  size: number
}

/** 导出失败条目 */
export interface AssetExportFailure {
  name: string
  reason: string
}

/** 导出结果 */
export interface AssetExportOutcome {
  exported: number
  failed: AssetExportFailure[]
}

/** 进度回调：processed / total 均为字节数 */
export type AssetExportProgress = (processed: number, total: number) => void

/** 独占创建成功后才拥有目标文件；并发导出遇到重名时重新编号。 */
async function reserveFile(directory: string, used: Set<string>, base: string, ext: string) {
  for (;;) {
    const target = path.join(directory, resolveUniqueFileName(used, base, ext))
    try {
      return { target, handle: await fsp.open(target, "wx") }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error
    }
  }
}

/**
 * 把一组资产文件导出到指定目录。
 * 遇到失败会记录并跳过，最终返回成功数量与失败原因，便于界面给出汇总反馈。
 */
export async function exportAssetFiles(
  entries: AssetExportEntry[],
  directory: string,
  onProgress?: AssetExportProgress,
): Promise<AssetExportOutcome> {
  await fsp.mkdir(directory, { recursive: true })
  // 总字节数用于计算百分比；空列表时直接返回
  const total = entries.reduce((sum, entry) => sum + Math.max(0, entry.size || 0), 0)
  let processed = 0
  let exported = 0
  const failed: AssetExportFailure[] = []
  // 同一次导出内的重名去重；同时预填目标目录已有文件名，避免覆盖用户原有文件
  const usedNames = new Set<string>()
  try {
    const existing = await fsp.readdir(directory)
    for (const name of existing) usedNames.add(name.toLowerCase())
  } catch {
    // 目录刚创建/不可读：忽略，后续复制会给出真实错误
  }

  onProgress?.(0, total)

  for (const entry of entries) {
    const baseName = sanitizeExportBaseName(entry.name)
    // path.extname 返回带点的扩展名；没有扩展名时留空
    const extension = path.extname(entry.fileName)
    const start = processed
    const end = start + Math.max(0, entry.size || 0)
    try {
      const { target, handle } = await reserveFile(directory, usedNames, baseName, extension)
      try {
        const reader = createReadStream(entry.sourcePath)
        reader.on("data", chunk => {
          processed = Math.min(end, processed + chunk.length)
          onProgress?.(processed, total)
        })
        await pipeline(reader, handle.createWriteStream())
      } catch (error) {
        await handle.close()
        await fsp.rm(target, { force: true })
        throw error
      }
      exported += 1
    } catch (error) {
      failed.push({ name: entry.name, reason: error instanceof Error ? error.message : String(error) })
    }
    if (processed !== end) {
      processed = end
      onProgress?.(processed, total)
    }
  }

  return { exported, failed }
}
