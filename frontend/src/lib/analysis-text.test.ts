import { describe, expect, test } from 'vitest'
import type { Analysis } from './analysis-api'
import {
  chartSlots,
  columnText,
  comparisonText,
  countText,
  evolutionText,
  pendingText,
  percentText,
  purchasesText,
  serialNumber,
} from './analysis-text'

function analysis(values: Partial<Analysis> = {}): Analysis {
  return {
    statement: {
      month: '2027-03',
      period_start: '2027-02-15',
      period_end: '2027-03-14',
      transaction_count: 9,
    },
    total_cents: 5000,
    matched_count: 9,
    payment_count: 0,
    is_first_statement: false,
    comparison: null,
    categories: [],
    uncategorized: { total_cents: 0, percent: 0, transaction_count: 0, pending_count: 0 },
    adjustments: null,
    months: [],
    average_cents: null,
    merchants: [],
    ...values,
  }
}

describe('meses do gráfico', () => {
  const none = null
  test.each<[string, string[], string, [string, boolean][]]>([
    [
      'um único mês fica na primeira coluna',
      ['2027-03'],
      '2027-03',
      [['2027-03', true], ['2027-04', false], ['2027-05', false], ['2027-06', false], ['2027-07', false], ['2027-08', false]],
    ],
    [
      'um mês que falta no meio aparece sem fatura',
      ['2027-01', '2027-04'],
      '2027-04',
      [['2027-01', true], ['2027-02', false], ['2027-03', false], ['2027-04', true], ['2027-05', false], ['2027-06', false]],
    ],
    [
      'seis meses, com a virada do ano',
      ['2026-10', '2026-11', '2026-12', '2027-01', '2027-02', '2027-03'],
      '2027-03',
      [['2026-10', true], ['2026-11', true], ['2026-12', true], ['2027-01', true], ['2027-02', true], ['2027-03', true]],
    ],
    [
      // Starting in January, March would show without a statement, and it has one.
      'com janeiro, março e dezembro importados e janeiro escolhido, termina em janeiro',
      ['2027-01'],
      '2027-12',
      [['2026-08', false], ['2026-09', false], ['2026-10', false], ['2026-11', false], ['2026-12', false], ['2027-01', true]],
    ],
  ])('%s', (_name, listed, newest, expected) => {
    const slots = chartSlots(listed.map((month) => ({ month, total_cents: 100 })), newest)
    expect(slots).toEqual(
      expected.map(([month, has]) => ({ month, total_cents: has ? 100 : none })),
    )
  })
})

test.each([
  [27, 2700, '27%', '27%'],
  [0, 0, '0%', '0%'],
  [0, 12, '<1%', 'menos de 1%'],
  [0, -12, '<1%', 'menos de 1%'],
  [-4, -400, '−4%', '−4%'],
  [1250, 9, '1.250%', '1.250%'],
  [null, 500, '—', 'sem percentual'],
  [null, 0, '—', 'sem percentual'],
])('o percentual %s de %d centavos aparece como %s', (percent, cents, shown, spoken) => {
  expect(percentText(percent, cents)).toEqual({ shown, spoken })
})

test.each([
  [0, '0'],
  [1, '0,01'],
  [-99, '−0,99'],
  [100, '1'],
  [149, '1'],
  [150, '2'],
  [-149, '−1'],
  [-150, '−2'],
  [123449, '1.234'],
  [123450, '1.235'],
  [123456789, '1.234.568'],
])('%d centavos em cima da coluna: %s', (cents, text) => {
  expect(columnText(cents)).toBe(text)
})

describe('comparação', () => {
  const compared = (difference_cents: number, percent: number | null) =>
    analysis({
      comparison: { month: '2027-02', total_cents: 1, difference_cents, percent },
    })
  test.each<[string, Analysis, number, [string, string]]>([
    ['a mais', compared(123456, 13), 2, ['R$ 1.234,56 a mais', ' que em fevereiro (+13%)']],
    ['a menos', compared(-5000, -8), 2, ['R$ 50,00 a menos', ' que em fevereiro (−8%)']],
    ['menos de 1% a mais', compared(5, 0), 2, ['R$ 0,05 a mais', ' que em fevereiro (menos de 1%)']],
    ['menos de 1% a menos', compared(-5, 0), 2, ['R$ 0,05 a menos', ' que em fevereiro (menos de 1%)']],
    ['sem percentual', compared(5000, null), 2, ['R$ 50,00 a mais', ' que em fevereiro']],
    ['igual', compared(0, 0), 2, ['', 'Mesmo valor de fevereiro']],
    ['uma só fatura', analysis({ is_first_statement: true }), 1, ['', 'Primeira fatura importada']],
    // The order of the imports is not stored: the oldest may have come last.
    ['a mais antiga', analysis({ is_first_statement: true }), 2, ['', 'Fatura mais antiga importada']],
    ['falta a anterior', analysis(), 2, ['', 'Falta a fatura de fevereiro de 2027 para comparar']],
  ])('%s', (_name, value, statementCount, [strong, rest]) => {
    expect(comparisonText(value, statementCount)).toEqual({ strong, rest })
  })

  test('em janeiro, a fatura que falta é a de dezembro do ano anterior', () => {
    const january = analysis()
    january.statement!.month = '2027-01'
    expect(comparisonText(january, 2).rest).toBe('Falta a fatura de dezembro de 2026 para comparar')
  })
})

test.each([
  [1, 1, 'Compare a partir da segunda fatura'],
  // Another statement exists, too far away for the chart.
  [1, 2, null],
  [2, 2, 'Média de R$ 12,34'],
])('ao lado de "Mês a mês", com %d meses no gráfico e %d faturas: %s', (listed, all, text) => {
  const months = Array.from({ length: listed }, (_, i) => ({ month: `2027-0${i + 1}`, total_cents: 1 }))
  expect(evolutionText(analysis({ months, average_cents: 1234 }), all)).toBe(text)
})

test('conta os lançamentos da fatura ou os dos filtros', () => {
  expect(countText(analysis(), false)).toBe('9 lançamentos, de 15/02 a 14/03')
  expect(countText(analysis({ matched_count: 2 }), true)).toBe('2 de 9 lançamentos, de 15/02 a 14/03')
})

test('os outros textos, no singular e no plural', () => {
  const pending = (pending_count: number, total_cents: number) =>
    pendingText({ pending_count, total_cents, percent: 1, transaction_count: 5 })
  expect(pending(1, 820)).toBe('1 lançamento sem categoria, somando R$ 8,20')
  expect(pending(3, -820)).toBe('3 lançamentos sem categoria, somando R$ −8,20')
  const merchant = { name: 'Quitanda', total_cents: 1, installment: null }
  expect(purchasesText({ ...merchant, purchase_count: 1 })).toBe('1 compra')
  expect(purchasesText({ ...merchant, purchase_count: 4 })).toBe('4 compras')
  expect(purchasesText({ ...merchant, purchase_count: 1, installment: { number: 2, count: 3 } })).toBe(
    'Parcela 2 de 3',
  )
})

test('o número de série é o da fatura inteira', () => {
  const value = analysis({ matched_count: 2 }).statement!
  expect(serialNumber(value)).toBe('Nº 2027 03 009')
  expect(serialNumber({ ...value, transaction_count: 1234 })).toBe('Nº 2027 03 1234')
})
