import { focusManager, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { StrictMode } from 'react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import type { Analysis } from '@/lib/analysis-api'
import { handOver } from '@/lib/file-handover'
import { createQueryClient } from '@/lib/query-client'
import type { Group } from '@/lib/transactions-api'
import { routes } from '@/routes'
import { analyzed, offered } from './analysis-fakes'
import { group, line, summary } from './statement-fakes'

// An invented API that filters like the real one, as far as these tests need. The
// real one is checked against the page in a browser.

function marchGroups(): Group[] {
  return [
    group(line('Quitanda do Porto', 5230, { category: 'Mercado', tags: ['feira'] })),
    group(
      line('Editora Lumen', 8000, { category: 'Educação', tags: ['curso'] }),
      line('IOF de "Editora Lumen"', 280, { type: 'iof', merchant: null, category: 'Educação' }),
    ),
    group(line('Oficina Trilho', 15000, { category: null, installment: { number: 2, count: 5 } })),
    group(line('Quitanda da Vila', 1999, { category: null, tags: ['feira'] })),
    group(line('Ajuste a crédito', -1500, { type: 'credit_adjustment', merchant: null, category: 'Ajustes' })),
    group(line('Pagamento recebido', -90000, { type: 'payment', merchant: null, category: null })),
  ]
}
const february = () => [
  group(line('Quitanda do Porto', 4400, { month: '2027-02', category: 'Mercado', tags: ['feira'] })),
  group(line('Armazém Sul', 15600, { month: '2027-02', category: 'Outros' })),
]

type Reply = { body: unknown; status?: number } | 'down'
let store: Record<string, Group[]>
/** Replaces the answer to the requests it recognizes. */
let override: (path: string, params: URLSearchParams) => Reply | undefined
/** While true, answers wait for `release`. */
let isHeld: boolean
let held: { path: string; params: URLSearchParams; release: () => Promise<void> }[]
let requests: { method: string; path: string; params: URLSearchParams }[]
let extraMerchants: string[]

const refusal = (code: string, status = 404) => ({ body: { code, detail: 'Recusado.' }, status })

function reply(path: string, params: URLSearchParams): Reply {
  const other = override(path, params)
  if (other) return other
  if (path === '/api/statements') {
    const months = Object.keys(store).sort().reverse()
    return { body: months.map((month) => summary(month, store[month])) }
  }
  if (path === '/api/analysis/filters') {
    const month = params.get('month')
    if (month !== null && !store[month]) return refusal('unknown_statement')
    const options = offered(store, month)
    return { body: { ...options, merchants: [...extraMerchants, ...options.merchants] } }
  }
  if (path === '/api/statements/preview') return refusal('invalid_file', 422)
  if (path !== '/api/analysis') return refusal('unexpected')
  if (!store[params.get('month')!]) return refusal('unknown_statement')
  if (params.get('merchant') === 'Extinto') return refusal('unknown_merchant')
  if (params.get('category') === 'Extinta') return refusal('unknown_category')
  if (params.get('tag') === 'extinta') return refusal('unknown_tag')
  return { body: analyzed(store, params) }
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  store = { '2027-03': marchGroups(), '2027-02': february() }
  extraMerchants = []
  override = () => undefined
  isHeld = false
  held = []
  requests = []
  vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
    const { pathname: path, searchParams: params } = new URL(url, 'http://localhost')
    requests.push({ method: init?.method ?? 'GET', path, params })
    return new Promise<Response>((resolve, reject) => {
      const answer = () => {
        const result = reply(path, params)
        if (result === 'down') reject(new TypeError('Failed to fetch'))
        else resolve(Response.json(result.body, { status: result.status ?? 200 }))
      }
      // Aborting is left out on purpose: a late answer must be harmless anyway.
      if (!isHeld) return answer()
      const release = async () => {
        await act(async () => answer())
        await settle()
      }
      held.push({ path, params, release })
    })
  })
  vi.stubGlobal('scrollTo', vi.fn())
  // What Radix and cmdk use and jsdom lacks.
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  )
  Element.prototype.scrollIntoView = vi.fn()
})

afterEach(() => {
  cleanup()
  focusManager.setFocused(undefined)
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const settle = (ms = 0) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)))

async function open(...entries: (string | { pathname: string; state: unknown })[]) {
  const router = createMemoryRouter(routes, { initialEntries: entries.length ? entries : ['/'] })
  render(
    <StrictMode>
      <QueryClientProvider client={createQueryClient()}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </StrictMode>,
  )
  await settle()
  return {
    router,
    go: async (delta: number) => {
      await act(async () => router.navigate(delta))
      await settle()
    },
    url: () => new URLSearchParams(router.state.location.search).toString().replaceAll('+', ' '),
  }
}

/** What assistive technology gets, with single spaces. */
function spoken(element: Element): string {
  const copy = element.cloneNode(true) as Element
  for (const hidden of copy.querySelectorAll('[aria-hidden="true"]')) hidden.remove()
  return copy.textContent.replace(/\s+/g, ' ').trim()
}
const select = (name: string) => screen.getByRole('combobox', { name })
const button = (name: string | RegExp) => screen.getByRole('button', { name })
const merchantButton = () => button(/^Estabelecimento:/)
const status = () => screen.getByRole('status').textContent
const press = async (name: string) => {
  button(name).focus()
  await act(async () => fireEvent.click(button(name)))
  await settle()
}
async function comeBack() {
  await act(async () => {
    focusManager.setFocused(false)
    focusManager.setFocused(true)
  })
  await settle()
}
async function choose(name: string, option: string) {
  select(name).focus()
  fireEvent.keyDown(select(name), { key: 'Enter' })
  await act(async () => fireEvent.keyDown(screen.getByRole('option', { name: option }), { key: 'Enter' }))
  await settle(20)
}
const list = (name: string) => screen.queryByRole('list', { name })
const items = (name: string) => within(list(name)!).getAllByRole('listitem')
const texts = (name: string) => (list(name) ? items(name).map(spoken) : [])
const bars = (name: string) =>
  items(name).map((item) => item.querySelector('svg line')?.getAttribute('stroke') ?? null)
const note = () => select('Fatura').closest<HTMLElement>('.border-foreground.bg-card.relative')!
const total = () => within(note()).getByText(/^R\$ [−\d.]+,\d\d$/).textContent
const pending = () => screen.queryByText(/sem categoria, somando/)?.textContent

describe('com dados', () => {
  test('mostra a fatura mais nova, com todos os números', async () => {
    await open()

    expect(total()).toBe('R$ 290,09')
    expect(select('Fatura').textContent).toBe('Fatura de março de 2027')
    expect(spoken(note())).toContain('7 lançamentos, de 01/03 a 28/03')
    expect(spoken(note())).toContain('1 pagamento, fora do total')
    expect(spoken(note())).toContain('R$ 90,09 a mais que em fevereiro (+45%)')
    expect(spoken(note())).toContain('Nº 2027 03 007')
    expect(texts('Para onde foi')).toEqual([
      'Educação, 29% do total, R$ 82,80',
      'Mercado, 18% do total, R$ 52,30',
      'Sem categoria, 59% do total, R$ 169,99',
      'Ajustes, −5% do total, R$ −15,00',
    ])
    expect(texts('Mês a mês')).toEqual([
      'fevereiro de 2027, R$ 200,00',
      'março de 2027, R$ 290,09, mês escolhido',
      'abril de 2027, sem fatura',
      'maio de 2027, sem fatura',
      'junho de 2027, sem fatura',
      'julho de 2027, sem fatura',
    ])
    expect(screen.getByText('Média de R$ 245')).toBeTruthy()
    // The amounts carry no symbol: each title says the unit, without being renamed by it.
    for (const name of ['Para onde foi', 'Mês a mês', 'Onde mais gastei'])
      expect(screen.getByRole('heading', { name }).nextElementSibling?.textContent).toBe('em R$')
    expect(texts('Onde mais gastei')).toEqual([
      'Oficina Trilho, Parcela 2 de 5, R$ 150,00',
      'Editora Lumen, 1 compra, R$ 82,80',
      'Quitanda do Porto, 1 compra, R$ 52,30',
    ])
    expect(pending()).toBe('2 lançamentos sem categoria, somando R$ 169,99')
    expect(status()).toBe('Fatura de março de 2027: 7 lançamentos, de 01/03 a 28/03, somando R$ 290,09')
  })

  test('as barras têm a cor do que mostram e partem do zero', async () => {
    await open()

    expect(bars('Para onde foi')).toEqual([
      'var(--color-chart-1)',
      'var(--color-chart-1)',
      'var(--color-destructive)',
      'var(--color-chart-muted)',
    ])
    const widths = items('Para onde foi').map((item) => parseFloat(item.querySelector('svg')!.getAttribute('width')!))
    expect(widths.map(Math.round)).toEqual([49, 31, 100, 9])
    expect(bars('Mês a mês').slice(0, 2)).toEqual(['var(--color-chart-muted)', 'var(--color-chart-1)'])
    const heights = items('Mês a mês').slice(0, 2).map((item) => item.querySelector('svg')!.getAttribute('height'))
    expect(heights).toEqual(['138', '200'])
  })

  test('uma categoria abaixo de zero fica cinza, e Ajustes é o último com qualquer nome', async () => {
    store['2027-03'].push(group(line('Loja Prisma', -700, { category: 'Vestuário' })))
    for (const each of store['2027-03']) if (each.category === 'Ajustes') each.category = 'Créditos'
    override = (path, params) =>
      path === '/api/analysis' ? { body: analyzed(store, params, 'Créditos') } : undefined
    await open()

    expect(texts('Para onde foi').map((text) => text.split(',')[0])).toEqual([
      'Educação', 'Mercado', 'Vestuário', 'Sem categoria', 'Créditos',
    ])
    expect(texts('Para onde foi')[2]).toBe('Vestuário, −2% do total, R$ −7,00')
    expect(bars('Para onde foi')[2]).toBe('var(--color-chart-muted)')
  })

  test('"Sem categoria" abaixo de zero também fica com a barra cinza', async () => {
    store['2027-03'].push(group(line('Loja Prisma', -20000, { category: null })))
    await open()

    const index = texts('Para onde foi').findIndex((text) => text.startsWith('Sem categoria'))
    expect(texts('Para onde foi')[index]).toContain('R$ −30,01')
    expect(bars('Para onde foi')[index]).toBe('var(--color-chart-muted)')
    // It is still something to do.
    expect(within(items('Para onde foi')[index]).getByText('Sem categoria').className).toContain('text-destructive')
  })

  test('sem pendência nem ajuste, essas linhas e o convite não aparecem', async () => {
    store = { '2027-02': february() }
    await open()

    expect(texts('Para onde foi')).toEqual([
      'Outros, 78% do total, R$ 156,00',
      'Mercado, 22% do total, R$ 44,00',
    ])
    expect(pending()).toBeUndefined()
    expect(screen.queryByRole('link', { name: 'Categorizar' })).toBeNull()
  })

  test('um mês que não passa de zero não tem coluna nem percentual', async () => {
    store['2027-03'] = [
      group(line('Loja Prisma', 1000, { category: 'Vestuário' })),
      group(line('Ajuste a crédito', -4000, { type: 'credit_adjustment', merchant: null, category: 'Ajustes' })),
    ]
    await open()

    expect(total()).toBe('R$ −30,00')
    expect(texts('Para onde foi')).toEqual([
      'Vestuário, sem percentual, R$ 10,00',
      'Ajustes, sem percentual, R$ −40,00',
    ])
    expect(items('Para onde foi')[0].textContent).not.toContain('0%')
    expect(texts('Mês a mês')[1]).toBe('março de 2027, R$ −30,00, mês escolhido')
    expect(items('Mês a mês')[1].textContent).toContain('−30')
    expect(bars('Mês a mês').slice(0, 2)).toEqual(['var(--color-chart-muted)', null])
  })

  test('uma fatura sem lançamentos diz isso', async () => {
    store['2027-03'] = []
    await open()
    expect(screen.getByText('Esta fatura não tem lançamentos', { selector: '.font-display' })).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Limpar filtros' })).toBeNull()
  })

  test('um mês que falta aparece no gráfico, e a comparação diz qual falta', async () => {
    store = { '2027-03': marchGroups(), '2027-01': february() }
    await open()

    expect(texts('Mês a mês').slice(0, 3)).toEqual([
      'janeiro de 2027, R$ 200,00',
      'fevereiro de 2027, sem fatura',
      'março de 2027, R$ 290,09, mês escolhido',
    ])
    expect(spoken(note())).toContain('Falta a fatura de fevereiro de 2027 para comparar')
  })
})

test('um único mês: primeira coluna, cinco tracejadas e nenhuma média', async () => {
  store = { '2027-03': marchGroups() }
  await open()

  expect(spoken(note())).toContain('Primeira fatura importada')
  expect(screen.getByText('Compare a partir da segunda fatura')).toBeTruthy()
  expect(screen.queryByText(/^Média/)).toBeNull()
  expect(texts('Mês a mês')).toEqual([
    'março de 2027, R$ 290,09, mês escolhido',
    ...['abril', 'maio', 'junho', 'julho', 'agosto'].map((name) => `${name} de 2027, sem fatura`),
  ])
  expect(items('Mês a mês').map((item) => item.querySelector('rect') !== null)).toEqual([
    false, true, true, true, true, true,
  ])
})

describe('filtros', () => {
  const page = () => ({
    total: total(),
    comparison: spoken(note()).match(/(R\$ \S+ a m\S+|Mesmo valor)/)![0],
    rows: texts('Para onde foi'),
    months: texts('Mês a mês').slice(0, 2),
    average: screen.getByText(/^Média/).textContent,
    merchants: texts('Onde mais gastei'),
    pending: pending(),
  })
  const byTag = {
    total: 'R$ 72,29',
    comparison: 'R$ 28,29 a mais',
    rows: ['Mercado, 72% do total, R$ 52,30', 'Sem categoria, 28% do total, R$ 19,99'],
    months: ['fevereiro de 2027, R$ 44,00', 'março de 2027, R$ 72,29, mês escolhido'],
    average: 'Média de R$ 58',
    merchants: ['Quitanda do Porto, 1 compra, R$ 52,30', 'Quitanda da Vila, 1 compra, R$ 19,99'],
    pending: '1 lançamento sem categoria, somando R$ 19,99',
  }

  test('a tag muda todos os números juntos, e os antigos esperam sem se misturar', async () => {
    const { url } = await open()
    const before = page()
    isHeld = true
    await choose('Tag', 'feira')

    expect(url()).toBe('tag=feira')
    expect(page()).toEqual(before)
    expect(status()).toBe('Atualizando…')
    expect(note().closest('.opacity-50')).toBeTruthy()
    expect(list('Para onde foi')!.closest('[aria-busy="true"]')).toBeTruthy()
    // Built from the numbers on screen, not from the filter just chosen.
    expect(screen.getByRole('link', { name: 'Categorizar' }).getAttribute('href')).toBe(
      '/extrato?mes=2027-03&sem-categoria=1',
    )
    isHeld = false
    for (let next = held.shift(); next; next = held.shift()) await next.release()
    expect(page()).toEqual(byTag)
    expect(note().closest('.opacity-50')).toBeNull()
    expect(spoken(note())).toContain('2 de 7 lançamentos, de 01/03 a 28/03')
    // The serial number is the whole statement's.
    expect(spoken(note())).toContain('Nº 2027 03 007')
    expect(status()).toBe('Fatura de março de 2027: 2 de 7 lançamentos, de 01/03 a 28/03, somando R$ 72,29')
  })

  test('a categoria também', async () => {
    await open('/?categoria=Mercado')
    expect(page()).toEqual({
      total: 'R$ 52,30',
      comparison: 'R$ 8,30 a mais',
      rows: ['Mercado, 100% do total, R$ 52,30'],
      months: ['fevereiro de 2027, R$ 44,00', 'março de 2027, R$ 52,30, mês escolhido'],
      average: 'Média de R$ 48',
      merchants: ['Quitanda do Porto, 1 compra, R$ 52,30'],
      pending: undefined,
    })
  })

  test('o estabelecimento também, com busca sem acento e pelo teclado', async () => {
    extraMerchants = [...Array.from({ length: 300 }, (_, i) => `Comércio ${i}`), 'Editora Lúmen']
    const { url } = await open()
    expect(merchantButton().textContent).toBe('Todos os estabelecimentos')
    merchantButton().focus()
    await act(async () => fireEvent.click(merchantButton()))
    await settle(20)
    const field = screen.getByRole('combobox', { name: 'Buscar estabelecimento' })
    expect(screen.getAllByRole('option')).toHaveLength(306)
    await act(async () => fireEvent.change(field, { target: { value: 'QUITANDA do' } }))
    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual(['Quitanda do Porto'])
    await act(async () => fireEvent.change(field, { target: { value: 'lumen' } }))
    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual(['Editora Lúmen', 'Editora Lumen'])
    await act(async () => fireEvent.change(field, { target: { value: 'zzz' } }))
    expect(screen.getByText('Nenhum estabelecimento com esse nome')).toBeTruthy()
    await act(async () => fireEvent.change(field, { target: { value: 'quitanda do' } }))
    await act(async () => fireEvent.keyDown(field, { key: 'Enter' }))
    await settle(20)

    expect(url()).toBe('estabelecimento=Quitanda do Porto')
    expect(document.activeElement).toBe(merchantButton())
    expect(merchantButton().textContent).toBe('Quitanda do Porto')
    expect(page().total).toBe('R$ 52,30')
    expect(page().months[0]).toBe('fevereiro de 2027, R$ 44,00')

    await act(async () => fireEvent.click(merchantButton()))
    await settle(20)
    await act(async () => fireEvent.click(screen.getByRole('option', { name: /^Todos os/ })))
    await settle(20)
    expect(url()).toBe('')
  })

  test('combinados, e o voltar desfaz um de cada vez', async () => {
    const { url, go } = await open()
    await choose('Tag', 'feira')
    await choose('Categoria', 'Mercado')
    expect(url()).toBe('categoria=Mercado&tag=feira')
    expect(total()).toBe('R$ 52,30')
    await go(-1)
    expect(url()).toBe('tag=feira')
    expect(page()).toEqual(byTag)
    await go(-1)
    expect(total()).toBe('R$ 290,09')
  })

  test('outro mês: o nome da fatura só muda junto com os números', async () => {
    const { url } = await open('/?tag=feira')
    isHeld = true
    await choose('Fatura', 'Fatura de fevereiro de 2027')
    expect(url()).toBe('mes=2027-02&tag=feira')
    expect(select('Fatura').textContent).toBe('Fatura de março de 2027')
    expect(total()).toBe('R$ 72,29')
    expect(status()).toBe('Carregando a fatura de fevereiro de 2027…')
    isHeld = false
    for (let next = held.shift(); next; next = held.shift()) await next.release()
    expect(select('Fatura').textContent).toBe('Fatura de fevereiro de 2027')
    expect(document.activeElement).toBe(select('Fatura'))
    expect(total()).toBe('R$ 44,00')
    expect(spoken(note())).toContain('Fatura mais antiga importada')
  })

  test('uma resposta atrasada não substitui a mais nova', async () => {
    await open()
    isHeld = true
    await choose('Tag', 'curso')
    await choose('Tag', 'feira')
    const [first, second] = held.filter(({ path }) => path === '/api/statements')
    isHeld = false
    await second.release()
    await first.release()
    expect(total()).toBe('R$ 72,29')
  })

  test.each([
    ['/?mes=2027-02&tag=curso', 'Nenhum lançamento com estes filtros'],
    ['/?mes=2027-02&estabelecimento=Oficina+Trilho', 'Nenhum lançamento com estes filtros'],
  ])('%s: nada combina, e dá para limpar', async (path, message) => {
    const { url } = await open(path)
    expect(screen.getByText(message, { selector: '.font-display' })).toBeTruthy()
    expect(status()).toBe(message)
    expect(list('Para onde foi')).toBeNull()
    expect(list('Onde mais gastei')).toBeNull()
    // No amounts under the title, so no unit beside it.
    expect(screen.getByRole('heading', { name: 'Para onde foi' }).nextElementSibling).toBeNull()
    await press('Limpar filtros')
    expect(url()).toBe('mes=2027-02')
    expect(total()).toBe('R$ 200,00')
    expect(document.activeElement).toBe(merchantButton())
  })

  test('só com pagamentos, não diz que nada foi gasto', async () => {
    store['2027-03'].at(-1)!.tags = ['curso']
    store['2027-03'][1].tags = []
    await open('/?tag=curso')
    expect(status()).toBe('Só há pagamentos, que não entram no total')
    expect(button('Limpar filtros')).toBeTruthy()
  })

  test.each([
    ['/?estabelecimento=Extinto&tag=feira', 'Este estabelecimento não está nas faturas importadas', 'Ver todos os estabelecimentos', merchantButton, 'tag=feira'],
    ['/?categoria=Extinta', 'Esta categoria não existe mais', 'Ver todas as categorias', () => select('Categoria'), ''],
    ['/?tag=extinta&mes=2027-02', 'Esta tag não existe mais', 'Ver todas as tags', () => select('Tag'), 'mes=2027-02'],
  ])('%s: avisa e tira só esse filtro', async (path, message, action, control, after) => {
    const { url } = await open(path)
    expect(status()).toBe(message)
    expect(list('Mês a mês')).toBeNull()
    await press(action)
    expect(url()).toBe(after)
    expect(document.activeElement).toBe(control())
    expect(list('Mês a mês')).toBeTruthy()
  })

  test.each(['2026-01', 'abc'])('mês %s: avisa, sem mostrar outro', async (month) => {
    const { url } = await open(`/?mes=${month}&tag=feira`)
    expect(status()).toBe('Não há fatura importada neste mês')
    expect(requests.some(({ path }) => path === '/api/analysis')).toBe(false)
    await press('Ver a fatura mais recente')
    expect(url()).toBe('tag=feira')
    expect(total()).toBe('R$ 72,29')
    // The button is gone: the keyboard goes on from the result.
    expect(document.activeElement).toBe(screen.getByRole('group', { name: 'Resultado' }))
  })
})

describe('opções dos filtros', () => {
  const optionsOf = () => screen.getAllByRole('option').map((option) => option.textContent)
  async function menu(name: 'Estabelecimento' | 'Categoria' | 'Tag') {
    if (name === 'Estabelecimento') await act(async () => fireEvent.click(merchantButton()))
    else fireEvent.keyDown(select(name), { key: 'Enter' })
    await settle(20)
    const [, ...found] = optionsOf()
    await act(async () => fireEvent.keyDown(document.activeElement!, { key: 'Escape' }))
    await settle(20)
    return found
  }
  const menus = async () => [await menu('Estabelecimento'), await menu('Categoria'), await menu('Tag')]
  const old = () => [
    group(line('Hotel Lua', 9000, { month: '2026-05', category: 'Lazer', tags: ['praia'] })),
  ]
  const march = [
    ['Editora Lumen', 'Oficina Trilho', 'Quitanda da Vila', 'Quitanda do Porto'],
    ['Ajustes', 'Educação', 'Mercado'],
    ['curso', 'feira'],
  ]
  const februaryOptions = [['Armazém Sul', 'Quitanda do Porto'], ['Mercado', 'Outros'], ['feira']]

  test('são só as do mês escolhido, e mudam com ele', async () => {
    store['2026-05'] = old()
    await open()
    expect(await menus()).toEqual(march)
    await choose('Fatura', 'Fatura de fevereiro de 2027')
    expect(await menus()).toEqual(februaryOptions)
    await choose('Fatura', 'Fatura de maio de 2026')
    expect(await menus()).toEqual([['Hotel Lua'], ['Lazer'], ['praia']])
  })

  test('não encolhem com os outros filtros', async () => {
    await open('/?estabelecimento=Editora+Lumen&categoria=Educa%C3%A7%C3%A3o')
    expect(await menus()).toEqual(march)
  })

  test('ao trocar de mês, as antigas ficam até as novas chegarem', async () => {
    store['2026-05'] = old()
    await open()
    isHeld = true
    await choose('Fatura', 'Fatura de maio de 2026')
    expect(await menus()).toEqual(march)
    isHeld = false
    for (let next = held.shift(); next; next = held.shift()) await next.release()
    expect(await menu('Tag')).toEqual(['praia'])
  })

  test('o filtro escolhido fica, mesmo fora desse mês, e dá para tirar', async () => {
    store['2026-05'] = old()
    const { url } = await open('/?estabelecimento=Hotel+Lua&categoria=Lazer&tag=praia')
    expect(merchantButton().textContent).toBe('Hotel Lua')
    expect(select('Categoria').textContent).toBe('Lazer')
    expect(select('Tag').textContent).toBe('praia')
    expect(status()).toBe('Nenhum lançamento com estes filtros')
    await choose('Categoria', 'Todas as categorias')
    expect(url()).toBe('estabelecimento=Hotel Lua&tag=praia')
    await press('Limpar filtros')
    expect(url()).toBe('')
    expect(await menus()).toEqual(march)
  })

  test('mudam junto com a fatura, também quando outro programa importa', async () => {
    await open()
    store['2027-04'] = [group(line('Loja Prisma', 1000, { month: '2027-04', category: 'Vestuário', tags: ['nova'] }))]
    await choose('Tag', 'feira')
    expect(texts('Mês a mês')[2]).toMatch(/^abril de 2027/)
    expect(await menu('Estabelecimento')).toEqual(['Loja Prisma'])
    expect(await menu('Categoria')).toEqual(['Vestuário'])
    expect(await menu('Tag')).toEqual(['feira', 'nova'])
  })

  test('voltam quando tentar de novo funciona', async () => {
    override = () => refusal('database_busy', 503)
    await open()
    expect(await menu('Tag')).toEqual(['Não foi possível carregar a lista'])
    override = () => undefined
    await press('Tentar de novo')
    expect(await menus()).toEqual(march)
  })

  test('o estabelecimento fora desse mês está no menu, marcado', async () => {
    store['2026-05'] = old()
    const { url } = await open('/?estabelecimento=Hotel+Lua')
    await act(async () => fireEvent.click(merchantButton()))
    await settle(20)
    const own = screen.getByRole('option', { name: 'Hotel Lua' })
    expect(own.getAttribute('data-checked')).toBe('true')
    expect(own.getAttribute('aria-selected')).toBe('true')
    await act(async () => fireEvent.click(screen.getByRole('option', { name: /^Todos os/ })))
    await settle(20)
    expect(url()).toBe('')
    expect(await menu('Estabelecimento')).toEqual(march[0])
  })

  test('com um filtro que não existe, os menus continuam', async () => {
    await open('/?tag=extinta')
    expect(await menu('Categoria')).toEqual(march[1])
    await choose('Tag', 'feira')
    expect(total()).toBe('R$ 72,29')
  })

  test('se não carregam, avisam, e o resto da página funciona', async () => {
    override = (path) => (path === '/api/analysis/filters' ? refusal('database_busy', 503) : undefined)
    await open()
    expect(total()).toBe('R$ 290,09')
    expect(await menu('Tag')).toEqual(['Não foi possível carregar a lista'])
    await act(async () => fireEvent.click(merchantButton()))
    await settle(20)
    expect(screen.getByText('Não foi possível carregar a lista')).toBeTruthy()
  })

  test('sem estabelecimentos neste mês, diz isso', async () => {
    store = { '2027-03': marchGroups().slice(-1) }
    await open()
    await act(async () => fireEvent.click(merchantButton()))
    await settle(20)
    expect(screen.getByText('Nenhum estabelecimento neste mês')).toBeTruthy()
  })
})

describe('"Categorizar"', () => {
  test.each([
    ['/', '/extrato?mes=2027-03&sem-categoria=1'],
    ['/?tag=feira', '/extrato?mes=2027-03&tag=feira&sem-categoria=1'],
    [
      '/?tag=feira&estabelecimento=Quitanda+da+Vila',
      '/extrato?mes=2027-03&estabelecimento=Quitanda+da+Vila&tag=feira&sem-categoria=1',
    ],
  ])('em %s, abre %s', async (path, href) => {
    await open(path)
    expect(screen.getByRole('link', { name: 'Categorizar' }).getAttribute('href')).toBe(href)
  })
})

test('enquanto outra resposta carrega, "Categorizar" segue os números na tela', async () => {
  const { router } = await open('/?estabelecimento=Quitanda+da+Vila&tag=feira')
  isHeld = true
  await act(async () => router.navigate('/?mes=2027-02&estabelecimento=Oficina+Trilho&tag=curso'))
  await settle()
  expect(pending()).toBe('1 lançamento sem categoria, somando R$ 19,99')
  expect(screen.getByRole('link', { name: 'Categorizar' }).getAttribute('href')).toBe(
    '/extrato?mes=2027-03&estabelecimento=Quitanda+da+Vila&tag=feira&sem-categoria=1',
  )
})

describe('erros e atualização', () => {
  test.each<[string, Reply, string]>([
    ['fora do ar', 'down', 'Não foi possível falar com o aplicativo'],
    ['com um erro 500', { body: 'x', status: 500 }, 'Não foi possível falar com o aplicativo'],
    ['com uma recusa', refusal('database_busy', 503), 'Não foi possível mostrar a análise'],
  ])('API %s: avisa, e tentar de novo mostra a página', async (_name, answer, title) => {
    override = () => answer
    await open()
    await settle(1100)
    expect(screen.getByRole('alert').textContent).toContain(title)
    override = () => undefined
    await press('Tentar de novo')
    expect(screen.queryByRole('alert')).toBeNull()
    expect(total()).toBe('R$ 290,09')
    expect(document.activeElement).toBe(screen.getByRole('group', { name: 'Resultado' }))
  })

  test('se a atualização falha, os números ficam, com aviso', async () => {
    await open()
    override = () => refusal('database_busy', 503)
    await comeBack()
    expect(screen.getByRole('alert').textContent).toContain('Não foi possível atualizar')
    expect(total()).toBe('R$ 290,09')
  })

  // Each case is seen by one check only: the others hold before and after.
  const extra = () => group(line('Loja Prisma', 1000, { category: 'Vestuário' }))
  test.each<[string, string, () => Record<string, Group[]>, () => Record<string, Group[]>, () => void]>([
    [
      'um mês do gráfico',
      '/?mes=2027-03&tag=feira',
      () => ({ '2027-02': february(), '2027-03': marchGroups() }),
      () => ({ '2027-02': february(), '2027-03': marchGroups(), '2027-04': [extra()] }),
      () => expect(texts('Mês a mês')[2]).toBe('abril de 2027, R$ 0,00'),
    ],
    [
      // In September's window, which starts in the chosen month.
      'o mês anterior, fora do gráfico',
      '/?mes=2027-04&tag=feira',
      () => ({ '2027-01': [], '2027-04': marchGroups(), '2027-09': [] }),
      () => ({ '2027-01': [], '2027-03': february(), '2027-04': marchGroups(), '2027-09': [] }),
      () => expect(spoken(note())).toContain('R$ 28,29 a mais que em março'),
    ],
    [
      'uma fatura mais antiga, fora do gráfico',
      '/?mes=2027-04&tag=feira',
      () => ({ '2027-04': marchGroups(), '2027-09': [] }),
      () => ({ '2027-01': [], '2027-04': marchGroups(), '2027-09': [] }),
      () => expect(spoken(note())).toContain('Falta a fatura de março de 2027 para comparar'),
    ],
    [
      'a mesma fatura, com outro arquivo',
      '/?mes=2027-03&tag=feira',
      () => ({ '2027-02': february(), '2027-03': marchGroups() }),
      () => ({ '2027-02': february(), '2027-03': [...marchGroups(), extra()] }),
      () => expect(spoken(note())).toContain('Nº 2027 03 008'),
    ],
  ])('importar %s entre as duas respostas: lê as duas de novo', async (_name, path, before, after, check) => {
    store = before()
    await open(path)
    let isOld = true
    override = (path) => {
      if (path !== '/api/statements' || !isOld) return undefined
      isOld = false
      const old = Object.keys(store).sort().reverse().map((month) => summary(month, store[month]))
      store = after()
      return { body: old }
    }
    requests = []
    await comeBack()
    expect(requests.map(({ path }) => path).filter((path) => /(statements|analysis)$/.test(path))).toEqual([
      '/api/statements', '/api/analysis', '/api/statements', '/api/analysis',
    ])
    check()
  })

  test('se as respostas nunca concordam, não mostra nenhuma', async () => {
    override = (path, params) =>
      path === '/api/analysis'
        ? { body: { ...analyzed(store, params), is_first_statement: true } satisfies Analysis }
        : undefined
    await open()
    expect(screen.getByRole('alert').textContent).toContain('As faturas mudaram durante a leitura')
    expect(list('Mês a mês')).toBeNull()
  })
})

describe('nenhuma fatura', () => {
  const ofx = (name: string) => new File(['conteúdo inventado'], name)
  const fileInput = () => document.querySelector<HTMLInputElement>('input[type="file"]')!
  const posts = () => requests.filter(({ method }) => method === 'POST').map(({ path }) => path)
  const preview = {
    situation: 'new', suggested_month: '2027-04', month: '2027-04',
    period_start: '2027-03-15', period_end: '2027-04-14', total_cents: 5230,
    transaction_count: 1, payment_count: 0, categorized_count: 0, uncategorized_count: 1,
    current_statement: null,
  }

  beforeEach(() => {
    store = {}
    override = (path) => (path === '/api/statements/preview' ? { body: preview } : undefined)
  })

  async function drop(files: File[], isDirectory = false) {
    const event = new Event('drop', { bubbles: true, cancelable: true })
    Object.assign(event, {
      dataTransfer: {
        types: ['Files'],
        files,
        items: files.map(() => ({ webkitGetAsEntry: () => ({ isDirectory }) })),
      },
    })
    await act(async () => void document.body.dispatchEvent(event))
    await settle(20)
    return event
  }
  const pickSeveral = async (files: File[]) => {
    await act(async () => fireEvent.change(fileInput(), { target: { files } }))
    await settle(20)
  }
  const pick = (file: File) => pickSeveral([file])

  test('convida a enviar, sem filtros nem o botão do cabeçalho', async () => {
    await open('/?tag=feira&mes=2027-03')
    expect(status()).toBe('Nenhuma fatura por aqui')
    expect(screen.getAllByRole('heading').map((each) => each.textContent)).toEqual(['Análise'])
    expect(screen.queryByRole('link', { name: 'Enviar fatura' })).toBeNull()
    expect(screen.queryByRole('search')).toBeNull()
    const click = vi.spyOn(fileInput(), 'click').mockImplementation(() => {})
    await press('Escolher arquivo OFX')
    expect(click).toHaveBeenCalledOnce()
  })

  test('mostra o mesmo logo da tela de entrar, no lugar da roseta sem tinta', async () => {
    await open()
    const note = screen.getByRole('button', { name: 'Escolher arquivo OFX' }).closest('[class*="@container/note"]')!

    // Decoration: the header already says the name.
    const logo = note.querySelector('img')!
    expect(logo.getAttribute('alt')).toBe('')
    expect(logo.getAttribute('src')).toContain('logo')
    expect(note.querySelector('svg[viewBox="0 0 380 380"], .rounded-full')).toBeNull()
    // In color, like the note of a month.
    expect(note.querySelectorAll('svg[stroke^="url("]')).toHaveLength(3)
    expect(note.classList).not.toContain('border-dashed')
  })

  test.each([
    ['escolhido', () => pick(ofx('marco.ofx'))],
    ['solto', () => drop([ofx('marco.ofx')])],
  ])('o arquivo %s é conferido no Upload, e só o clique importa', async (_name, give) => {
    const { router } = await open()
    await give()
    expect(router.state.location.pathname).toBe('/enviar-fatura')
    expect(screen.getByText('marco.ofx')).toBeTruthy()
    expect(button('Importar fatura')).toBeTruthy()
    // One preview, even with StrictMode mounting twice, and never the import.
    expect(posts()).toEqual(['/api/statements/preview'])
    await press('Importar fatura')
    expect(posts()).toEqual(['/api/statements/preview', '/api/statements'])
  })

  test('voltar e avançar não trazem o arquivo de volta', async () => {
    const { go } = await open()
    await pick(ofx('marco.ofx'))
    await go(-1)
    expect(status()).toBe('Nenhuma fatura por aqui')
    await go(1)
    expect(screen.getByText('Nenhum arquivo escolhido')).toBeTruthy()
    expect(posts()).toHaveLength(1)
  })

  test('recarregar o Upload também não', async () => {
    const { router } = await open()
    await pick(ofx('marco.ofx'))
    const { state } = router.state.location
    cleanup()
    const reloaded = createMemoryRouter(routes, { initialEntries: [{ pathname: '/enviar-fatura', state }] })
    render(
      <QueryClientProvider client={createQueryClient()}>
        <RouterProvider router={reloaded} />
      </QueryClientProvider>,
    )
    await settle(20)
    expect(screen.getByText('Nenhum arquivo escolhido')).toBeTruthy()
    expect(posts()).toHaveLength(1)
  })

  test('depois de sair do Upload, vale o novo arquivo', async () => {
    const { go } = await open()
    await pick(ofx('marco.ofx'))
    await go(-1)
    await pick(ofx('abril.ofx'))
    expect(screen.getByText('abril.ofx')).toBeTruthy()
    expect(screen.queryByText('marco.ofx')).toBeNull()
    expect(button('Importar fatura')).toBeTruthy()
    expect(posts()).toEqual(['/api/statements/preview', '/api/statements/preview'])
  })

  test.each([
    ['uma visita comum', null],
    ['uma entrada com outra chave', { handover: 'outra' }],
  ])('um arquivo que nunca chegou ao Upload não abre em %s', async (_name, state) => {
    handOver([ofx('abandonado.ofx')])
    await open({ pathname: '/enviar-fatura', state })
    await settle(20)
    expect(screen.getByText('Nenhum arquivo escolhido')).toBeTruthy()
    expect(posts()).toEqual([])
  })

  test('cancelar no Upload esvazia a tela, e o arquivo não volta', async () => {
    await open()
    await pick(ofx('marco.ofx'))
    await press('Cancelar')
    expect(screen.getByText('Nenhum arquivo escolhido')).toBeTruthy()
    expect(posts()).toHaveLength(1)
  })

  test('um arquivo grande demais ou inválido recebe a mensagem do Upload', async () => {
    const { go } = await open()
    const big = ofx('grande.ofx')
    Object.defineProperty(big, 'size', { value: 5 * 1024 * 1024 + 1 })
    await pick(big)
    expect(screen.getByRole('alert').textContent).toBe('O arquivo passa do limite de 5 MB.')
    expect(posts()).toEqual([])
    await go(-1)
    override = () => undefined
    await pick(ofx('foto.ofx'))
    expect(screen.getByRole('alert').textContent).toBe('Este arquivo não pode ser importadoRecusado.')
  })

  test.each([
    ['escolhidos', () => pickSeveral([ofx('a.ofx'), ofx('b.ofx')])],
    ['soltos', () => drop([ofx('a.ofx'), ofx('b.ofx')])],
  ])('vários arquivos %s são conferidos no Upload, sem importar', async (_name, give) => {
    const { router, go } = await open()
    await give()
    expect(router.state.location.pathname).toBe('/enviar-fatura')
    expect(screen.getAllByRole('rowheader').map((each) => each.textContent)).toEqual([
      'a.ofx',
      'b.ofx',
    ])
    expect(posts()).toEqual(['/api/statements/preview', '/api/statements/preview'])
    await go(-1)
    await go(1)
    expect(screen.getByText('Nenhum arquivo escolhido')).toBeTruthy()
  })

  test.each([
    ['uma pasta', [ofx('pasta')], true, 'Isso é uma pasta. Solte o arquivo OFX.'],
    [
      'uma pasta entre os arquivos',
      [ofx('a.ofx'), ofx('pasta')],
      true,
      'Há uma pasta entre os arquivos. Solte só os arquivos OFX.',
    ],
  ])('com %s, avisa e fica na página', async (_name, files, isFolder, message) => {
    const { router } = await open()
    const event = await drop(files, isFolder)
    expect(event.defaultPrevented).toBe(true)
    expect(router.state.location.pathname).toBe('/')
    expect(screen.getByRole('alert').textContent).toBe(message)
  })
})
