import type {
  Analysis,
  AnalyzedStatement,
  MerchantTotal,
  MonthTotal,
  UncategorizedShare,
} from '@/lib/analysis-api'
import { formatAmount } from '@/lib/money'
import {
  addMonths,
  dayText,
  monthName,
  monthNumber,
  monthWord,
  transactionsText,
} from '@/lib/statement-text'

const slotCount = 6

/** A month of the chart. Null when it has no statement. */
export type Slot = { month: string; total_cents: number | null }

/**
 * Six calendar months from the oldest one listed. When the newest statement is not
 * listed, the API's window ends at the chosen month, and later ones may have
 * statements that it does not list: the six then end at the chosen month, so that
 * none of them shows as a month without a statement.
 */
export function chartSlots(months: MonthTotal[], newest: string): Slot[] {
  const last = months[months.length - 1].month
  const start = last === newest ? months[0].month : addMonths(last, 1 - slotCount)
  return Array.from({ length: slotCount }, (_, index) => {
    const month = addMonths(start, index)
    const found = months.find((each) => each.month === month)
    return { month, total_cents: found?.total_cents ?? null }
  })
}

/** Whole units with thousands: "−1.234". */
const formatUnits = (units: number) => formatAmount(units * 100).slice(0, -3)

/** The amount beside it carries the sign of a share too small to round to 1%. */
export function percentText(
  percent: number | null,
  cents: number,
): { shown: string; spoken: string } {
  if (percent === null) return { shown: '—', spoken: 'sem percentual' }
  if (percent === 0 && cents !== 0) return { shown: '<1%', spoken: 'menos de 1%' }
  const text = `${formatUnits(percent)}%`
  return { shown: text, spoken: text }
}

/**
 * Whole reais, halves away from zero, like the API's average of cents. Under one
 * real it keeps the cents: "0" would say that nothing was spent.
 */
export function columnText(cents: number): string {
  const size = Math.abs(cents)
  if (size > 0 && size < 100) return formatAmount(cents)
  const units = (size - (size % 100)) / 100 + (size % 100 >= 50 ? 1 : 0)
  return formatUnits(cents < 0 ? -units : units)
}

/** `strong` is the amount, written in bold. */
export function comparisonText(
  { comparison, is_first_statement, statement }: Analysis,
  statementCount: number,
): { strong: string; rest: string } {
  if (comparison === null) {
    if (statement === null) return { strong: '', rest: '' }
    return {
      strong: '',
      rest: !is_first_statement
        ? `Falta a fatura de ${monthName(addMonths(statement.month, -1))} para comparar`
        : // It is the oldest month. Which was imported first is not stored.
          statementCount === 1
          ? 'Primeira fatura importada'
          : 'Fatura mais antiga importada',
    }
  }
  const { difference_cents: difference, percent } = comparison
  const month = monthWord(comparison.month)
  if (difference === 0) return { strong: '', rest: `Mesmo valor de ${month}` }
  const change =
    percent === null
      ? ''
      : ` (${percent > 0 ? '+' : ''}${percentText(percent, difference)[percent === 0 ? 'spoken' : 'shown']})`
  return {
    strong: `R$ ${formatAmount(Math.abs(difference))} ${difference > 0 ? 'a mais' : 'a menos'}`,
    rest: ` que em ${month}${change}`,
  }
}

/** Beside "Mês a mês". */
export function evolutionText(
  { months, average_cents }: Analysis,
  statementCount: number,
): string | null {
  if (statementCount === 1) return 'Compare a partir da segunda fatura'
  if (months.length < 2 || average_cents === null) return null
  return `Média de R$ ${formatAmount(average_cents)}`
}

/** "64 lançamentos, de 18/11 a 18/12", or how many of them the filters found. */
export function countText({ statement, matched_count }: Analysis, isFiltered: boolean): string {
  if (statement === null) return ''
  const all = transactionsText(statement.transaction_count)
  const period = `de ${dayText(statement.period_start)} a ${dayText(statement.period_end)}`
  return `${isFiltered ? `${matched_count} de ${all}` : all}, ${period}`
}

export function pendingText({ pending_count, total_cents }: UncategorizedShare): string {
  return `${transactionsText(pending_count)} sem categoria, somando R$ ${formatAmount(total_cents)}`
}

export function purchasesText({ purchase_count, installment }: MerchantTotal): string {
  if (installment) return `Parcela ${installment.number} de ${installment.count}`
  return `${purchase_count} ${purchase_count === 1 ? 'compra' : 'compras'}`
}

/** The month and how many transactions the whole statement has. */
export function serialNumber({ month, transaction_count }: AnalyzedStatement): string {
  const [year, number] = [month.slice(0, 4), String(monthNumber(month)).padStart(2, '0')]
  return `Nº ${year} ${number} ${String(transaction_count).padStart(3, '0')}`
}
