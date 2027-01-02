import { expect, test } from 'vitest'
import {
  averageMonthlyText,
  concentrationText,
  missingMonthsText,
  periodSlots,
  recurrenceText,
  shortMonthYear,
} from './analytics-text'

test('gera todos os meses do intervalo marcando lacunas com total nulo', () => {
  const slots = periodSlots('2027-01', '2027-04', [
    { month: '2027-01', total_cents: 10000, transaction_count: 2 },
    { month: '2027-02', total_cents: 20000, transaction_count: 4 },
    { month: '2027-04', total_cents: 0, transaction_count: 0 },
  ])
  expect(slots).toEqual([
    { month: '2027-01', total_cents: 10000, transaction_count: 2 },
    { month: '2027-02', total_cents: 20000, transaction_count: 4 },
    { month: '2027-03', total_cents: null, transaction_count: 0 },
    { month: '2027-04', total_cents: 0, transaction_count: 0 },
  ])
})

test('formata rótulos e textos do período', () => {
  expect(shortMonthYear('2027-01')).toBe('jan/27')
  expect(shortMonthYear('2027-12')).toBe('dez/27')
  expect(missingMonthsText(1)).toBe('1 mês sem fatura')
  expect(missingMonthsText(3)).toBe('3 meses sem fatura')
  expect(averageMonthlyText(581000, 6)).toBe('Média de R$ 5.810 em 6 faturas')
  expect(averageMonthlyText(581000, 1)).toBe('1 fatura no período')
  expect(concentrationText(54, 48)).toBe('Top 10 representam 54% do período')
  expect(concentrationText(100, 6)).toBe('6 estabelecimentos no período')
  expect(recurrenceText(4, 6)).toBe('4 de 6 meses')
})
