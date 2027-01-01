import { useQuery } from '@tanstack/react-query'
import { Navigate } from 'react-router'
import { IdentityForm } from '@/components/IdentityForm'
import { PageTitle } from '@/components/PageTitle'
import { SessionState } from '@/components/SessionState'
import { sessionQuery } from '@/lib/session-api'

/** The first step of the welcome, for who wants to change it later. */
export function IdentityPage() {
  const query = useQuery(sessionQuery)
  // With a login, these come from Pocket ID.
  if (query.data?.mode === 'oidc') return <Navigate to="/" replace />

  return (
    <div className="flex max-w-200 flex-col gap-7">
      <PageTitle>Identificação</PageTitle>
      {query.data ? (
        <IdentityForm session={query.data} submitLabel="Salvar" savedText="Salvo." />
      ) : (
        <SessionState query={query} />
      )}
    </div>
  )
}
