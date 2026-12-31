import { queryOptions } from '@tanstack/react-query'
import { ApiError, request } from '@/lib/api'
import { isFiltered, type StatementFilters } from '@/lib/statement-link'
import type { StatementCounts } from '@/lib/statements-api'

export type ListedStatement = StatementCounts & {
  month: string
  period_start: string
  period_end: string
  /** Rows still to categorize: a purchase and its IOF are one. */
  pending_count: number
}

export type Line = {
  ref: string
  month: string
  posted_on: string
  type: 'purchase' | 'iof' | 'iof_refund' | 'credit_adjustment' | 'payment'
  description: string
  merchant: string | null
  installment: { number: number; count: number } | null
  category: string | null
  tags: string[]
  amount_cents: number
  /** A group is listed whole when only one of its lines matches the filters. */
  matched: boolean
}

export type Group = Line & { iofs: Line[] }

export type TransactionList = {
  /** Both count only the lines that match. The total leaves payments out. */
  total_cents: number
  matched_count: number
  transactions: Group[]
}

export type UnknownFilter = 'merchant' | 'category' | 'tag'

export type StatementView = {
  /** Newest first. */
  statements: ListedStatement[]
  /** Null when there is none for the month asked. */
  statement: ListedStatement | null
  /** Null without a statement, or when a filter names what does not exist. */
  list: TransactionList | null
  unknownFilter: UnknownFilter | null
  /** Whether filters were asked for, so that `list` is not the whole statement. */
  isFiltered: boolean
}

/** By the API's code. */
export const unknownFilters: Record<string, UnknownFilter> = {
  unknown_merchant: 'merchant',
  unknown_category: 'category',
  unknown_tag: 'tag',
  invalid_tag: 'tag',
}

const maxAttempts = 3

export function findStatement(
  statements: ListedStatement[],
  month: string | null,
): ListedStatement | null {
  if (month === null) return statements[0] ?? null
  return statements.find((statement) => statement.month === month) ?? null
}

/**
 * The statement and its transactions, always read together: apart, an import
 * between the two answers would leave a total above the transactions of another
 * file. When they disagree, both are read again.
 */
async function fetchStatementView(
  filters: StatementFilters,
  signal: AbortSignal,
): Promise<StatementView> {
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const statements = await request<ListedStatement[]>('/api/statements', {}, signal)
    const statement = findStatement(statements, filters.month)
    const view = {
      statements,
      statement,
      list: null,
      unknownFilter: null,
      isFiltered: isFiltered(filters),
    }
    if (statement === null) return view

    const query = new URLSearchParams({ month: statement.month })
    if (filters.search !== null) query.set('search', filters.search)
    if (filters.merchant !== null) query.set('merchant', filters.merchant)
    if (filters.category !== null) query.set('category', filters.category)
    if (filters.tag !== null) query.set('tag', filters.tag)
    if (filters.uncategorized) query.set('uncategorized', 'true')
    let list: TransactionList
    try {
      list = await request(`/api/transactions?${query}`, {}, signal)
    } catch (error) {
      if (!(error instanceof ApiError)) throw error
      if (error.code === 'unknown_statement') continue
      const unknownFilter = unknownFilters[error.code]
      if (unknownFilter === undefined) throw error
      return { ...view, unknownFilter }
    }
    const agrees =
      list.total_cents === statement.total_cents &&
      list.matched_count === statement.transaction_count
    if (view.isFiltered || agrees) return { ...view, list }
  }
  throw new ApiError('statement_changing', 'A fatura mudou durante a leitura. Tente de novo.')
}

export function statementViewQuery(filters: StatementFilters) {
  return queryOptions({
    queryKey: ['statement-view', filters] as const,
    queryFn: ({ signal }) => fetchStatementView(filters, signal),
  })
}

const fetchNames = async (url: string, signal: AbortSignal) =>
  (await request<{ name: string }[]>(url, {}, signal)).map(({ name }) => name)

export const categoriesQuery = queryOptions({
  queryKey: ['categories'],
  queryFn: ({ signal }) => fetchNames('/api/categories', signal),
})

export const tagsQuery = queryOptions({
  queryKey: ['tags'],
  queryFn: ({ signal }) => fetchNames('/api/tags', signal),
})
