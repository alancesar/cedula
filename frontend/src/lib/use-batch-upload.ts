import { useEffect, useEffectEvent, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { ApiError } from '@/lib/api'
import {
  canImport,
  canRemove,
  contentIdOf,
  importQueue,
  inMonthOrder,
  needsVerifying,
  type BatchRow,
} from '@/lib/batch-rules'
import { importStatement, previewStatement } from '@/lib/statements-api'
import {
  fileTooLarge,
  fileUnreadable,
  isConflict,
  maxFileBytes,
  previewFailure,
  refusedFileTitle,
  unconfirmed,
  wasStored,
  type Failure,
  type Recheck,
} from '@/lib/upload-rules'

export type BatchUpload = {
  rows: BatchRow[]
  /** The rows of the imports started so far, which may have stopped halfway. */
  startedIds: number[]
}

const refused = (text: string): Failure => ({
  title: refusedFileTitle,
  text,
  recovery: 'choose-file',
})

/** Several files, each with its own preview, imported one at a time by one click. */
export function useBatchUpload(files: File[]) {
  const queryClient = useQueryClient()
  const [batch, setBatch] = useState<BatchUpload>(() => ({
    rows: files.map((file, id) => ({
      id,
      name: file.name,
      content: null,
      contentId: id,
      phase: 'checking',
      month: null,
      preview: null,
      failure: null,
      recheck: null,
      replace: false,
      lostImport: null,
    })),
    startedIds: [],
  }))
  // What is about to be on screen, as in useStatementUpload.
  const latest = useRef(batch)
  const lastChecks = useRef(new Map<number, AbortController>())
  const isSorted = useRef(false)
  /** Aborted when the page goes away. */
  const visit = useRef<AbortController>(null)

  const open = useEffectEvent((signal: AbortSignal) => {
    files.forEach((file, id) => void read(file, id, signal))
  })
  useEffect(() => {
    const controller = new AbortController()
    const checks = lastChecks.current
    visit.current = controller
    open(controller.signal)
    return () => {
      controller.abort()
      for (const check of checks.values()) check.abort()
    }
  }, [])

  function show(next: BatchUpload) {
    // Only once: a row must not move while its month is being changed.
    if (!isSorted.current && next.rows.every(({ phase }) => phase !== 'checking')) {
      isSorted.current = true
      next = { ...next, rows: inMonthOrder(next.rows) }
    }
    latest.current = next
    setBatch(next)
  }

  function update(id: number, change: Partial<BatchRow>) {
    const { rows, startedIds } = latest.current
    show({ startedIds, rows: rows.map((row) => (row.id === id ? { ...row, ...change } : row)) })
  }

  const find = (id: number) => latest.current.rows.find((row) => row.id === id)
  const isImporting = () => latest.current.rows.some(({ phase }) => phase === 'importing')

  async function read(file: File, id: number, signal: AbortSignal) {
    if (file.size > maxFileBytes) {
      return update(id, { phase: 'failed', failure: refused(fileTooLarge) })
    }
    let content: ArrayBuffer
    try {
      content = await file.arrayBuffer()
    } catch {
      if (!signal.aborted) update(id, { phase: 'failed', failure: refused(fileUnreadable) })
      return
    }
    if (signal.aborted || !find(id)) return
    update(id, { content, contentId: contentIdOf(id, content, latest.current.rows) })
    void check(id, null)
  }

  /** Asks for a preview. Only the answer to the row's last question is used. */
  async function check(id: number, month: string | null, recheck: Recheck | null = null) {
    const row = find(id)
    if (!row?.content) return
    lastChecks.current.get(id)?.abort()
    const controller = new AbortController()
    lastChecks.current.set(id, controller)
    const { content, lostImport } = row
    // The tick was for the statement that the old preview showed.
    update(id, { phase: 'checking', month, recheck, replace: false })
    try {
      const preview = await previewStatement(content, month, controller.signal)
      if (controller.signal.aborted) return
      if (lostImport && wasStored(preview, lostImport)) {
        update(id, {
          phase: 'done',
          preview: { ...preview, month: lostImport.month },
          replace: lostImport.replaced,
          failure: null,
          recheck: null,
        })
        void queryClient.invalidateQueries()
        recheckMonths([lostImport.month])
        return
      }
      update(id, { phase: 'ready', preview, failure: null })
    } catch (error) {
      if (controller.signal.aborted) return
      const isVerifying = recheck === 'not-imported' && lostImport !== null
      update(id, { phase: 'failed', failure: previewFailure(error, isVerifying) })
    }
  }

  /** Previews asked before these months changed may not say what is stored now. */
  function recheckMonths(months: string[]) {
    for (const { id, phase, month, preview, recheck } of latest.current.rows) {
      // Its answer may have been read before the change, whatever the month.
      if (phase === 'checking') void check(id, month, recheck)
      if (phase !== 'ready' || preview === null) continue
      const seen = [preview.month, preview.current_statement?.month]
      if (seen.some((month) => month !== undefined && months.includes(month))) {
        void check(id, preview.month)
      }
    }
  }

  function changeMonth(id: number, month: string) {
    const row = find(id)
    if (!row || isImporting() || row.phase === 'done' || needsVerifying(row)) return
    void check(id, month)
  }

  function setReplace(id: number, replace: boolean) {
    const row = find(id)
    if (isImporting() || row?.phase !== 'ready') return
    if (row.preview?.situation === 'month_imported') update(id, { replace })
  }

  /** Repeats the preview after a failure. It never repeats an import. */
  function retry(id: number) {
    const row = find(id)
    if (isImporting() || row?.phase !== 'failed') return
    void check(id, row.month, row.recheck)
  }

  function remove(id: number) {
    const row = find(id)
    if (!row || isImporting() || !canRemove(row)) return
    lastChecks.current.get(id)?.abort()
    const { rows, startedIds } = latest.current
    show({
      rows: rows.filter((each) => each.id !== id),
      startedIds: startedIds.filter((each) => each !== id),
    })
  }

  /** Imports what is on screen, one at a time, and stops at the first failure. */
  async function confirm() {
    const now = latest.current
    // Only what the user can see: a newer preview may not have been rendered yet.
    if (now !== batch || !canImport(now.rows)) return
    const signal = visit.current?.signal
    const queue = importQueue(now.rows)
    const doneIds = now.rows.filter(({ phase }) => phase === 'done').map(({ id }) => id)
    show({ rows: now.rows, startedIds: [...doneIds, ...queue.map(({ id }) => id)] })
    const tried: string[] = []
    for (const row of queue) {
      // Leaving the page stops after the statement being sent.
      if (signal?.aborted) break
      tried.push(row.preview!.month)
      if (!(await importRow(row))) break
    }
    // Everything: a replacement changes every total, and SQLite reuses ids.
    void queryClient.invalidateQueries()
    if (!signal?.aborted) recheckMonths(tried)
  }

  /** Returns whether it was stored. */
  async function importRow({ id, content, preview }: BatchRow): Promise<boolean> {
    if (content === null || preview === null) return false
    const { month } = preview
    const replace = preview.situation === 'month_imported'
    update(id, { phase: 'importing', recheck: null })
    try {
      const stored = await importStatement(content, month, replace)
      update(id, { phase: 'done', preview: { ...preview, ...stored }, lostImport: null })
      return true
    } catch (error) {
      if (!(error instanceof ApiError)) {
        update(id, {
          phase: 'failed',
          month,
          failure: unconfirmed,
          recheck: 'not-imported',
          lostImport: { month, replaced: replace },
        })
      } else if (isConflict(error)) {
        if (!visit.current?.signal.aborted) void check(id, month, 'changed')
      } else {
        const failure = previewFailure(error, false)
        update(id, { phase: 'failed', month, failure, recheck: 'not-imported' })
      }
      return false
    }
  }

  return { batch, changeMonth, setReplace, retry, remove, confirm }
}
