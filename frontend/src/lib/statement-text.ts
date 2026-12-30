const monthNames = [
  'janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho',
  'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro',
]

// Months are YYYY-MM and days YYYY-MM-DD, as the API writes them. They are read
// as text because `new Date` would move them to another time zone.

/** 1 to 12. */
export function monthNumber(month: string): number {
  return Number(month.slice(5, 7))
}

/** "dezembro de 2026" */
export function monthName(month: string): string {
  return `${monthNames[monthNumber(month) - 1]} de ${month.slice(0, 4)}`
}

/** "Dezembro de 2026" */
export function monthTitle(month: string): string {
  const name = monthName(month)
  return name[0].toUpperCase() + name.slice(1)
}

/** "18/12" */
export function dayText(day: string): string {
  return `${day.slice(8, 10)}/${day.slice(5, 7)}`
}

/** "18/11 a 18/12 de 2026", or with both years when they differ. */
export function periodText(start: string, end: string): string {
  const [startYear, endYear] = [start.slice(0, 4), end.slice(0, 4)]
  const first = startYear === endYear ? dayText(start) : `${dayText(start)} de ${startYear}`
  return `${first} a ${dayText(end)} de ${endYear}`
}

/** "1 lançamento", "64 lançamentos" */
export function transactionsText(count: number): string {
  return `${count} ${count === 1 ? 'lançamento' : 'lançamentos'}`
}

/** Why the counts by category do not add up to all the transactions. */
export function paymentsText(paymentCount: number, transactionCount: number): string | null {
  if (paymentCount === 0) return null
  if (transactionCount === 1) return 'O único lançamento é um pagamento e não entra no total.'
  const payments =
    paymentCount === 1 ? '1 é pagamento e não entra' : `${paymentCount} são pagamentos e não entram`
  return `Dos ${transactionCount} lançamentos, ${payments} no total.`
}

/**
 * The months the API accepts for a period: from its first one to the one after
 * its last. The rule is mirrored from `_check` in backend/app/importing.py,
 * which still has the final word: change both together.
 */
export function monthOptions(periodStart: string, periodEnd: string): string[] {
  const last = monthIndex(periodEnd) + 1
  const months = []
  for (let index = monthIndex(periodStart); index <= last; index++) {
    const year = String(Math.floor(index / 12)).padStart(4, '0')
    months.push(`${year}-${String((index % 12) + 1).padStart(2, '0')}`)
  }
  return months
}

function monthIndex(day: string): number {
  return Number(day.slice(0, 4)) * 12 + monthNumber(day) - 1
}
