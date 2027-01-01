import { useState } from 'react'
import { useQuery } from '@tanstack/react-query'
import { IdentityForm } from '@/components/IdentityForm'
import { PageTitle } from '@/components/PageTitle'
import { SessionState } from '@/components/SessionState'
import { sessionQuery } from '@/lib/session-api'

/** The first step of the welcome, for who wants to change it later. */
export function IdentityPage() {
  const query = useQuery(sessionQuery)
  const [saves, setSaves] = useState(0)

  return (
    <div className="flex max-w-200 flex-col gap-7">
      <PageTitle>Identificação</PageTitle>
      {query.data ? (
        <IdentityForm
          // After saving, the fields show what was stored, without the extra spaces.
          key={saves}
          session={query.data}
          submitLabel="Salvar"
          onSaved={() => setSaves((count) => count + 1)}
        >
          <p role="status" className="font-medium">
            {saves > 0 && 'Salvo.'}
          </p>
        </IdentityForm>
      ) : (
        <SessionState query={query} />
      )}
    </div>
  )
}
