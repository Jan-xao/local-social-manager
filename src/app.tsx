import { RefreshCw } from "lucide-react"

import { AppHeader } from "@/components/app-header"
import { AppToolbar } from "@/components/app-toolbar"
import { BatchActionBar } from "@/components/batch-action-bar"
import { DateHeatmap } from "@/components/date-heatmap"
import { EmptyState } from "@/components/empty-state"
import { WorkGrid } from "@/components/work-grid"
import { WorkList } from "@/components/work-list"
import { WorkspaceDialogs } from "@/components/workspace-dialogs"
import { WorkspaceProvider, useWorkspace } from "@/contexts/workspace-context"

function WorkspaceShell() {
  const { library, recent, selection, tasks, viewFocus } = useWorkspace()

  return (
    <div className="grid h-svh grid-rows-[64px_minmax(0,1fr)] overflow-hidden bg-background">
      <AppHeader />

      <div className="flex min-h-0">
        {/* 三行布局：常驻的创作指数面板 → 检索工具栏 → 作品内容区 */}
        <main className="grid min-w-0 flex-1 grid-rows-[auto_auto_minmax(0,1fr)]">
          <DateHeatmap
            activity={library.dateActivity}
            selectedDateKeys={library.selectedDateKeys}
            onDatesChange={viewFocus.selectDates}
          />

          <AppToolbar
            query={library.query}
            onQueryChange={library.setQuery}
            sortMode={library.sortMode}
            onSortModeChange={library.setSortMode}
            viewMode={library.viewMode}
            onViewModeChange={viewFocus.changeViewMode}
            selectMode={selection.selectMode}
            onToggleSelectMode={selection.toggleSelectMode}
            selectedDateKeys={library.selectedDateKeys}
            onClearDate={() => viewFocus.selectDates([])}
            resultCount={library.filteredWorks.length}
            includeTypes={library.includeTypes}
            onIncludeTypesChange={library.setIncludeTypes}
            excludeTypes={library.excludeTypes}
            onExcludeTypesChange={library.setExcludeTypes}
            counts={library.counts}
          />

          <section ref={viewFocus.contentRef} className="min-h-0 overflow-auto p-3 sm:p-4 scrollbar-subtle">
            {library.isScanning ? (
              <div className="grid min-h-[360px] place-items-center text-sm text-muted-foreground">
                <div className="flex items-center gap-2"><RefreshCw className="size-4 animate-spin" />正在按日期和作品目录扫描…</div>
              </div>
            ) : library.filteredWorks.length === 0 ? (
              <EmptyState
                hasDirectory={Boolean(library.rootPath)}
                filtered={Boolean(library.rootPath && library.works.length > 0)}
                hasTypeFilter={library.includeTypes.length + library.excludeTypes.length > 0}
                onClearTypeFilters={library.clearTypeFilters}
                onChooseDirectory={() => void recent.chooseDirectory()}
              />
            ) : library.viewMode === "grid" ? (
              <WorkGrid
                works={library.filteredWorks}
                onOpen={tasks.openWork}
                onOpenFolder={tasks.openWorkFolder}
                onExportPdf={tasks.requestExportPdf}
                onDelete={tasks.setWorkToDelete}
                selectMode={selection.selectMode}
                selectedIds={selection.selectedWorkIds}
                onToggleSelect={selection.toggleWorkSelected}
                scrollContainerRef={viewFocus.contentRef}
                pendingFocus={viewFocus.pendingFocus}
                onFocusHandled={viewFocus.clearPendingFocus}
              />
            ) : (
              <WorkList
                works={library.filteredWorks}
                onOpen={tasks.openWork}
                onOpenFolder={tasks.openWorkFolder}
                onExportPdf={tasks.requestExportPdf}
                onDelete={tasks.setWorkToDelete}
                selectMode={selection.selectMode}
                selectedIds={selection.selectedWorkIds}
                onToggleSelect={selection.toggleWorkSelected}
                scrollContainerRef={viewFocus.contentRef}
                pendingFocus={viewFocus.pendingFocus}
                onFocusHandled={viewFocus.clearPendingFocus}
              />
            )}
          </section>
        </main>
      </div>

      <WorkspaceDialogs />
      <BatchActionBar />
    </div>
  )
}

export default function App() {
  return (
    <WorkspaceProvider>
      <WorkspaceShell />
    </WorkspaceProvider>
  )
}
