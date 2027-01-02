import { queryOptions } from '@tanstack/react-query'
import type { AnalysisOptions, MonthTotal } from '@/lib/analysis-api'
import { resolveRange, type AnalyticsFilters, type MonthRange } from '@/lib/analytics-link'
import { ApiError, request } from '@/lib/api'
import {
  unknownFilters,
  type ListedStatement,
  type UnknownFilter,
} from '@/lib/transactions-api'

export type AnalyzedPeriod = {
  from_month: string
  to_month: string
  imported_months: string[]
  missing_months: string[]
}

export type MonthSeriesPoint = {
  month: string
  total_cents: number
  transaction_count: number
}

export type PeriodCategoryShare = {
  name: string
  total_cents: number
  average_cents: number | null
  percent: number | null
  transaction_count: number
}

export type PeriodUncategorizedShare = {
  total_cents: number
  average_cents: number | null
  percent: number | null
  transaction_count: number
  pending_count: number
}

export type CategorySeries = {
  key: string
  name: string
  kind: 'category' | 'other' | 'uncategorized'
  total_cents: number
  points: number[]
  category_count: number
}

export type CategoryEvolution = {
  months: string[]
  series: CategorySeries[]
  negative_total_cents: number
}

export type TagShare = {
  name: string
  total_cents: number
  percent: number | null
  transaction_count: number
  month_count: number
}

export type UntaggedShare = {
  total_cents: number
  percent: number | null
  transaction_count: number
}

export type PeriodMerchantTotal = {
  name: string
  total_cents: number
  purchase_count: number
  average_ticket_cents: number | null
  month_count: number
  percent: number | null
}

export type PeriodAnalytics = {
  period: AnalyzedPeriod | null
  total_cents: number
  average_cents: number | null
  matched_count: number
  payment_count: number
  highest_month: MonthTotal | null
  lowest_month: MonthTotal | null
  months: MonthSeriesPoint[]
  categories: PeriodCategoryShare[]
  uncategorized: PeriodUncategorizedShare
  adjustments: PeriodCategoryShare | null
  category_evolution: CategoryEvolution
  tags: TagShare[]
  untagged: UntaggedShare
  merchants: PeriodMerchantTotal[]
  top10_percent: number | null
}

export type AnalyticsView = {
  filters: AnalyticsFilters
  range: MonthRange | null
  statements: ListedStatement[]
  analytics: PeriodAnalytics | null
  unknownFilter: UnknownFilter | null
  invalidPeriod: string | null
  options: AnalysisOptions | null
}

const maxAttempts = 3

async function fetchAnalyticsView(
  filters: AnalyticsFilters,
  signal: AbortSignal,
): Promise<AnalyticsView> {
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const statements = await request<ListedStatement[]>('/api/statements', {}, signal)
    const range = resolveRange(filters, statements)
    const base: AnalyticsView = {
      filters,
      range,
      statements,
      analytics: null,
      unknownFilter: null,
      invalidPeriod: null,
      options: null,
    }
    if (range === null) return base

    const query = new URLSearchParams({ from_month: range.from, to_month: range.to })
    for (const merchant of filters.merchants) query.append('merchant', merchant)
    for (const category of filters.categories) query.append('category', category)
    for (const tag of filters.tags) query.append('tag', tag)
    if (filters.uncategorized) query.set('uncategorized', 'true')

    const optionsQuery = new URLSearchParams({ from_month: range.from, to_month: range.to })
    const readingOptions = request<AnalysisOptions>(
      `/api/analytics/filters?${optionsQuery}`,
      {},
      signal,
    ).catch(() => null)

    let data: PeriodAnalytics
    try {
      data = await request<PeriodAnalytics>(`/api/analytics?${query}`, {}, signal)
    } catch (error) {
      if (!(error instanceof ApiError)) throw error
      if (error.code === 'invalid_period' || error.code === 'invalid_month') {
        return { ...base, invalidPeriod: error.message, options: await readingOptions }
      }
      const unknownFilter = unknownFilters[error.code]
      if (unknownFilter === undefined) throw error
      return { ...base, unknownFilter, options: await readingOptions }
    }

    if (agrees(data, range, statements)) {
      return { ...base, analytics: data, options: await readingOptions }
    }
  }
  throw new ApiError('statement_changing', 'As faturas mudaram durante a leitura. Tente de novo.')
}

function agrees(
  data: PeriodAnalytics,
  range: MonthRange,
  statements: ListedStatement[],
): boolean {
  if (data.period === null) return statements.length === 0
  const expected = statements
    .map((each) => each.month)
    .filter((month) => month >= range.from && month <= range.to)
    .reverse()
  return (
    data.period.from_month === range.from &&
    data.period.to_month === range.to &&
    data.period.imported_months.join() === expected.join()
  )
}

export function analyticsViewQuery(filters: AnalyticsFilters) {
  return queryOptions({
    queryKey: ['analytics-view', filters] as const,
    queryFn: ({ signal }) => fetchAnalyticsView(filters, signal),
  })
}
