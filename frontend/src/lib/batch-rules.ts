import type { StatementPreview } from '@/lib/statements-api'
import type { Failure, LostImport, Recheck } from '@/lib/upload-rules'

/** One of several files sent together. */
export type BatchRow = {
  id: number
  name: string
  /** Read once, so that what is imported is exactly what was previewed. */
  content: ArrayBuffer | null
  /** The same for files with the same bytes. */
  contentId: number
  /** While `checking`, `preview` and `failure` are the previous ones. */
  phase: 'checking' | 'ready' | 'failed' | 'importing' | 'done'
  /** The month asked about. Null asks for the suggested one. */
  month: string | null
  preview: StatementPreview | null
  failure: Failure | null
  recheck: Recheck | null
  /** Ticked by the user, for the preview on screen only. Once done, what happened. */
  replace: boolean
  lostImport: LostImport | null
}

export type RowStatus =
  | { kind: 'checking' | 'failed' | 'importing' | 'done' | 'new' | 'month-imported' | 'repeated' }
  /** Another file of the selection has the same bytes. */
  | { kind: 'copy'; of: string }
  /** Another file that would be imported has the same month. */
  | { kind: 'same-month' }

/** The id of the first row with these bytes, or its own. */
export function contentIdOf(id: number, content: ArrayBuffer, rows: BatchRow[]): number {
  const bytes = new Uint8Array(content)
  const equal = rows.find((row) => {
    if (row.id === id || row.content?.byteLength !== bytes.length) return false
    const others = new Uint8Array(row.content)
    return bytes.every((byte, index) => byte === others[index])
  })
  return equal?.contentId ?? id
}

function copiedFrom(row: BatchRow, rows: BatchRow[]): BatchRow | null {
  const first = rows.reduce(
    (lowest, each) =>
      each.contentId === row.contentId && each.id < lowest.id ? each : lowest,
    row,
  )
  return first === row ? null : first
}

/** Whether the user wants it in, before looking at the months of the others. */
function isWanted(row: BatchRow, rows: BatchRow[]): boolean {
  if (row.phase !== 'ready' || row.preview === null) return false
  if (copiedFrom(row, rows) !== null) return false
  const { situation } = row.preview
  return situation === 'new' || (situation === 'month_imported' && row.replace)
}

function isImportable(row: BatchRow, rows: BatchRow[]): boolean {
  return (
    isWanted(row, rows) &&
    !rows.some(
      (each) =>
        each.id !== row.id && each.preview?.month === row.preview?.month && isWanted(each, rows),
    )
  )
}

export function rowStatus(row: BatchRow, rows: BatchRow[]): RowStatus {
  if (row.phase !== 'ready' || row.preview === null) {
    return { kind: row.phase === 'ready' ? 'checking' : row.phase }
  }
  const first = copiedFrom(row, rows)
  if (first !== null) return { kind: 'copy', of: first.name }
  if (row.preview.situation === 'repeated_file') return { kind: 'repeated' }
  if (isWanted(row, rows) && !isImportable(row, rows)) return { kind: 'same-month' }
  return { kind: row.preview.situation === 'new' ? 'new' : 'month-imported' }
}

const byMonth = (a: BatchRow, b: BatchRow) =>
  // Months are YYYY-MM. What could not be read goes last.
  (a.preview?.month ?? '9999-99').localeCompare(b.preview?.month ?? '9999-99')

export function inMonthOrder(rows: BatchRow[]): BatchRow[] {
  return rows.toSorted(byMonth)
}

/**
 * What a click imports, oldest month first: a refund or a later installment takes
 * the category of a purchase that is already stored.
 */
export function importQueue(rows: BatchRow[]): BatchRow[] {
  return inMonthOrder(rows.filter((row) => isImportable(row, rows)))
}

/** Whether a click can start. A lost import has to be cleared up first. */
export function canImport(rows: BatchRow[]): boolean {
  return (
    importQueue(rows).length > 0 &&
    !rows.some(
      (row) =>
        row.phase === 'checking' || row.phase === 'importing' || needsVerifying(row),
    )
  )
}

/**
 * From a lost answer until a preview tells what happened, also while it is asked.
 * Until then the row can neither change month nor leave, and nothing else goes on.
 */
export function needsVerifying(row: BatchRow): boolean {
  return (
    row.lostImport !== null &&
    row.recheck === 'not-imported' &&
    (row.phase === 'failed' || row.phase === 'checking')
  )
}

export function canRemove(row: BatchRow): boolean {
  return row.phase !== 'done' && !needsVerifying(row)
}

/** "3 faturas" */
export function statementsText(count: number): string {
  return `${count} ${count === 1 ? 'fatura' : 'faturas'}`
}

export function importLabel(queue: BatchRow[]): string {
  if (queue.length === 0) return 'Importar faturas'
  const replacing = queue.filter((row) => row.preview?.situation === 'month_imported').length
  if (replacing === queue.length) return `Substituir ${statementsText(replacing)}`
  const label = `Importar ${statementsText(queue.length)}`
  return replacing === 0 ? label : `${label}, substituindo ${replacing}`
}
