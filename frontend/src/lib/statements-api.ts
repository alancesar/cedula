export type Situation = 'new' | 'repeated_file' | 'month_imported'

type StatementCounts = {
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

/** The API refused, and `message` can be shown to the user. Nothing was saved. */
export class ApiError extends Error {
  readonly code: string

  constructor(code: string, detail: string) {
    super(detail)
    this.code = code
  }
}

/** There was no answer, or none that says what happened. */
export class NoAnswerError extends Error {}

const timeoutMs = 60_000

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

async function send<T>(url: string, content: ArrayBuffer, signal?: AbortSignal): Promise<T> {
  // Without a limit, an answer that never comes would block the screen forever.
  const timeout = AbortSignal.timeout(timeoutMs)
  let response: Response
  let body: unknown
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/octet-stream' },
      body: content,
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    })
    body = await response.json()
  } catch (cause) {
    throw new NoAnswerError('Sem resposta da API', { cause })
  }
  if (response.ok) return body as T
  // A 500, or Vite's own error when the API is down, is not in this format.
  if (isRefusal(body)) throw new ApiError(body.code, body.detail)
  throw new NoAnswerError(`A API respondeu ${response.status}`)
}

function isRefusal(body: unknown): body is { code: string; detail: string } {
  return (
    typeof body === 'object' &&
    body !== null &&
    'code' in body &&
    typeof body.code === 'string' &&
    'detail' in body &&
    typeof body.detail === 'string'
  )
}
