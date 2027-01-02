import { describe, expect, test } from 'vitest'
import {
  activePreset,
  isAnalyticsFiltered,
  noAnalyticsFilters,
  presetRange,
  readAnalyticsFilters,
  resolveRange,
  toggleFilterValue,
  writeAnalyticsFilters,
} from './analytics-link'

const months = [
  '2027-06',
  '2027-05',
  '2027-04',
  '2027-03',
  '2027-02',
  '2027-01',
  '2026-12',
  '2026-11',
  '2026-10',
  '2026-09',
  '2026-08',
  '2026-07',
  '2026-06',
].map((month) => ({ month }))

describe('URL da Análise', () => {
  test('lê e escreve filtros multi-seleção com parâmetros repetidos (incluindo vírgula e barra)', () => {
    const input = {
      from: '2027-01',
      to: '2027-06',
      merchants: ['Padaria, Aurora', 'Casa/Praia'],
      categories: ['Mercado', 'Alimentação'],
      tags: ['viagem-serra', 'reforma'],
      uncategorized: false,
    }
    const query = writeAnalyticsFilters(input)
    expect(query.getAll('categoria')).toEqual(['Mercado', 'Alimentação'])
    expect(query.getAll('estabelecimento')).toEqual(['Padaria, Aurora', 'Casa/Praia'])
    expect(readAnalyticsFilters(query)).toEqual(input)
  })

  test('descarta vazios e duplicados na leitura', () => {
    const params = new URLSearchParams(
      'de=2027-01&ate=2027-06&categoria=Mercado&categoria=&categoria=Mercado&sem-categoria=1',
    )
    expect(readAnalyticsFilters(params)).toEqual({
      from: '2027-01',
      to: '2027-06',
      merchants: [],
      categories: ['Mercado'],
      tags: [],
      uncategorized: true,
    })
  })

  test('detecta se há algum filtro ativo além do período', () => {
    expect(isAnalyticsFiltered(noAnalyticsFilters)).toBe(false)
    expect(isAnalyticsFiltered({ ...noAnalyticsFilters, from: '2027-01', to: '2027-06' })).toBe(
      false,
    )
    expect(isAnalyticsFiltered({ ...noAnalyticsFilters, categories: ['Mercado'] })).toBe(true)
    expect(isAnalyticsFiltered({ ...noAnalyticsFilters, uncategorized: true })).toBe(true)
  })

  test('alterna valores preservando ordem e removendo duplicados', () => {
    expect(toggleFilterValue(['Mercado'], 'Alimentação')).toEqual(['Mercado', 'Alimentação'])
    expect(toggleFilterValue(['Mercado', 'Alimentação'], 'Mercado')).toEqual(['Alimentação'])
  })
})

describe('atalhos de período', () => {
  test('calcula 3M, 6M, 12M, Ano e Tudo a partir da fatura mais recente', () => {
    expect(presetRange('3M', months)).toEqual({ from: '2027-04', to: '2027-06' })
    expect(presetRange('6M', months)).toEqual({ from: '2027-01', to: '2027-06' })
    expect(presetRange('12M', months)).toEqual({ from: '2026-07', to: '2027-06' })
    expect(presetRange('year', months)).toEqual({ from: '2027-01', to: '2027-12' })
    expect(presetRange('all', months)).toEqual({ from: '2026-06', to: '2027-06' })
  })

  test('sem parâmetros na URL, usa 6M quando há várias faturas e limita ao histórico curto', () => {
    expect(resolveRange(noAnalyticsFilters, months)).toEqual({ from: '2027-01', to: '2027-06' })
    const two = [{ month: '2027-03' }, { month: '2027-02' }]
    expect(resolveRange(noAnalyticsFilters, two)).toEqual({ from: '2027-02', to: '2027-03' })
  })

  test('identifica qual atalho corresponde ao intervalo atual e respeita o clicado em empates', () => {
    expect(activePreset('2027-04', '2027-06', months)).toBe('3M')
    expect(activePreset('2027-01', '2027-06', months)).toBe('6M')
    expect(activePreset('2026-07', '2027-06', months)).toBe('12M')
    expect(activePreset('2027-01', '2027-12', months)).toBe('year')
    expect(activePreset('2026-06', '2027-06', months)).toBe('all')
    expect(activePreset('2027-02', '2027-05', months)).toBeNull()

    // In December, 12M and Ano share the same range: preferred breaks the tie.
    const dec = [{ month: '2026-12' }, { month: '2026-01' }]
    expect(activePreset('2026-01', '2026-12', dec, 'year')).toBe('year')
    expect(activePreset('2026-01', '2026-12', dec, '12M')).toBe('12M')
  })
})
