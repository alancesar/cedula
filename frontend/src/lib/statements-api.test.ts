import { afterEach, expect, test, vi } from 'vitest'
import { NoAnswerError } from './api'
import { importStatement, previewStatement } from './statements-api'

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

test.each([
  ['prévia', () => previewStatement(new ArrayBuffer(1), null, new AbortController().signal)],
  ['importação', () => importStatement(new ArrayBuffer(1), '2026-12', false)],
])('desiste da %s depois de 60 segundos sem resposta', async (_name, send) => {
  const clock = new AbortController()
  const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(clock.signal)
  vi.stubGlobal(
    'fetch',
    (_url: string, { signal }: RequestInit) =>
      new Promise((_resolve, reject) => {
        signal?.addEventListener('abort', () => reject(signal.reason))
      }),
  )
  const settled = vi.fn()
  const answer = send().catch(settled)
  expect(timeout).toHaveBeenCalledWith(60_000)

  clock.abort()
  // Not awaited alone: without the limit it would never settle.
  await Promise.race([answer, new Promise((resolve) => setTimeout(resolve, 50))])

  expect(settled).toHaveBeenCalledWith(expect.any(NoAnswerError))
})
