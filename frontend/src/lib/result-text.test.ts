import { expect, test } from 'vitest'
import { resultText } from './result-text'
import type { Group, Line } from './transactions-api'

const line = (type: Line['type'], matched = true): Line => ({
  ref: '', month: '2027-03', posted_on: '2027-03-02', type, description: '', merchant: null,
  installment: null, category: null, tags: [], amount_cents: 100, matched,
})
const group = (type: Line['type'], iofs: Line[] = [], matched = true): Group => ({
  ...line(type, matched),
  iofs,
})
const text = (transactions: Group[], matched_count: number, total_cents: number, all = 64) =>
  resultText({ transactions, matched_count, total_cents }, all)

test.each([
  [text([group('purchase')], 1, 4210), '1 de 64 lançamentos, somando R$ 42,10'],
  [text([group('purchase')], 1, 4210, 1), '1 de 1 lançamento, somando R$ 42,10'],
  [text([group('purchase'), group('purchase')], 2, 123456), '2 de 64 lançamentos, somando R$ 1.234,56'],
  [text([group('credit_adjustment')], 1, -975), '1 de 64 lançamentos, somando R$ −9,75'],
  [text([group('purchase', [line('iof'), line('iof_refund')])], 3, 0), '3 de 64 lançamentos, 2 deles IOF, somando R$ 0,00'],
  [text([group('purchase', [line('iof')], false)], 1, 21), '1 de 64 lançamentos, 1 deles IOF, somando R$ 0,21'],
  [text([group('purchase', [line('iof', false)])], 1, 21), '1 de 64 lançamentos, somando R$ 0,21'],
  [text([group('purchase'), group('payment')], 2, 500), '2 de 64 lançamentos, somando R$ 5,00, 1 pagamento fora da soma'],
  [text([group('purchase'), group('payment'), group('payment')], 3, 500), '3 de 64 lançamentos, somando R$ 5,00, 2 pagamentos fora da soma'],
  [text([group('payment')], 1, 0), '1 de 64 lançamentos: 1 pagamento, que não entra na soma'],
  [text([group('payment'), group('payment')], 2, 0), '2 de 64 lançamentos: 2 pagamentos, que não entram na soma'],
  [text([], 0, 0), 'Nenhum lançamento com estes filtros.'],
])('%s', (actual, expected) => {
  expect(actual).toBe(expected)
})
