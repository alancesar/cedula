import { expect, test } from 'vitest'
import { isFiltered, readFilters, statementPath } from './statement-link'

const read = (query: string) => readFilters(new URLSearchParams(query))
const none = { month: null, search: null, merchant: null, category: null, tag: null, uncategorized: false }

test('o endereço tem sempre a mesma forma', () => {
  expect(statementPath({})).toBe('/extrato')
  expect(statementPath({ month: '2027-03', uncategorized: true })).toBe(
    '/extrato?mes=2027-03&sem-categoria=1',
  )
  expect(
    statementPath({
      month: '2027-03',
      search: 'padaria',
      merchant: 'Padaria Aurora',
      category: 'Mercado',
      tag: 'viagem',
      uncategorized: true,
    }),
  ).toBe('/extrato?mes=2027-03&busca=padaria&estabelecimento=Padaria+Aurora&categoria=Mercado&tag=viagem&sem-categoria=1')
})

test.each([
  'pão & "queijo"',
  "d'água 100% + frete",
  'café ☕️ 👩‍👩‍👧',
  'a=b?c#d/e\\f',
  '%20',
  'x'.repeat(2000),
])('o texto %s volta igual do endereço', (text) => {
  const query = statementPath({ search: text, merchant: text, category: text, tag: text }).split('?')[1]
  expect(read(query)).toEqual({ ...none, search: text, merchant: text, category: text, tag: text })
})

test.each(['', 'mes=&busca=&estabelecimento=&categoria=&tag=&sem-categoria=', 'busca=+%20%09', 'sem-categoria=0', 'sem-categoria=true', 'outro=1'])(
  '"%s" não filtra nada',
  (query) => {
    expect(read(query)).toEqual(none)
    expect(isFiltered(read(query))).toBe(false)
  },
)

test('meio emoji não vira um endereço que nunca fica igual ao campo', () => {
  const [, query] = statementPath({ search: read('busca=x').search }).split('?')
  expect(query).toBe('busca=x')
  expect(readFilters(new URLSearchParams({ busca: 'a\uD83D' })).search).toBe('a\uFFFD')
})

test('o estabelecimento é o nome exato, sem aparar', () => {
  expect(read('estabelecimento=+Casa').merchant).toBe(' Casa')
  expect(isFiltered(read('estabelecimento=Casa'))).toBe(true)
})
