import { useEffect, useEffectEvent, useState } from 'react'

export type DroppedFiles = { files: File[]; hasFolder: boolean }

/**
 * Accepts files dropped anywhere on the window while the component is mounted,
 * so that a missed target never makes the browser leave the page to open the
 * file. Returns whether files are being dragged over it.
 */
export function useFileDrop(onDrop: (dropped: DroppedFiles) => void): boolean {
  const [isDragging, setIsDragging] = useState(false)
  const drop = useEffectEvent(onDrop)

  useEffect(() => {
    function onDragOver(event: DragEvent) {
      // Selected text being dragged is not ours.
      if (!event.dataTransfer?.types.includes('Files')) return
      event.preventDefault()
      event.dataTransfer.dropEffect = 'copy'
      setIsDragging(true)
    }
    function onDragLeave(event: DragEvent) {
      // Moving between elements also fires it; only outside there is no next one.
      if (event.relatedTarget === null) setIsDragging(false)
    }
    function onDropped(event: DragEvent) {
      if (!event.dataTransfer?.types.includes('Files')) return
      event.preventDefault()
      setIsDragging(false)
      const { files, items } = event.dataTransfer
      drop({
        files: [...files],
        hasFolder: [...items].some((item) => item.webkitGetAsEntry()?.isDirectory),
      })
    }

    window.addEventListener('dragover', onDragOver)
    window.addEventListener('dragleave', onDragLeave)
    window.addEventListener('drop', onDropped)
    return () => {
      window.removeEventListener('dragover', onDragOver)
      window.removeEventListener('dragleave', onDragLeave)
      window.removeEventListener('drop', onDropped)
    }
  }, [])

  return isDragging
}
