import { Notice } from '@/components/Notice'
import { Button } from '@/components/ui/button'
import { errorText } from '@/lib/error-text'

/** While it is not known who uses the app. */
export function SessionState({
  query,
}: {
  query: { error: Error | null; isFetching: boolean; refetch: () => unknown }
}) {
  const failure = query.error && errorText(query.error, 'Não foi possível abrir esta página')
  if (!failure) return <p className="text-muted-foreground">Carregando…</p>
  return (
    <Notice role="alert" title={failure.title}>
      <p>{failure.text}</p>
      <Button
        aria-disabled={query.isFetching}
        onClick={() => void query.refetch()}
        className="mt-3"
      >
        Tentar de novo
      </Button>
    </Notice>
  )
}
