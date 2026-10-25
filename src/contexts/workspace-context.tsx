import { createContext, useContext, useEffect, useMemo, useRef, type ReactNode } from "react"

import { useMediaLibrary } from "@/hooks/use-media-library"
import { useRecentDirectories } from "@/hooks/use-recent-directories"
import { useViewFocus } from "@/hooks/use-view-focus"
import { useWorkSelection } from "@/hooks/use-work-selection"
import { useWorkTasks } from "@/hooks/use-work-tasks"

export type WorkspaceLibraryValue = ReturnType<typeof useMediaLibrary>
export type WorkspaceRecentValue = ReturnType<typeof useRecentDirectories>
export type WorkspaceSelectionValue = ReturnType<typeof useWorkSelection>
export type WorkspaceTasksValue = ReturnType<typeof useWorkTasks>
export type WorkspaceViewFocusValue = ReturnType<typeof useViewFocus>

export interface WorkspaceContextValue {
  library: WorkspaceLibraryValue
  recent: WorkspaceRecentValue
  selection: WorkspaceSelectionValue
  tasks: WorkspaceTasksValue
  viewFocus: WorkspaceViewFocusValue
}

export const WorkspaceContext = createContext<WorkspaceContextValue | null>(null)
export const WorkspaceLibraryContext = createContext<WorkspaceLibraryValue | null>(null)
export const WorkspaceRecentContext = createContext<WorkspaceRecentValue | null>(null)
export const WorkspaceSelectionContext = createContext<WorkspaceSelectionValue | null>(null)
export const WorkspaceTasksContext = createContext<WorkspaceTasksValue | null>(null)
export const WorkspaceViewFocusContext = createContext<WorkspaceViewFocusValue | null>(null)

/**
 * 统一的工作区状态容器：将作品库、最近记录、多选、弹窗任务与视图定位拆分为独立子 Context，
 * 避免输入检索或导出进度等高频更新触发无关组件全树重渲染。
 */
export function WorkspaceProvider({ children }: { children: ReactNode }) {
  const library = useMediaLibrary()
  const recent = useRecentDirectories({
    chooseLibraryDirectory: library.chooseDirectory,
    openDirectory: library.openDirectory,
  })
  const selection = useWorkSelection(library.filteredWorks)
  const tasks = useWorkTasks({
    rootPath: library.rootPath,
    structure: library.structure,
    works: library.works,
    rescan: library.rescan,
    migrateStructure: library.migrateStructure,
    selectedWorks: selection.selectedWorks,
    exitSelectMode: selection.exitSelectMode,
  })
  const viewFocus = useViewFocus({
    viewMode: library.viewMode,
    setViewMode: library.setViewMode,
    setSelectedDateKeys: library.setSelectedDateKeys,
  })

  const aggregated = useMemo(
    () => ({ library, recent, selection, tasks, viewFocus }),
    [library, recent, selection, tasks, viewFocus],
  )

  // 防导航守卫：把文件拖到应用其它区域（弹窗外、空白处）松手时，
  // Electron 默认会当成页面导航直接打开该文件，导致整个应用被替换。
  // 这里在窗口层统一拦截拖放事件，弹窗网格自己的 onDrop 仍会先正常处理。
  useEffect(() => {
    const prevent = (event: DragEvent) => event.preventDefault()
    window.addEventListener("dragover", prevent)
    window.addEventListener("drop", prevent)
    return () => {
      window.removeEventListener("dragover", prevent)
      window.removeEventListener("drop", prevent)
    }
  }, [])

  // 本地目录变化监听 + 窗口重新聚焦节流静默刷新
  const lastSilentRescanAtRef = useRef(0)
  const silentSyncStateRef = useRef({
    rootPath: library.rootPath,
    isScanning: library.isScanning,
    rescan: library.rescan,
    busy:
      tasks.workOpen ||
      tasks.batchDeleting ||
      tasks.deleting ||
      tasks.migrating ||
      Boolean(tasks.packaging) ||
      Boolean(tasks.pdfExporting),
  })
  silentSyncStateRef.current = {
    rootPath: library.rootPath,
    isScanning: library.isScanning,
    rescan: library.rescan,
    busy:
      tasks.workOpen ||
      tasks.batchDeleting ||
      tasks.deleting ||
      tasks.migrating ||
      Boolean(tasks.packaging) ||
      Boolean(tasks.pdfExporting),
  }

  useEffect(() => {
    const triggerSilentRescan = (minIntervalMs: number) => {
      const state = silentSyncStateRef.current
      if (!state.rootPath || state.isScanning || state.busy) return
      const now = Date.now()
      if (now - lastSilentRescanAtRef.current < minIntervalMs) return
      lastSilentRescanAtRef.current = now
      void state.rescan().catch(() => undefined)
    }

    const unsubscribe = window.desktop?.onLibraryChanged?.((changedRoot) => {
      if (changedRoot === silentSyncStateRef.current.rootPath) {
        triggerSilentRescan(800)
      }
    })
    const handleFocus = () => triggerSilentRescan(3000)
    window.addEventListener("focus", handleFocus)
    return () => {
      unsubscribe?.()
      window.removeEventListener("focus", handleFocus)
    }
  }, [])

  return (
    <WorkspaceContext.Provider value={aggregated}>
      <WorkspaceLibraryContext.Provider value={library}>
        <WorkspaceRecentContext.Provider value={recent}>
          <WorkspaceSelectionContext.Provider value={selection}>
            <WorkspaceTasksContext.Provider value={tasks}>
              <WorkspaceViewFocusContext.Provider value={viewFocus}>
                {children}
              </WorkspaceViewFocusContext.Provider>
            </WorkspaceTasksContext.Provider>
          </WorkspaceSelectionContext.Provider>
        </WorkspaceRecentContext.Provider>
      </WorkspaceLibraryContext.Provider>
    </WorkspaceContext.Provider>
  )
}

export function useWorkspace() {
  const ctx = useContext(WorkspaceContext)
  if (!ctx) throw new Error("useWorkspace 必须在 WorkspaceProvider 内部使用。")
  return ctx
}

export function useWorkspaceLibrary(): WorkspaceLibraryValue {
  const slice = useContext(WorkspaceLibraryContext)
  const fallback = useContext(WorkspaceContext)?.library
  const resolved = slice ?? fallback
  if (!resolved) throw new Error("useWorkspaceLibrary 必须在 WorkspaceProvider 内部使用。")
  return resolved
}

export function useWorkspaceRecent(): WorkspaceRecentValue {
  const slice = useContext(WorkspaceRecentContext)
  const fallback = useContext(WorkspaceContext)?.recent
  const resolved = slice ?? fallback
  if (!resolved) throw new Error("useWorkspaceRecent 必须在 WorkspaceProvider 内部使用。")
  return resolved
}

export function useWorkspaceSelection(): WorkspaceSelectionValue {
  const slice = useContext(WorkspaceSelectionContext)
  const fallback = useContext(WorkspaceContext)?.selection
  const resolved = slice ?? fallback
  if (!resolved) throw new Error("useWorkspaceSelection 必须在 WorkspaceProvider 内部使用。")
  return resolved
}

export function useWorkspaceTasks(): WorkspaceTasksValue {
  const slice = useContext(WorkspaceTasksContext)
  const fallback = useContext(WorkspaceContext)?.tasks
  const resolved = slice ?? fallback
  if (!resolved) throw new Error("useWorkspaceTasks 必须在 WorkspaceProvider 内部使用。")
  return resolved
}

export function useWorkspaceViewFocus(): WorkspaceViewFocusValue {
  const slice = useContext(WorkspaceViewFocusContext)
  const fallback = useContext(WorkspaceContext)?.viewFocus
  const resolved = slice ?? fallback
  if (!resolved) throw new Error("useWorkspaceViewFocus 必须在 WorkspaceProvider 内部使用。")
  return resolved
}
