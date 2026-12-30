import { useEffect, useState } from 'react'
import { RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'

type Health =
  | { state: 'loading' }
  | { state: 'success'; status: string }
  | { state: 'error' }

async function fetchHealth(signal: AbortSignal): Promise<string> {
  const response = await fetch('/api/health', { signal })
  if (!response.ok) {
    throw new Error(`/api/health respondeu ${response.status}`)
  }
  const body: { status: string } = await response.json()
  return body.status
}

export function ApiStatus() {
  const [attempt, setAttempt] = useState(0)
  const [health, setHealth] = useState<Health>({ state: 'loading' })

  useEffect(() => {
    const controller = new AbortController()
    fetchHealth(controller.signal).then(
      (status) => {
        if (!controller.signal.aborted) setHealth({ state: 'success', status })
      },
      () => {
        if (!controller.signal.aborted) setHealth({ state: 'error' })
      },
    )
    return () => controller.abort()
  }, [attempt])

  function retry() {
    setHealth({ state: 'loading' })
    setAttempt((current) => current + 1)
  }

  return (
    <div className="flex flex-col items-start gap-4">
      {health.state === 'loading' && <p>Consultando a API…</p>}
      {health.state === 'success' && <p>Resposta da API: {health.status}</p>}
      {health.state === 'error' && (
        <>
          <p role="alert" className="text-destructive">
            Não foi possível falar com a API.
          </p>
          <Button onClick={retry}>
            <RefreshCw aria-hidden="true" />
            Tentar de novo
          </Button>
        </>
      )}
    </div>
  )
}
