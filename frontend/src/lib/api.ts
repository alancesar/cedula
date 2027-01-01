import { askForLogin, noteAnswer } from '@/lib/login'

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

export async function request<T>(
  url: string,
  init: RequestInit = {},
  signal?: AbortSignal,
): Promise<T> {
  // Without a limit, an answer that never comes would block the screen forever.
  const timeout = AbortSignal.timeout(timeoutMs)
  let response: Response
  let body: unknown
  try {
    response = await fetch(url, {
      ...init,
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    })
    body = await response.json()
  } catch (cause) {
    throw new NoAnswerError('Sem resposta da API', { cause })
  }
  if (response.ok) {
    noteAnswer()
    return body as T
  }
  // A 500, or Vite's own error when the API is down, is not in this format.
  if (isRefusal(body)) {
    if (body.code === 'login_required') askForLogin()
    throw new ApiError(body.code, body.detail)
  }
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
