import { useQuery } from '@tanstack/react-query'
import { Navigate } from 'react-router'
import { PageTitle } from '@/components/PageTitle'
import { SessionState } from '@/components/SessionState'
import { sessionQuery } from '@/lib/session-api'

/**
 * Where a login that failed ends. Who did not sign in sees LoginPage here, as at any
 * other address; for who did, or needs no login, there is nothing to do.
 */
export function EnterPage() {
  const query = useQuery(sessionQuery)
  if (query.data) return <Navigate to="/" replace />
  return (
    <>
      <PageTitle>Entrar</PageTitle>
      <SessionState query={query} />
    </>
  )
}
