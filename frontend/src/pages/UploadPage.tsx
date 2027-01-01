import { useEffect, useState } from 'react'
import { useLocation } from 'react-router'
import { BatchUpload } from '@/components/upload/BatchUpload'
import { SingleUpload } from '@/components/upload/SingleUpload'
import { peekFiles, releaseFiles } from '@/lib/file-handover'

type Selection = { id: number; files: File[] }

/** One file is checked as a note, and several as a list. */
export function UploadPage() {
  // The files given to Análise. This state survives StrictMode mounting twice; their
  // place in memory does not.
  const { state } = useLocation()
  const [{ id, files }, setSelection] = useState<Selection>(() => ({
    id: 0,
    files: peekFiles(state),
  }))
  useEffect(() => releaseFiles(), [])

  // The id makes a new selection start from nothing.
  const open = (next: File[]) => setSelection((last) => ({ id: last.id + 1, files: next }))
  const takesFocus = id > 0

  return files.length > 1 ? (
    <BatchUpload
      key={id}
      files={files}
      takesFocus={takesFocus}
      onChoose={open}
      onCancel={() => open([])}
    />
  ) : (
    <SingleUpload key={id} initialFile={files[0]} takesFocus={takesFocus} onSeveral={open} />
  )
}
