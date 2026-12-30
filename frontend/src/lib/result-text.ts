import { formatAmount } from '@/lib/money'
import { transactionsText } from '@/lib/statement-text'
import type { Line, TransactionList } from '@/lib/transactions-api'

/** The lines that match, among the ones of these groups. */
export function matchedLines(groups: TransactionList['transactions']): Line[] {
  return groups.flatMap((group) => [group, ...group.iofs]).filter((line) => line.matched)
}

/**
 * What the filters found, with its own total, never the statement's:
 * "12 de 64 lançamentos, 2 deles IOF, somando R$ 1.234,56".
 */
export function resultText(list: TransactionList, transactionCount: number): string {
  if (list.matched_count === 0) return 'Nenhum lançamento com estes filtros.'
  const found = `${list.matched_count} de ${transactionsText(transactionCount)}`
  const payments = matchedLines(list.transactions).filter(({ type }) => type === 'payment').length
  if (payments === list.matched_count) {
    // Nothing was summed, so there is no total to show, not even zero.
    return payments === 1
      ? `${found}: 1 pagamento, que não entra na soma`
      : `${found}: ${payments} pagamentos, que não entram na soma`
  }
  // The "Só os N sem categoria" button counts a purchase and its IOF as one.
  const iofs = list.transactions.flatMap((group) => group.iofs).filter((line) => line.matched).length
  return [
    found,
    iofs > 0 && `${iofs} deles IOF`,
    `somando R$ ${formatAmount(list.total_cents)}`,
    payments > 0 && (payments === 1 ? '1 pagamento fora da soma' : `${payments} pagamentos fora da soma`),
  ]
    .filter(Boolean)
    .join(', ')
}
