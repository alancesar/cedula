import type { AnalyzedPeriod, MonthSeriesPoint } from '@/lib/analytics-api'
import { columnText } from '@/lib/analysis-text'
import { addMonths, shortMonth, transactionsText } from '@/lib/statement-text'

export type PeriodSlot = {
  month: string
  /** Null when there is no imported statement for that calendar month. */
  total_cents: number | null
  transaction_count: number
}

/** Every calendar month in `[from, to]`, with null for months without a statement. */
export function periodSlots(
  from: string,
  to: string,
  months: MonthSeriesPoint[],
): PeriodSlot[] {
  if (from > to) return []
  const byMonth = new Map(months.map((each) => [each.month, each]))
  const slots: PeriodSlot[] = []
  let current = from
  // Guard against malformed loops beyond the API's 120-month cap.
  for (let i = 0; i < 120 && current <= to; i++) {
    const found = byMonth.get(current)
    slots.push({
      month: current,
      total_cents: found ? found.total_cents : null,
      transaction_count: found ? found.transaction_count : 0,
    })
    current = addMonths(current, 1)
  }
  return slots
}

/** "jan/27" */
export function shortMonthYear(month: string): string {
  return `${shortMonth(month)}/${month.slice(2, 4)}`
}

export function missingMonthsText(count: number): string {
  return count === 1 ? '1 mês sem fatura' : `${count} meses sem fatura`
}

export function statementsCountText(period: AnalyzedPeriod): string {
  const imported = period.imported_months.length
  const total = imported + period.missing_months.length
  if (period.missing_months.length > 0) {
    return `${imported} de ${total} ${total === 1 ? 'fatura' : 'faturas'}`
  }
  return `${imported} ${imported === 1 ? 'fatura' : 'faturas'}`
}

export function periodHeaderCount(
  period: AnalyzedPeriod,
  matchedCount: number,
  paymentCount: number,
): string {
  const spendingCount = Math.max(0, matchedCount - paymentCount)
  return `${statementsCountText(period)} · ${transactionsText(spendingCount)}`
}

export function averageMonthlyText(averageCents: number | null, importedCount: number): string {
  if (importedCount === 0) return 'Nenhuma fatura importada neste período'
  if (importedCount === 1 || averageCents === null) return '1 fatura no período'
  return `Média de R$ ${columnText(averageCents)} em ${importedCount} faturas`
}

export function concentrationText(top10Percent: number | null, merchantCount: number): string {
  if (merchantCount === 0) return ''
  if (merchantCount <= 10 || top10Percent === null) {
    return `${merchantCount} ${merchantCount === 1 ? 'estabelecimento' : 'estabelecimentos'} no período`
  }
  return `Top 10 representam ${top10Percent}% do período`
}

export function recurrenceText(monthCount: number, importedCount: number): string {
  return `${monthCount} de ${importedCount} ${importedCount === 1 ? 'mês' : 'meses'}`
}

export function purchasesCountText(count: number): string {
  return `${count} ${count === 1 ? 'compra' : 'compras'}`
}
