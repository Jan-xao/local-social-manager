import type { PdfWatermarkElement } from "@/types/desktop"
import type { useWatermarkElements } from "./hooks/use-watermark-elements"
import { layerDisplayName } from "./utils"

export function LayerNameInput({ element, editor }: {
  element: PdfWatermarkElement
  editor: Pick<ReturnType<typeof useWatermarkElements>, "renameValue" | "setRenameValue" | "renameCancelRef" | "commitRename">
}) {
  const { renameValue, setRenameValue, renameCancelRef, commitRename } = editor
  return (
    <input
      autoFocus
      value={renameValue}
      placeholder={layerDisplayName(element)}
      aria-label="图层名称"
      onChange={(event) => setRenameValue(event.target.value)}
      onFocus={(event) => event.currentTarget.select()}
      onBlur={() => commitRename(element.id)}
      onKeyDown={(event) => {
        if (event.key === "Enter") {
          event.preventDefault()
          event.currentTarget.blur()
        } else if (event.key === "Escape") {
          event.preventDefault()
          renameCancelRef.current = true
          event.currentTarget.blur()
        }
      }}
      onPointerDown={(event) => event.stopPropagation()}
      onClick={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
      className="min-w-0 flex-1 rounded border border-primary/50 bg-white px-1 py-0.5 text-[11px] outline-none"
    />
  )
}

