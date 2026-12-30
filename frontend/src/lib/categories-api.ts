import { queryOptions } from '@tanstack/react-query'
import { request } from '@/lib/api'

export type CategorySummary = {
  name: string
  /** Ajustes, whatever its name is now: it cannot be removed. */
  is_system: boolean
  /** Merchants that will get this category in the next imports. */
  merchant_count: number
  /** In every statement, IOF lines included. */
  transaction_count: number
  /** In the newest statement, like the Extrato filtered by this category. */
  month_count: number
  month_total_cents: number
}

export type CategoriesSummary = {
  /** The newest statement's, YYYY-MM. Null when there is none. */
  month: string | null
  /** The largest total of the month first, and Ajustes last. */
  categories: CategorySummary[]
}

/** Names are sent as they are: the API cleans the new ones. */
export type Change =
  | { kind: 'create'; name: string }
  | { kind: 'rename'; name: string; newName: string }
  /** The counts are the ones the user was shown. With others, the API refuses. */
  | { kind: 'remove'; name: string; transactionCount: number; merchantCount: number }

const path = '/api/categories'

export const readSummary = (signal?: AbortSignal) =>
  request<CategoriesSummary>(`${path}/summary`, {}, signal)

export const categoriesSummaryQuery = queryOptions({
  queryKey: ['categories', 'summary'],
  queryFn: ({ signal }) => readSummary(signal),
})

export async function sendChange(change: Change): Promise<void> {
  if (change.kind === 'remove') {
    const query = new URLSearchParams({
      name: change.name,
      transaction_count: String(change.transactionCount),
      merchant_count: String(change.merchantCount),
    })
    await request(`${path}?${query}`, { method: 'DELETE' })
    return
  }
  const [method, body] =
    change.kind === 'create'
      ? ['PUT', { name: change.name }]
      : ['PATCH', { name: change.name, new_name: change.newName }]
  await request(path, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  })
}
