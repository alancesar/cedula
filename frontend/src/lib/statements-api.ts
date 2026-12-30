import { request } from '@/lib/api'

export type Situation = 'new' | 'repeated_file' | 'month_imported'

export type StatementCounts = {
  total_cents: number
  transaction_count: number
  payment_count: number
  categorized_count: number
  uncategorized_count: number
}

export type CurrentStatement = {
  id: number
  /** YYYY-MM, like every month here. */
  month: string
  period_start: string
  period_end: string
  total_cents: number
  transaction_count: number
}

export type StatementPreview = StatementCounts & {
  situation: Situation
  suggested_month: string
  /** The one asked about. A repeated file may be stored in another month. */
  month: string
  period_start: string
  period_end: string
  current_statement: CurrentStatement | null
}

export type ImportedStatement = StatementCounts & {
  id: number
  month: string
  period_start: string
  period_end: string
}

/** `month` null asks about the month the file suggests. */
export function previewStatement(
  content: ArrayBuffer,
  month: string | null,
  signal: AbortSignal,
): Promise<StatementPreview> {
  const query = month === null ? '' : `?${new URLSearchParams({ month })}`
  return send(`/api/statements/preview${query}`, content, signal)
}

export function importStatement(
  content: ArrayBuffer,
  month: string,
  replace: boolean,
): Promise<ImportedStatement> {
  const query = new URLSearchParams({ month, replace: String(replace) })
  return send(`/api/statements?${query}`, content)
}

function send<T>(url: string, content: ArrayBuffer, signal?: AbortSignal): Promise<T> {
  const headers = { 'Content-Type': 'application/octet-stream' }
  return request(url, { method: 'POST', headers, body: content }, signal)
}
