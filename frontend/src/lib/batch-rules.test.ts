import { describe, expect, test } from 'vitest'
import {
  contentIdOf,
  importLabel,
  importQueue,
  inMonthOrder,
  rowStatus,
  type BatchRow,
} from './batch-rules'
import type { Situation } from './statements-api'

const bytes = (text: string) => new TextEncoder().encode(text).buffer as ArrayBuffer

function row(id: number, month: string, patch: Partial<BatchRow> = {}, situation: Situation = 'new'): BatchRow {
  return {
    id,
    name: `${id}.ofx`,
    content: bytes(String(id)),
    contentId: id,
    phase: 'ready',
    month: null,
    preview: {
      situation,
      suggested_month: month,
      month,
      period_start: `${month}-02`,
      period_end: `${month}-28`,
      total_cents: 1000,
      transaction_count: 1,
      payment_count: 0,
      categorized_count: 0,
      uncategorized_count: 1,
      current_statement: null,
    },
    failure: null,
    recheck: null,
    replace: false,
    lostImport: null,
    ...patch,
  }
}

const kinds = (rows: BatchRow[]) => rows.map((each) => rowStatus(each, rows).kind)
const queue = (rows: BatchRow[]) => importQueue(rows).map(({ id }) => id)

describe('o que entra no lote', () => {
  test('as novas, da mais antiga para a mais nova', () => {
    expect(queue([row(1, '2027-02'), row(2, '2026-12'), row(3, '2027-01')])).toEqual([2, 3, 1])
  })

  test('mês já importado só entra marcado', () => {
    const rows = [row(1, '2027-01', {}, 'month_imported'), row(2, '2027-02', { replace: true }, 'month_imported')]
    expect(kinds(rows)).toEqual(['month-imported', 'month-imported'])
    expect(queue(rows)).toEqual([2])
  })

  test('arquivo já importado não entra', () => {
    const rows = [row(1, '2027-01', { replace: true }, 'repeated_file')]
    expect(kinds(rows)).toEqual(['repeated'])
    expect(queue(rows)).toEqual([])
  })

  test('de conteúdos idênticos, só o primeiro entra, mesmo com outro mês', () => {
    const rows = [row(1, '2027-01'), row(2, '2027-02', { contentId: 1 })]
    expect(rowStatus(rows[1], rows)).toEqual({ kind: 'copy', of: '1.ofx' })
    expect(queue(rows)).toEqual([1])
    expect(queue([rows[1]])).toEqual([2])
  })

  test('dois arquivos do mesmo mês não entram', () => {
    const rows = [row(1, '2027-01'), row(2, '2027-01'), row(3, '2027-02')]
    expect(kinds(rows)).toEqual(['same-month', 'same-month', 'new'])
    expect(queue(rows)).toEqual([3])
  })

  test('uma substituição não marcada não disputa o mês', () => {
    const rows = [
      row(1, '2027-01', { replace: true }, 'month_imported'),
      row(2, '2027-01', {}, 'month_imported'),
    ]
    expect(queue(rows)).toEqual([1])
    expect(queue(rows.map((each) => ({ ...each, replace: true })))).toEqual([])
  })

  test.each(['checking', 'failed', 'importing', 'done'] as const)('%s não entra', (phase) => {
    expect(queue([row(1, '2027-01', { phase })])).toEqual([])
  })
})

test('compara o conteúdo, não só o tamanho', () => {
  const rows = [row(1, '2027-01', { content: bytes('abc') })]
  expect(contentIdOf(2, bytes('abc'), rows)).toBe(1)
  expect(contentIdOf(2, bytes('abd'), rows)).toBe(2)
  expect(contentIdOf(2, bytes('ab'), rows)).toBe(2)
})

test('ordena por mês, com as que não foram lidas no fim', () => {
  const rows = [row(1, '2027-02'), row(2, '', { preview: null, phase: 'failed' }), row(3, '2026-12')]
  expect(inMonthOrder(rows).map(({ id }) => id)).toEqual([3, 1, 2])
})

test('o botão diz quantas entram e quantas substituem', () => {
  const replaced = row(3, '2027-03', { replace: true }, 'month_imported')
  expect(importLabel([])).toBe('Importar faturas')
  expect(importLabel([row(1, '2027-01')])).toBe('Importar 1 fatura')
  expect(importLabel([row(1, '2027-01'), replaced])).toBe('Importar 2 faturas, substituindo 1')
  expect(importLabel([replaced])).toBe('Substituir 1 fatura')
})
