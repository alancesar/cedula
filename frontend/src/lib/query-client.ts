import { QueryClient } from '@tanstack/react-query'

export function createQueryClient(): QueryClient {
  // The API is on this computer: being offline is no reason to wait.
  return new QueryClient({
    defaultOptions: { queries: { networkMode: 'always' }, mutations: { networkMode: 'always' } },
  })
}
