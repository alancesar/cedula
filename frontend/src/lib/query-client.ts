import { QueryClient } from '@tanstack/react-query'
import { ApiError } from '@/lib/api'

export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        // The API is on this computer: being offline is no reason to wait.
        networkMode: 'always',
        // Cached data is shown, but always checked: another tab, or an import whose
        // answer was lost, may have changed it.
        staleTime: 0,
        // A refusal would only be repeated.
        retry: (failures, error) => !(error instanceof ApiError) && failures < 1,
      },
      mutations: { networkMode: 'always' },
    },
  })
}
