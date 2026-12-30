import { useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { ApiError } from '@/lib/api'
import {
  importStatement,
  previewStatement,
  type StatementPreview,
} from '@/lib/statements-api'
import type { DroppedFiles } from '@/lib/use-file-drop'

/** Same limit and text as the API, which would only refuse after the upload. */
const maxFileBytes = 5 * 1024 * 1024
const fileTooLarge = 'O arquivo passa do limite de 5 MB.'

type Selection = {
  name: string
  /** Read once, so that what is imported is exactly what was previewed. */
  content: ArrayBuffer
}

/** What the user can do about a failure. */
export type Recovery = 'retry' | 'choose-file' | 'verify'
export type Failure = { title: string; text: string; recovery: Recovery }

/** Why the preview on screen is not the first one for this file. */
export type Recheck = 'changed' | 'not-imported'

export type Upload =
  | { phase: 'empty' }
  | ({
      /** While `checking`, `preview` and `failure` are the previous ones. */
      phase: 'checking' | 'ready' | 'failed' | 'importing'
      preview: StatementPreview | null
      failure: Failure | null
      recheck: Recheck | null
    } & Request)
  | { phase: 'done'; preview: StatementPreview; replaced: boolean }

type Request = {
  selection: Selection
  /** Null asks for the suggested one. */
  month: string | null
  /** An import of this file whose answer was lost: it may have been stored. */
  lostImport: { month: string; replaced: boolean } | null
}

const empty: Upload = { phase: 'empty' }

export function useStatementUpload() {
  const queryClient = useQueryClient()
  const [upload, setUpload] = useState<Upload>(empty)
  const [fileProblem, setFileProblem] = useState<string | null>(null)
  // What is about to be on screen. Two events can come before React renders again,
  // so every action decides on this and not on `upload`.
  const latest = useRef(upload)
  const lastRead = useRef(0)
  const lastCheck = useRef<AbortController>(null)

  useEffect(
    () => () => {
      lastRead.current++
      lastCheck.current?.abort()
    },
    [],
  )

  function show(next: Upload) {
    latest.current = next
    setUpload(next)
  }

  async function selectFile(file: File) {
    if (latest.current.phase === 'importing') return
    const read = ++lastRead.current
    setFileProblem(null)
    if (file.size > maxFileBytes) return setFileProblem(fileTooLarge)
    let content: ArrayBuffer
    try {
      content = await file.arrayBuffer()
    } catch {
      if (read === lastRead.current) {
        setFileProblem('Não foi possível ler o arquivo. Escolha de novo.')
      }
      return
    }
    if (read !== lastRead.current) return
    void check({ selection: { name: file.name, content }, month: null, lostImport: null }, null)
  }

  function dropFiles({ files, hasFolder }: DroppedFiles) {
    if (latest.current.phase === 'importing') return
    if (files.length > 1) return setFileProblem('Solte um arquivo por vez.')
    if (hasFolder) return setFileProblem('Isso é uma pasta. Solte o arquivo OFX.')
    if (files.length === 1) void selectFile(files[0])
  }

  /** Asks for a preview. Only the answer to the last question is used. */
  async function check(
    { selection, month, lostImport }: Request,
    previous: StatementPreview | null,
    { recheck = null, failure = null }: { recheck?: Recheck | null; failure?: Failure | null } = {},
  ) {
    lastCheck.current?.abort()
    const controller = new AbortController()
    lastCheck.current = controller
    const request = { selection, month, lostImport }
    setFileProblem(null)
    show({ phase: 'checking', ...request, preview: previous, failure, recheck })
    try {
      const preview = await previewStatement(selection.content, month, controller.signal)
      if (controller.signal.aborted) return
      if (
        lostImport &&
        preview.situation === 'repeated_file' &&
        preview.current_statement?.month === lostImport.month
      ) {
        // It is repeated because the import did work. In another month, it did not:
        // the file was already there.
        return finish({ ...preview, month: lostImport.month }, lostImport.replaced)
      }
      show({ phase: 'ready', ...request, preview, failure: null, recheck })
    } catch (error) {
      if (controller.signal.aborted) return
      show({
        phase: 'failed',
        ...request,
        preview: previous,
        failure: previewFailure(error, recheck === 'not-imported' && lostImport !== null),
        recheck,
      })
    }
  }

  function changeMonth(month: string) {
    const now = latest.current
    if (now.phase === 'importing' || !('selection' in now)) return
    void check({ ...now, month }, now.preview, { failure: now.failure })
  }

  /** Repeats the preview after a failure. It never repeats an import. */
  function retry() {
    const now = latest.current
    if (now.phase !== 'failed') return
    void check(now, now.preview, { recheck: now.recheck, failure: now.failure })
  }

  /** Imports the preview on screen, replacing only when it warned about that. */
  async function confirm() {
    const now = latest.current
    // Only what the user can see: a newer preview may not have been rendered yet.
    if (now !== upload || now.phase !== 'ready' || now.preview === null) return
    const { selection, preview, lostImport } = now
    if (preview.situation === 'repeated_file') return
    lastRead.current++
    const replace = preview.situation === 'month_imported'
    const month = preview.month
    setFileProblem(null)
    show({ ...now, phase: 'importing', recheck: null })
    try {
      const stored = await importStatement(selection.content, month, replace)
      finish({ ...preview, ...stored }, replace)
    } catch (error) {
      const request = { selection, month, lostImport }
      if (!(error instanceof ApiError)) {
        // It may have been stored, and the user may leave without verifying.
        void queryClient.invalidateQueries()
        show({
          phase: 'failed',
          ...request,
          lostImport: { month, replaced: replace },
          preview,
          failure: unconfirmed,
          recheck: 'not-imported',
        })
      } else if (conflicts.includes(error.code)) {
        void check(request, preview, { recheck: 'changed' })
      } else {
        const failure = previewFailure(error, false)
        show({ phase: 'failed', ...request, preview, failure, recheck: 'not-imported' })
      }
    }
  }

  function finish(preview: StatementPreview, replaced: boolean) {
    show({ phase: 'done', preview, replaced })
    // Everything: a replacement changes every total, and SQLite reuses ids.
    void queryClient.invalidateQueries()
  }

  function cancel() {
    if (latest.current.phase === 'importing') return
    lastRead.current++
    lastCheck.current?.abort()
    setFileProblem(null)
    show(empty)
  }

  return { upload, fileProblem, selectFile, dropFiles, changeMonth, retry, confirm, cancel }
}

/** Refusals that only mean the database changed after the preview. */
const conflicts = ['repeated_file', 'month_imported', 'import_conflict']

/** Refusals that the same file will always get. */
const fileRefusals = ['invalid_file', 'file_too_large']

const unconfirmed: Failure = {
  title: 'Não deu para confirmar a importação',
  text: 'O aplicativo não respondeu, e a fatura pode ter sido importada ou não. Verifique antes de tentar de novo.',
  recovery: 'verify',
}

function previewFailure(error: unknown, isVerifying: boolean): Failure {
  if (error instanceof ApiError) {
    if (fileRefusals.includes(error.code)) {
      return {
        title: 'Este arquivo não pode ser importado',
        text: error.message,
        recovery: 'choose-file',
      }
    }
    if (error.code === 'invalid_month') {
      return { title: 'Este mês não serve', text: error.message, recovery: 'choose-file' }
    }
    return {
      title: isVerifying ? unconfirmed.title : 'Não foi possível continuar',
      text: error.message,
      recovery: isVerifying ? 'verify' : 'retry',
    }
  }
  if (isVerifying) return unconfirmed
  return {
    title: 'Não foi possível falar com o aplicativo',
    text: 'Confira se ele está rodando e tente de novo.',
    recovery: 'retry',
  }
}
