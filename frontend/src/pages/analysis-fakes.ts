import type { Analysis, AnalysisOptions, NamedShare } from '@/lib/analysis-api'
import { addMonths } from '@/lib/statement-text'
import type { Group, Line } from '@/lib/transactions-api'
import { filtered, summary } from './statement-fakes'

// The API's analysis as far as the tests need.

/** Six months, up to the newest one or, when it would not fit, the chosen one. */
function chartMonths(store: Record<string, Group[]>, month: string): string[] {
  const months = Object.keys(store).sort()
  const newest = months[months.length - 1]
  const last = month < addMonths(newest, -5) ? month : newest
  return months.filter((each) => each >= addMonths(last, -5) && each <= last)
}

/** What the filters offer: whatever the chart's months have. */
export function offered(store: Record<string, Group[]>, month: string | null): AnalysisOptions {
  const newest = Object.keys(store).sort().at(-1)
  if (newest === undefined) return { merchants: [], categories: [], tags: [] }
  const groups = chartMonths(store, month ?? newest).flatMap((each) => store[each])
  const lines = groups.flatMap((each) => [each, ...each.iofs])
  const names = (all: (string | null)[]) =>
    [...new Set(all)].filter((name) => name !== null).sort((one, other) => one.localeCompare(other))
  return {
    merchants: names(groups.map(({ merchant }) => merchant)),
    categories: names(lines.map(({ category }) => category)),
    tags: names(lines.flatMap(({ tags }) => tags)),
  }
}

export function analyzed(
  store: Record<string, Group[]>,
  params: URLSearchParams,
  adjustmentsName = 'Ajustes',
): Analysis {
  const month = params.get('month')!
  const totalOf = (each: string) => ({
    month: each,
    total_cents: filtered(store[each], params).total_cents,
  })
  const totals = chartMonths(store, month).map(totalOf)
  const found = filtered(store[month], params)
  const total = found.total_cents
  const percentOf = (cents: number, whole: number) =>
    whole > 0 ? Math.sign(cents) * Math.round((Math.abs(cents) * 100) / whole) : null
  const share = (lines: Line[]) => {
    const total_cents = lines.reduce((sum, each) => sum + each.amount_cents, 0)
    return { total_cents, percent: percentOf(total_cents, total) }
  }

  const matched = found.transactions
    .flatMap((each) => [each, ...each.iofs])
    .filter((each) => each.matched && each.type !== 'payment')
  const shares: NamedShare[] = [...new Set(matched.map(({ category }) => category))]
    .filter((name) => name !== null)
    .map((name) => ({ name, ...share(matched.filter(({ category }) => category === name)) }))
    .sort((one, other) => other.total_cents - one.total_cents)
  const pending = matched.filter(({ category }) => category === null)
  const before = addMonths(month, -1)
  const previous = store[before] && totalOf(before)
  const difference = previous ? total - previous.total_cents : 0
  const merchants = [...new Set(found.transactions.map(({ merchant }) => merchant))]
    .filter((name) => name !== null)
    .map((name) => {
      const theirs = found.transactions.filter(({ merchant }) => merchant === name)
      const lines = theirs.flatMap((each) => [each, ...each.iofs]).filter((each) => each.matched)
      return {
        name,
        total_cents: share(lines).total_cents,
        purchase_count: theirs.length,
        installment: theirs.length === 1 ? theirs[0].installment : null,
      }
    })
    .filter(({ total_cents }) => total_cents > 0)
    .sort((one, other) => other.total_cents - one.total_cents)
  const { period_start, period_end, transaction_count } = summary(month, store[month])

  return {
    statement: { month, period_start, period_end, transaction_count },
    total_cents: total,
    matched_count: found.matched_count,
    payment_count: found.matched_count - matched.length,
    is_first_statement: month === Object.keys(store).sort()[0],
    comparison: previous
      ? {
          ...previous,
          difference_cents: difference,
          percent: percentOf(difference, previous.total_cents),
        }
      : null,
    categories: shares.filter(({ name }) => name !== adjustmentsName),
    uncategorized: {
      ...share(pending),
      transaction_count: pending.length,
      pending_count: found.transactions.filter((each) =>
        [each, ...each.iofs].some((one) => pending.some(({ ref }) => ref === one.ref)),
      ).length,
    },
    adjustments: shares.find(({ name }) => name === adjustmentsName) ?? null,
    months: totals,
    average_cents: Math.round(
      totals.reduce((sum, each) => sum + each.total_cents, 0) / totals.length,
    ),
    merchants: merchants.slice(0, 3),
  }
}
