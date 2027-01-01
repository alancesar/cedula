import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from 'react-router'
import { request } from '@/lib/api'
import { signedOut } from '@/lib/login'

export type Session = {
  /** Without a login there is only one user. */
  mode: 'local' | 'oidc'
  name: string | null
  /** In Pocket ID. Without a login, only to recognize the person later. */
  username: string | null
  /** Went through the welcome, or skipped it. */
  is_onboarded: boolean
  /** What was stored without a login can be theirs, if they say so. */
  offers_local_data: boolean
}

/** Only what comes is changed. An empty text is no answer. */
export type SessionEdit = { name?: string; username?: string; is_onboarded?: true }

const path = '/api/session'

export const sessionQuery = queryOptions({
  queryKey: ['session'],
  queryFn: ({ signal }) => request<Session>(path, {}, signal),
  // The header always has it, and every change waits for what is on screen to be read
  // again: a second try would delay them all.
  retry: false,
})

/** Sending the same answers again is harmless, so a lost answer needs no check. */
export function useSaveSession() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async (edit: SessionEdit) => {
      const session = await request<Session>(path, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(edit),
      })
      // A reading from before the change must not come after it.
      await queryClient.cancelQueries({ queryKey: sessionQuery.queryKey })
      queryClient.setQueryData(sessionQuery.queryKey, session)
      return session
    },
  })
}

/** The person says that what was stored without a login is theirs. */
export function useTakeLocalData() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: async () => {
      const session = await request<Session>('/api/auth/local-data', { method: 'PUT' })
      await queryClient.cancelQueries()
      // Everything that was read is of the empty account, which is gone.
      queryClient.removeQueries({ type: 'inactive' })
      queryClient.setQueryData(sessionQuery.queryKey, session)
    },
    // Also when the answer was lost: the offer is only there while it is true.
    onError: () => queryClient.invalidateQueries({ queryKey: sessionQuery.queryKey }),
  })
}

export function useSignOut() {
  const navigate = useNavigate()
  return useMutation({
    mutationFn: () => request<unknown>('/api/auth/logout', { method: 'POST' }),
    onSuccess: () => {
      // Before the address changes, so that no page opens at the new one.
      signedOut()
      // The old one can have what the person was looking for.
      void navigate('/', { replace: true })
    },
  })
}
