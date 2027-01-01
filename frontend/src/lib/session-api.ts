import { queryOptions, useMutation, useQueryClient } from '@tanstack/react-query'
import { request } from '@/lib/api'

export type Session = {
  mode: 'local'
  name: string | null
  /** In Pocket ID. Only to recognize the person, if there is ever a login. */
  username: string | null
  /** Went through the welcome, or skipped it. */
  is_onboarded: boolean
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
