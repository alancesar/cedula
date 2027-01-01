import { queryOptions } from '@tanstack/react-query'
import type { AnalysisFilters } from '@/lib/analysis-link'
import { ApiError, request } from '@/lib/api'
import { addMonths } from '@/lib/statement-text'
import {
  findStatement,
  unknownFilters,
  type ListedStatement,
  type UnknownFilter,
} from '@/lib/transactions-api'

export type AnalyzedStatement = {
  month: string
  period_start: string
  period_end: string
  /** Of the whole statement, whatever the filters. */
  transaction_count: number
}

type Share = {
  total_cents: number
  /** Null when the month's total is not above zero: never show it as 0%. */
  percent: number | null
}

export type NamedShare = Share & { name: string }

export type UncategorizedShare = Share & {
  transaction_count: number
  /** Rows of the Extrato: a purchase and its IOF are one. */
  pending_count: number
}

export type MonthTotal = { month: string; total_cents: number }

export type MerchantTotal = {
  name: string
  total_cents: number
  purchase_count: number
  installment: { number: number; count: number } | null
}

export type Analysis = {
  statement: AnalyzedStatement | null
  total_cents: number
  /** Like the Extrato's, it includes the payments, which are not in any total. */
  matched_count: number
  payment_count: number
  is_first_statement: boolean
  /** With the calendar month before. */
  comparison: {
    month: string
    total_cents: number
    difference_cents: number
    percent: number | null
  } | null
  /** The largest first. */
  categories: NamedShare[]
  uncategorized: UncategorizedShare
  adjustments: NamedShare | null
  /** Only the imported ones, the oldest first. */
  months: MonthTotal[]
  average_cents: number | null
  merchants: MerchantTotal[]
}

/** The names in the chosen month, whatever is filtered. */
export type AnalysisOptions = { merchants: string[]; categories: string[]; tags: string[] }

export type AnalysisView = {
  /** What was asked. The page can already be asking for something else. */
  filters: AnalysisFilters
  /** Newest first. Only its months are used: every number is the analysis's. */
  statements: ListedStatement[]
  /** Null without a statement, or when a filter names what does not exist. */
  analysis: (Analysis & { statement: AnalyzedStatement }) | null
  unknownFilter: UnknownFilter | null
  /** What the filters offer. Null when it could not be read: the numbers do not need it. */
  options: AnalysisOptions | null
}

const maxAttempts = 3

/**
 * The statements, the analysis and what its filters offer, always read together, so
 * that the menus follow the chosen month. As in the Extrato, an import between the first two
 * would leave a menu, or a month "without a statement", that the numbers deny. When
 * those disagree, all are read again.
 */
async function fetchAnalysisView(
  filters: AnalysisFilters,
  signal: AbortSignal,
): Promise<AnalysisView> {
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const statements = await request<ListedStatement[]>('/api/statements', {}, signal)
    const statement = findStatement(statements, filters.month)
    const view = { filters, statements, analysis: null, unknownFilter: null, options: null }
    if (statement === null) return view

    const query = new URLSearchParams({ month: statement.month })
    if (filters.merchant !== null) query.set('merchant', filters.merchant)
    if (filters.category !== null) query.set('category', filters.category)
    if (filters.tag !== null) query.set('tag', filters.tag)
    const reading = request<AnalysisOptions>(
      `/api/analysis/filters?${new URLSearchParams({ month: statement.month })}`,
      {},
      signal,
    ).catch(() => null)
    let analysis: Analysis
    try {
      analysis = await request(`/api/analysis?${query}`, {}, signal)
    } catch (error) {
      if (!(error instanceof ApiError)) throw error
      if (error.code === 'unknown_statement') continue
      const unknownFilter = unknownFilters[error.code]
      if (unknownFilter === undefined) throw error
      return { ...view, unknownFilter, options: await reading }
    }
    if (agrees(analysis, statement, statements)) {
      return { ...view, analysis, options: await reading }
    }
  }
  throw new ApiError('statement_changing', 'As faturas mudaram durante a leitura. Tente de novo.')
}

/** Whether both answers saw the same months. It holds with any filter. */
function agrees(
  analysis: Analysis,
  { month, transaction_count }: ListedStatement,
  statements: ListedStatement[],
): analysis is Analysis & { statement: AnalyzedStatement } {
  const imported = statements.map((each) => each.month).reverse()
  const listed = analysis.months.map((each) => each.month)
  const inWindow = imported.filter((each) => each >= listed[0] && each <= listed[listed.length - 1])
  return (
    analysis.statement?.month === month &&
    analysis.statement.transaction_count === transaction_count &&
    listed.join() === inWindow.join() &&
    analysis.is_first_statement === (month === imported[0]) &&
    (analysis.comparison !== null) === imported.includes(addMonths(month, -1))
  )
}

export function analysisViewQuery(filters: AnalysisFilters) {
  return queryOptions({
    queryKey: ['analysis-view', filters] as const,
    queryFn: ({ signal }) => fetchAnalysisView(filters, signal),
  })
}
