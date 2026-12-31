import { expect, test } from 'vitest'
import { readAnalysisFilters, writeAnalysisFilters } from './analysis-link'

const read = (query: string) => readAnalysisFilters(new URLSearchParams(query))
const none = { month: null, merchant: null, category: null, tag: null }

test('usa os mesmos nomes do endereço do Extrato', () => {
  const filters = { month: '2027-03', merchant: 'Bar & Cia', category: 'Mercado', tag: 'viagem' }
  const query = writeAnalysisFilters(filters).toString()
  expect(query).toBe('mes=2027-03&estabelecimento=Bar+%26+Cia&categoria=Mercado&tag=viagem')
  expect(read(query)).toEqual(filters)
})

test.each(['', 'mes=&estabelecimento=&categoria=&tag=', 'busca=x&sem-categoria=1'])(
  '"%s" não filtra nada',
  (query) => {
    expect(read(query)).toEqual(none)
  },
)
