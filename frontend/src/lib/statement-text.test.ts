import { expect, test } from 'vitest'
import {
  monthName,
  monthOptions,
  monthTitle,
  paymentsText,
  periodText,
  transactionsText,
} from './statement-text'

// The same limits as test_months_around_the_period_are_accepted, in the backend.
test.each([
  ['dois meses', '2026-11-18', '2026-12-18', ['2026-11', '2026-12', '2027-01']],
  ['um só mês', '2026-06-01', '2026-06-30', ['2026-06', '2026-07']],
  ['um só dia', '2026-06-15', '2026-06-15', ['2026-06', '2026-07']],
  ['virada do ano', '2026-12-18', '2027-01-18', ['2026-12', '2027-01', '2027-02']],
  ['dezembro inteiro', '2026-12-01', '2026-12-31', ['2026-12', '2027-01']],
  ['três meses', '2026-01-31', '2026-03-01', ['2026-01', '2026-02', '2026-03', '2026-04']],
])('meses aceitos para um período de %s', (_name, start, end, months) => {
  expect(monthOptions(start, end)).toEqual(months)
})

test('escreve o mês por extenso', () => {
  expect(monthName('2026-03')).toBe('março de 2026')
  expect(monthTitle('2026-12')).toBe('Dezembro de 2026')
})

test('o período só repete o ano quando ele muda', () => {
  expect(periodText('2026-11-18', '2026-12-18')).toBe('18/11 a 18/12 de 2026')
  expect(periodText('2026-12-18', '2027-01-18')).toBe('18/12 de 2026 a 18/01 de 2027')
})

test('conta os lançamentos no singular e no plural', () => {
  expect([0, 1, 2].map(transactionsText)).toEqual([
    '0 lançamentos',
    '1 lançamento',
    '2 lançamentos',
  ])
})

test.each([
  [0, 64, null],
  [3, 64, 'Dos 64 lançamentos, 3 são pagamentos e não entram no total.'],
  [1, 64, 'Dos 64 lançamentos, 1 é pagamento e não entra no total.'],
  [1, 1, 'O único lançamento é um pagamento e não entra no total.'],
])('explica %d pagamentos entre %d lançamentos', (payments, transactions, text) => {
  expect(paymentsText(payments, transactions)).toBe(text)
})
