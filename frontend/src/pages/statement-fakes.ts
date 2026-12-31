import type { Group, Line, ListedStatement, TransactionList } from '@/lib/transactions-api'

// Invented statements, and the API's counts and filters as far as the tests need.

let count = 0
export function line(description: string, amount_cents: number, values: Partial<Line> = {}): Line {
  return {
    ref: `ref-${count++}`,
    month: '2027-03',
    posted_on: '2027-03-09',
    type: 'purchase',
    description,
    merchant: description,
    installment: null,
    category: 'Outros',
    tags: [],
    amount_cents,
    matched: true,
    ...values,
  }
}
export const group = (main: Line, ...iofs: Line[]): Group => ({ ...main, iofs })

export function summary(month: string, groups: Group[]): ListedStatement {
  const lines = groups.flatMap((each) => [each, ...each.iofs])
  const spending = lines.filter(({ type }) => type !== 'payment')
  const isPending = (each: Line) => each.type !== 'payment' && each.category === null
  return {
    month,
    period_start: `${month}-01`,
    period_end: `${month}-28`,
    total_cents: spending.reduce((sum, each) => sum + each.amount_cents, 0),
    transaction_count: lines.length,
    payment_count: lines.length - spending.length,
    categorized_count: spending.filter(({ category }) => category !== null).length,
    uncategorized_count: spending.filter(isPending).length,
    pending_count: groups.filter((each) => [each, ...each.iofs].some(isPending)).length,
  }
}

export function filtered(groups: Group[], params: URLSearchParams): TransactionList {
  const [search, merchant, category, tag] = ['search', 'merchant', 'category', 'tag'].map((name) =>
    params.get(name),
  )
  const found = groups
    .map((each) => {
      const match = <T extends Line>(one: T): T => ({
        ...one,
        matched:
          (!search || each.description.toLowerCase().includes(search.toLowerCase())) &&
          // As in the API, an IOF is found through its purchase.
          (!merchant || each.merchant === merchant) &&
          (!category || one.category === category) &&
          (!tag || each.tags.includes(tag)) &&
          (!params.has('uncategorized') || (one.category === null && one.type !== 'payment')),
      })
      return { ...match(each), iofs: each.iofs.map(match) }
    })
    .filter((each) => [each, ...each.iofs].some(({ matched }) => matched))
  const matched = found.flatMap((each) => [each, ...each.iofs]).filter((one) => one.matched)
  return {
    total_cents: matched.reduce((sum, one) => sum + (one.type === 'payment' ? 0 : one.amount_cents), 0),
    matched_count: matched.length,
    transactions: found,
  }
}
