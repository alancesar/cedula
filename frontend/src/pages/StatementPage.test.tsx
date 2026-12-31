import { focusManager, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { StrictMode } from 'react'
import { createBrowserRouter, createMemoryRouter, RouterProvider } from 'react-router'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { AppLayout } from '@/components/AppLayout'
import { createQueryClient } from '@/lib/query-client'
import type { Group } from '@/lib/transactions-api'
import { filtered, group, line, summary } from './statement-fakes'
import { StatementPage } from './StatementPage'

// An invented API that filters like the real one, as far as these tests need. The
// real one is checked against the page in a browser.

function marchGroups(): Group[] {
  return [
    group(line('Quitanda do Porto', 5230, { category: 'Mercado', tags: ['feira'] })),
    group(
      line('Editora Lumen', 8000, { category: 'Educação', tags: ['curso'] }),
      line('IOF de "Editora Lumen"', 280, { type: 'iof', merchant: null, category: 'Educação' }),
      line('IOF de "Editora Lumen"', -280, { type: 'iof_refund', merchant: null, category: 'Educação' }),
    ),
    group(line('Oficina Trilho', 15000, { category: null, installment: { number: 2, count: 5 } })),
    group(line('Quitanda da Vila', 1999, { category: null, tags: ['feira'] })),
    group(line('Pagamento recebido', -90000, { type: 'payment', merchant: null, category: null })),
  ]
}

type Reply = { body: unknown; status?: number } | 'down'
let store: Record<string, Group[]>
/** Replaces the answer to the requests it recognizes. */
let override: (path: string, params: URLSearchParams) => Reply | undefined
/** While true, answers wait for `release`, in any order. */
let isHeld: boolean
let held: { params: URLSearchParams; path: string; release: () => Promise<void> }[]
let requests: { path: string; params: URLSearchParams }[]

function reply(path: string, params: URLSearchParams): Reply {
  const other = override(path, params)
  if (other) return other
  if (path === '/api/statements') {
    const months = Object.keys(store).sort().reverse()
    return { body: months.map((month) => summary(month, store[month])) }
  }
  if (path === '/api/categories') {
    return { body: ['Educação', 'Mercado', 'Outros'].map((name) => ({ name })) }
  }
  if (path === '/api/tags') return { body: [{ name: 'curso' }, { name: 'feira' }] }
  const refusal = (code: string) => ({ body: { code, detail: 'Recusado.' }, status: 404 })
  const groups = store[params.get('month')!]
  if (!groups) return refusal('unknown_statement')
  if (params.get('merchant') === 'Extinto') return refusal('unknown_merchant')
  if (params.get('category') === 'Extinta') return refusal('unknown_category')
  if (params.get('tag') === 'extinta') return refusal('unknown_tag')
  return { body: filtered(groups, params) }
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  store = { '2027-03': marchGroups(), '2027-02': [group(line('Armazém Sul', 4400, { month: '2027-02' }))] }
  override = () => undefined
  isHeld = false
  held = []
  requests = []
  vi.stubGlobal('fetch', (url: string) => {
    const { pathname: path, searchParams: params } = new URL(url, 'http://localhost')
    requests.push({ path, params })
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
  // What Radix's Select uses and jsdom lacks.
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
  // The routers in memory must not find what a browser one left.
  window.history.replaceState(null, '', '/')
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const settle = (ms = 0) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)))

const table = [
  {
    element: <AppLayout />,
    children: [
      { path: '/extrato', element: <StatementPage />, handle: { uploadLink: 'always' } },
      { path: '/categorias', element: <h1>Outra página</h1>, handle: { uploadLink: 'always' } },
    ],
  },
]

const open = (...entries: string[]) =>
  show(createMemoryRouter(table, { initialEntries: entries.length ? entries : ['/extrato'] }))

async function show(router: ReturnType<typeof createMemoryRouter>) {
  const queryClient = createQueryClient()
  render(
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </StrictMode>,
  )
  await settle()
  const go = (delta: number) => act(async () => router.navigate(delta))
  return { router, queryClient, go, url: () => decodeURIComponent(router.state.location.search) }
}

const field = () => screen.getByRole<HTMLInputElement>('textbox', { name: 'Buscar estabelecimento' })
const select = (name: string) => screen.getByRole('combobox', { name })
const button = (name: string | RegExp) => screen.getByRole('button', { name })
const status = () => screen.getByRole('status').textContent
const type = (text: string) => fireEvent.change(field(), { target: { value: text } })
const press = async (name: string | RegExp) => {
  button(name).focus()
  await act(async () => fireEvent.click(button(name)))
  await settle()
}
const names = () =>
  screen.getAllByRole('rowheader').map((cell) => cell.querySelector('span')!.textContent)
const row = (name: string) =>
  screen.getAllByRole('row').find((each) => each.textContent.includes(name))!
const strip = () => select('Fatura').closest<HTMLElement>('.border-foreground.bg-card.relative')!
const lists = () => requests.filter(({ path }) => path === '/api/transactions')

async function choose(name: string, option: string) {
  select(name).focus()
  fireEvent.keyDown(select(name), { key: 'Enter' })
  await act(async () => fireEvent.keyDown(screen.getByRole('option', { name: option }), { key: 'Enter' }))
  await settle(20)
}

async function comeBack() {
  await act(async () => {
    focusManager.setFocused(false)
    focusManager.setFocused(true)
  })
  await settle()
}

describe('fatura', () => {
  test('sem mês no endereço, mostra a mais nova, com o total e a contagem dela', async () => {
    const { url } = await open()

    expect(url()).toBe('')
    expect(select('Fatura').textContent).toBe('Fatura de março de 2027')
    expect(within(strip()).getByText('R$ 302,29')).toBeTruthy()
    expect(within(strip()).getByText('7 lançamentos')).toBeTruthy()
    expect(within(strip()).getByText('1 fora do total')).toBeTruthy()
    expect(document.title).toBe('Extrato · Finance')
    expect(screen.getByRole('main', { name: 'Extrato' })).toBeTruthy()
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Extrato')
  })

  test('mostra o IOF sob a compra, a parcela, as tags e o pagamento fora do total', async () => {
    await open()

    expect(screen.getAllByRole('columnheader').map((cell) => cell.textContent)).toEqual([
      'Data', 'Estabelecimento', 'Categoria', 'Tags', 'Valor em R$',
    ])
    const text = screen.getAllByRole('row').slice(1).map((each) =>
      [...each.children].map((cell) => cell.textContent).join('|'),
    )
    expect(text).toEqual([
      '|09/03|Quitanda do Porto|Mercado|feira|52,30',
      '|09/03|Editora Lumen|Educação|curso|80,00',
      '|IOF da compra de Editora Lumen|Mesma categoria da compra||2,80',
      '|Devolução do IOF da compra de Editora Lumen|Mesma categoria da compra||−2,80',
      '|09/03|Oficina TrilhoParcela 2 de 5|Escolher categoria|Adicionar|150,00',
      '|09/03|Quitanda da Vila|Escolher categoria|feira|19,99',
      '|09/03|Pagamento recebido|Fora do total||−900,00',
    ])
    // All of them, and one for each row but the IOF and the payment.
    expect(screen.getAllByRole('checkbox')).toHaveLength(5)
    expect(within(row('Pagamento recebido')).queryByRole('checkbox')).toBeNull()
  })

  test('trocar o mês muda o endereço, mantém os filtros e o foco', async () => {
    const { url, go } = await open('/extrato?busca=a')
    await choose('Fatura', 'Fatura de fevereiro de 2027')

    expect(url()).toBe('?mes=2027-02&busca=a')
    expect(within(strip()).getByText('R$ 44,00')).toBeTruthy()
    expect(names()).toEqual(['Armazém Sul'])
    expect(document.activeElement).toBe(select('Fatura'))
    await go(-1)
    await settle()
    expect(select('Fatura').textContent).toBe('Fatura de março de 2027')
  })

  test('enquanto o outro mês carrega, o total já é o dele e as linhas antigas saem', async () => {
    await open()
    isHeld = true
    await choose('Fatura', 'Fatura de fevereiro de 2027')

    expect(within(strip()).getByText('R$ 44,00')).toBeTruthy()
    expect(screen.queryByRole('table')).toBeNull()
    expect(screen.getByText('Carregando os lançamentos…')).toBeTruthy()
  })

  test.each(['2026-01', '2027-13', 'lixo', '2027-3'])('avisa que não há fatura em %s', async (month) => {
    const { url } = await open(`/extrato?mes=${month}`)

    expect(status()).toBe('Não há fatura importada neste mês')
    expect(lists()).toHaveLength(0)
    expect(screen.queryByRole('table')).toBeNull()
    await press('Ver a fatura mais recente')
    expect(url()).toBe('')
    expect(select('Fatura').textContent).toBe('Fatura de março de 2027')
    expect(document.activeElement).toBe(screen.getByRole('group', { name: 'Resultado' }))
  })

  test('sem nenhuma fatura, leva ao Upload', async () => {
    store = {}
    await open()

    expect(status()).toBe('Nenhuma fatura importada')
    const links = screen.getAllByRole('link', { name: 'Enviar fatura' })
    expect(links.map((link) => link.getAttribute('href'))).toEqual(['/enviar-fatura', '/enviar-fatura'])
    expect(screen.queryByRole('textbox')).toBeNull()
  })

  test('uma fatura sem lançamentos diz isso', async () => {
    store['2027-03'] = []
    await open()
    expect(screen.getByText('Esta fatura não tem lançamentos')).toBeTruthy()
  })
})

describe('filtros', () => {
  test.each([
    ['?busca=quitanda', ['Quitanda do Porto', 'Quitanda da Vila'], '2 de 7 lançamentos, somando R$ 72,29'],
    ['?categoria=Mercado', ['Quitanda do Porto'], '1 de 7 lançamentos, somando R$ 52,30'],
    ['?tag=feira', ['Quitanda do Porto', 'Quitanda da Vila'], '2 de 7 lançamentos, somando R$ 72,29'],
    ['?sem-categoria=1', ['Oficina Trilho', 'Quitanda da Vila'], '2 de 7 lançamentos, somando R$ 169,99'],
    ['?busca=quitanda&tag=feira&sem-categoria=1', ['Quitanda da Vila'], '1 de 7 lançamentos, somando R$ 19,99'],
    ['?busca=quitanda&tag=feira&categoria=Mercado', ['Quitanda do Porto'], '1 de 7 lançamentos, somando R$ 52,30'],
    ['?estabelecimento=Quitanda+da+Vila', ['Quitanda da Vila'], '1 de 7 lançamentos, somando R$ 19,99'],
    ['?estabelecimento=Editora+Lumen', ['Editora Lumen', 'IOF da compra de Editora Lumen', 'Devolução do IOF da compra de Editora Lumen'], '3 de 7 lançamentos, 2 deles IOF, somando R$ 80,00'],
    ['?busca=quitanda&estabelecimento=Quitanda+da+Vila&tag=feira', ['Quitanda da Vila'], '1 de 7 lançamentos, somando R$ 19,99'],
    ['?busca=pagamento', ['Pagamento recebido'], '1 de 7 lançamentos: 1 pagamento, que não entra na soma'],
  ])('pelo endereço: %s', async (query, expected, text) => {
    await open(`/extrato${query}`)

    expect(names()).toEqual(expected)
    expect(status()).toBe(text)
    // The strip is still the whole statement.
    expect(within(strip()).getByText('R$ 302,29')).toBeTruthy()
    expect(within(strip()).getByText('7 lançamentos')).toBeTruthy()
  })

  test('pela tela, combinados, e o voltar desfaz um de cada vez', async () => {
    const { url, go } = await open()
    await choose('Tag', 'feira')
    expect(url()).toBe('?tag=feira')
    expect(document.activeElement).toBe(select('Tag'))
    await choose('Categoria', 'Mercado')
    expect(url()).toBe('?categoria=Mercado&tag=feira')
    expect(names()).toEqual(['Quitanda do Porto'])
    // No transaction has a category and lacks one.
    await press('Só sem categoria')
    expect(url()).toBe('?tag=feira&sem-categoria=1')
    expect(names()).toEqual(['Quitanda da Vila'])
    await choose('Categoria', 'Outros')
    expect(url()).toBe('?categoria=Outros&tag=feira')

    for (const expected of ['?tag=feira&sem-categoria=1', '?categoria=Mercado&tag=feira', '?tag=feira', '']) {
      await go(-1)
      expect(url()).toBe(expected)
    }
    await settle()
    expect(names()).toHaveLength(7)
  })

  test('sem resultado, limpar os filtros volta à fatura e o foco vai para a busca', async () => {
    const { url } = await open('/extrato?mes=2027-03&busca=zzz&tag=feira')

    expect(status()).toBe('Nenhum lançamento com estes filtros.')
    expect(screen.queryByRole('table')).toBeNull()
    await press('Limpar filtros')
    expect(url()).toBe('?mes=2027-03')
    expect(field().value).toBe('')
    expect(document.activeElement).toBe(field())
    expect(names()).toHaveLength(7)
  })

  test.each([
    ['?categoria=Extinta&busca=a', 'Esta categoria não existe mais', 'Ver todas as categorias', 'Categoria', '?busca=a'],
    ['?tag=extinta', 'Esta tag não existe mais', 'Ver todas as tags', 'Tag', ''],
  ])('%s: avisa e tira só esse filtro', async (query, text, action, name, after) => {
    const { url } = await open(`/extrato${query}`)

    expect(status()).toBe(text)
    expect(within(strip()).getByText('R$ 302,29')).toBeTruthy()
    await press(action)
    expect(url()).toBe(after)
    expect(document.activeElement).toBe(select(name))
    expect(screen.getByRole('table')).toBeTruthy()
  })

  test('o estabelecimento do endereço aparece por inteiro e pode ser tirado', async () => {
    const { url } = await open('/extrato?mes=2027-03&estabelecimento=Quitanda+da+Vila&sem-categoria=1')

    const filter = screen.getByText('Quitanda da Vila', { selector: 'strong' })
    expect(filter.closest('p')!.textContent).toBe('Estabelecimento: Quitanda da Vila')
    // The number would be the whole statement's.
    expect(button('Só sem categoria')).toBeTruthy()
    await press('Remover filtro de estabelecimento')
    expect(url()).toBe('?mes=2027-03&sem-categoria=1')
    expect(names()).toEqual(['Oficina Trilho', 'Quitanda da Vila'])
    expect(document.activeElement).toBe(field())
    expect(screen.queryByRole('button', { name: 'Remover filtro de estabelecimento' })).toBeNull()
  })

  test('outros filtros o mantêm, e "Limpar filtros" o tira', async () => {
    const { url } = await open('/extrato?estabelecimento=Quitanda+da+Vila')
    await choose('Tag', 'feira')
    expect(url()).toBe('?estabelecimento=Quitanda+da+Vila&tag=feira')
    await press('Limpar filtros')
    expect(url()).toBe('')
    expect(names()).toHaveLength(7)
  })

  test('um estabelecimento que não existe: avisa e tira só esse filtro', async () => {
    const { url } = await open('/extrato?estabelecimento=Extinto&tag=feira')
    expect(status()).toBe('Este estabelecimento não está nas faturas importadas')
    await press('Ver todos os estabelecimentos')
    expect(url()).toBe('?tag=feira')
    expect(document.activeElement).toBe(field())
    expect(names()).toEqual(['Quitanda do Porto', 'Quitanda da Vila'])
  })

  test('a categoria do endereço com outra grafia não passa pela do menu', async () => {
    override = (path, params) =>
      path === '/api/transactions' && params.get('category') === 'mercado'
        ? { body: { code: 'unknown_category', detail: 'Recusado.' }, status: 404 }
        : undefined
    const { url } = await open('/extrato?categoria=mercado')
    expect(status()).toBe('Esta categoria não existe mais')
    expect(select('Categoria').textContent).toBe('mercado')
    await choose('Categoria', 'Mercado')
    expect(url()).toBe('?categoria=Mercado')
    expect(names()).toEqual(['Quitanda do Porto'])
  })

  test('a tag do endereço com outra grafia é a do menu', async () => {
    override = (path) => (path === '/api/transactions' ? { body: filtered(store['2027-03'], new URLSearchParams({ tag: 'feira' })) } : undefined)
    await open('/extrato?tag=FEIRA')
    expect(select('Tag').textContent).toBe('feira')
  })

  test('uma linha que não combina aparece marcada e não entra na conta', async () => {
    store['2027-03'][1].iofs[0].category = null
    await open('/extrato?sem-categoria=1&busca=lumen')

    expect(status()).toBe('1 de 7 lançamentos, 1 deles IOF, somando R$ 2,80')
    expect(row('80,00').textContent).toContain('fora do filtro')
    expect(row('IOF da compra').textContent).not.toContain('fora do filtro')
    expect(row('IOF da compra').textContent).toContain('Sem categoria')
    expect(row('Devolução').textContent).toContain('fora do filtro')
    expect(screen.getByText('Mostrando 1 de 1 lançamento filtrado')).toBeTruthy()
  })

  test('um IOF com outra categoria mostra a dele', async () => {
    store['2027-03'][1].iofs[0].category = 'Outros'
    await open()
    expect(row('IOF da compra').textContent).toContain('Outros')
  })
})

describe('botão dos sem categoria', () => {
  test('diz quantos faltam, liga e desliga', async () => {
    const { url } = await open()
    expect(button('Só os 2 sem categoria').getAttribute('aria-pressed')).toBe('false')
    await press('Só os 2 sem categoria')
    expect(url()).toBe('?sem-categoria=1')
    expect(button('Só os 2 sem categoria').getAttribute('aria-pressed')).toBe('true')
    expect(document.activeElement).toBe(button('Só os 2 sem categoria'))
    await press('Só os 2 sem categoria')
    expect(url()).toBe('')
  })

  test.each([['?busca=a'], ['?tag=feira'], ['?categoria=Outros']])(
    'com %s, não diz um número que seria de outra coisa',
    async (query) => {
      await open(`/extrato${query}`)
      expect(button(/sem categoria/).textContent).toBe('Só sem categoria')
    },
  )

  test('uma busca em branco não conta como filtro', async () => {
    await open('/extrato?busca=%20%20')
    expect(button('Só os 2 sem categoria')).toBeTruthy()
    expect(status()).toBe('7 lançamentos')
    expect(screen.queryByRole('button', { name: 'Limpar filtros' })).toBeNull()
    expect(lists()[0].params.has('search')).toBe(false)
  })

  test('conta um no singular', async () => {
    store['2027-03'].splice(2, 1)
    await open()
    expect(button('Só 1 sem categoria')).toBeTruthy()
  })

  test('sem nada a categorizar, some; ligado pelo endereço, dá para desligar', async () => {
    await open('/extrato?mes=2027-02&sem-categoria=1')
    expect(status()).toBe('Nenhum lançamento com estes filtros.')
    await press('Só sem categoria')

    expect(screen.queryByRole('button', { name: /sem categoria/ })).toBeNull()
    expect(screen.getByText('Tudo categorizado')).toBeTruthy()
    expect(document.activeElement).toBe(screen.getByRole('group', { name: 'Resultado' }))
  })
})

describe('busca', () => {
  test('digitar faz um pedido e uma entrada no histórico', async () => {
    const { url, go } = await open()
    field().focus()
    const before = lists().length
    for (const text of ['q', 'qu', 'qui']) {
      type(text)
      await settle(100)
    }
    expect(url()).toBe('')
    expect(lists()).toHaveLength(before)
    await settle(300)
    expect(url()).toBe('?busca=qui')
    type('quitanda ')
    await settle(300)
    expect(url()).toBe('?busca=quitanda')
    // The space is the start of the next word.
    expect(field().value).toBe('quitanda ')
    expect(lists().slice(before).map(({ params }) => params.get('search'))).toEqual(['qui', 'quitanda'])

    await go(-1)
    expect(url()).toBe('')
    expect(field().value).toBe('')
    await go(1)
    expect(field().value).toBe('quitanda')
  })

  test('depois de voltar, digitar de novo cria outra entrada', async () => {
    const { url, go } = await open()
    field().focus()
    type('lumen')
    await settle(300)
    await go(-1)
    type('vila')
    await settle(300)
    expect(url()).toBe('?busca=vila')
    await go(-1)
    expect(url()).toBe('')
    await settle(1000)
    expect(url()).toBe('')
    expect(field().value).toBe('')
  })

  test('avançar não leva o texto digitado depois de voltar', async () => {
    const { url, go } = await open()
    field().focus()
    type('lumen')
    await settle(300)
    await go(-1)
    type('vila')
    await settle(100)
    await go(1)
    await settle(1000)
    expect(url()).toBe('?busca=lumen')
    expect(field().value).toBe('lumen')
  })

  test('nem o campo que ficou vazio apaga a busca para a qual se avança', async () => {
    const { url, go } = await open()
    field().focus()
    type('lumen')
    await settle(300)
    await go(-1)
    type('v')
    await settle(100)
    type('')
    await settle(5000)
    await go(1)
    await settle(1000)
    expect(url()).toBe('?busca=lumen')
    expect(field().value).toBe('lumen')
  })

  test('uma nova visita ao campo cria outra entrada', async () => {
    const { url, go } = await open()
    field().focus()
    type('lumen')
    await settle(300)
    field().blur()
    field().focus()
    type('vila')
    await settle(300)
    await go(-1)
    expect(url()).toBe('?busca=lumen')
    expect(field().value).toBe('lumen')
  })

  test('Enter não espera', async () => {
    const { url } = await open()
    type('vila')
    await act(async () => fireEvent.keyDown(field(), { key: 'Enter' }))
    expect(url()).toBe('?busca=vila')
  })

  test('o texto ainda não aplicado vai junto com outro filtro, em uma entrada só', async () => {
    const { url, go } = await open()
    type('vila')
    await choose('Tag', 'feira')
    expect(url()).toBe('?busca=vila&tag=feira')
    await settle(1000)
    await go(-1)
    expect(url()).toBe('')
  })

  test('o texto pendente não vale para o endereço ao qual se voltou', async () => {
    const { url, go } = await open('/extrato?busca=lumen', '/extrato?tag=feira')
    type('vila')
    await go(-1)
    await settle(1000)
    expect(url()).toBe('?busca=lumen')
    expect(field().value).toBe('lumen')
    await go(1)
    await settle(1000)
    expect(url()).toBe('?tag=feira')
    expect(field().value).toBe('')
  })

  test('nem depois de sair da página', async () => {
    const { router } = await open()
    type('vila')
    await act(async () => router.navigate('/categorias'))
    await settle(1000)
    expect(router.state.location).toMatchObject({ pathname: '/categorias', search: '' })
  })

  // The address changes before React renders the page for it. In these, the time
  // of the pending search comes exactly in between.
  describe('o texto pendente, com o endereço já trocado e a tela ainda não', () => {
    async function openInBrowser() {
      window.history.replaceState(null, '', '/extrato')
      const router = createBrowserRouter(table)
      await show(router)
      field().focus()
      type('lumen')
      await settle(300)
      expect(window.location.search).toBe('?busca=lumen')
      type('vila')
      return router
    }

    test('não traz de volta quem saiu da página', async () => {
      const router = await openInBrowser()
      void router.navigate('/categorias')
      for (let turn = 0; turn < 50; turn++) await Promise.resolve()
      expect(window.location.pathname).toBe('/categorias')
      expect(field()).toBeTruthy()
      vi.advanceTimersByTime(300)

      await settle(1000)
      expect(window.location.pathname + window.location.search).toBe('/categorias')
      router.dispose()
    })

    test('não vale para a entrada à qual o navegador voltou', async () => {
      const router = await openInBrowser()
      const changed = new Promise<void>((resolve) => {
        const onChange = () => {
          expect(window.location.search).toBe('')
          vi.advanceTimersByTime(300)
          resolve()
        }
        // Before the page hears of it.
        window.addEventListener('popstate', onChange, { capture: true, once: true })
      })
      await act(async () => {
        window.history.back()
        await changed
      })

      await settle(1000)
      expect(window.location.search).toBe('')
      expect(field().value).toBe('')
      router.dispose()
    })
  })

  test('uma resposta atrasada não substitui a mais nova', async () => {
    await open()
    isHeld = true
    type('quitanda')
    await settle(300)
    await held.shift()!.release()
    const late = held.shift()!
    type('lumen')
    await settle(300)
    await held.shift()!.release()
    await held.shift()!.release()
    expect(names()[0]).toBe('Editora Lumen')
    await late.release()
    await settle()
    expect(names()[0]).toBe('Editora Lumen')
    expect(status()).toBe('3 de 7 lançamentos, 2 deles IOF, somando R$ 80,00')
  })

  test('enquanto filtra, o resultado anterior não passa pelo novo', async () => {
    await open('/extrato?tag=feira')
    isHeld = true
    await choose('Categoria', 'Mercado')
    expect(status()).toBe('Filtrando…')
    expect(screen.getByRole('table').closest('[aria-busy="true"]')).toBeTruthy()
    await press('Limpar filtros')
    expect(screen.getByText('Mostrando 2 de 2 lançamentos filtrados')).toBeTruthy()
  })
})

describe('mostrar mais', () => {
  const many = (size: number) =>
    Array.from({ length: size }, (_, index) => group(line(`Loja ${index + 1}`, 100)))

  test('mostra 50 por vez, sem cortar o grupo, e leva o foco à primeira linha nova', async () => {
    store['2027-03'] = many(120)
    store['2027-03'][49].iofs.push(line('IOF', 3, { type: 'iof' }), line('IOF', -3, { type: 'iof_refund' }))
    await open()

    expect(names()).toHaveLength(52)
    expect(screen.getByText('Mostrando 52 de 122 lançamentos')).toBeTruthy()
    // The whole statement, not the visible part.
    expect(within(strip()).getByText('R$ 120,00')).toBeTruthy()
    await press('Mostrar mais')
    expect(document.activeElement).toBe(row('Loja 51'))
    expect(screen.getByText('Mostrando 102 de 122 lançamentos')).toBeTruthy()
    await comeBack()
    expect(names()).toHaveLength(102)
    await press('Mostrar mais')
    expect(document.activeElement).toBe(row('Loja 101'))
    expect(screen.queryByRole('button', { name: 'Mostrar mais' })).toBeNull()
    expect(screen.getByText('Mostrando 122 de 122 lançamentos')).toBeTruthy()
  })

  test('não aparece quando tudo cabe', async () => {
    store['2027-03'] = many(50)
    await open()
    expect(screen.queryByRole('button', { name: 'Mostrar mais' })).toBeNull()
  })

  test('com filtros, conta só o que combina, e outro filtro recomeça', async () => {
    store['2027-03'] = many(60)
    store['2027-03'][0].iofs.push(line('IOF', 3, { type: 'iof', category: null }))
    const { url } = await open('/extrato?categoria=Outros')
    expect(screen.getByText('Mostrando 50 de 60 lançamentos filtrados')).toBeTruthy()
    expect(status()).toBe('60 de 61 lançamentos, somando R$ 60,00')
    await press('Mostrar mais')
    await press('Limpar filtros')
    expect(url()).toBe('')
    expect(screen.getByText('Mostrando 51 de 61 lançamentos')).toBeTruthy()
  })
})

describe('erros e atualização', () => {
  test('sem resposta, dá para tentar de novo', async () => {
    override = () => 'down'
    await open()
    await settle(2000)
    expect(screen.getByRole('alert').textContent).toContain('Não foi possível falar com o aplicativo')
    override = () => undefined
    await press('Tentar de novo')
    expect(screen.queryByRole('alert')).toBeNull()
    expect(names()).toHaveLength(7)
    expect(document.activeElement).toBe(screen.getByRole('group', { name: 'Resultado' }))
  })

  test('mostra a recusa da API sem insistir', async () => {
    override = (path) =>
      path === '/api/transactions' ? { body: { code: 'database_busy', detail: 'O banco está ocupado.' }, status: 503 } : undefined
    await open()
    expect(screen.getByRole('alert').textContent).toContain('O banco está ocupado.')
    const asked = lists().length
    await settle(3000)
    expect(lists()).toHaveLength(asked)
  })

  test('se a atualização falha, os dados ficam, com aviso', async () => {
    await open()
    override = () => 'down'
    await comeBack()
    await settle(2000)
    expect(screen.getByRole('alert').textContent).toContain('Os dados podem estar desatualizados.')
    expect(names()).toHaveLength(7)
  })

  test('voltar à aba atualiza total e linhas juntos, sem mexer no foco nem fechar o menu', async () => {
    await open()
    select('Categoria').focus()
    fireEvent.keyDown(select('Categoria'), { key: 'Enter' })
    await settle(20)
    const focused = document.activeElement
    expect(focused!.getAttribute('role')).toBe('option')
    vi.mocked(window.scrollTo).mockClear()
    store['2027-03'] = [group(line('Livraria Nova', 700))]
    await comeBack()

    expect(screen.getByRole('listbox')).toBeTruthy()
    expect(document.activeElement).toBe(focused)
    expect(document.body.textContent).toContain('R$ 7,00')
    expect(document.body.textContent).toContain('Livraria Nova')
    expect(document.body.textContent).not.toContain('R$ 302,29')
    expect(window.scrollTo).not.toHaveBeenCalled()
  })

  test('o foco no campo e o texto digitado ficam quando as linhas são trocadas', async () => {
    await open()
    field().focus()
    store['2027-03'] = [group(line('Livraria Nova', 700))]
    await comeBack()
    expect(names()).toEqual(['Livraria Nova'])
    expect(document.activeElement).toBe(field())
  })

  test('se a fatura muda entre as duas respostas, lê as duas de novo', async () => {
    const old = store['2027-03']
    // Twice, because StrictMode mounts the page twice.
    let reads = 0
    override = (path) =>
      path === '/api/statements' && reads++ < 2 ? { body: [summary('2027-03', old)] } : undefined
    store['2027-03'] = [group(line('Livraria Nova', 700))]
    await open()

    expect(within(strip()).getByText('R$ 7,00')).toBeTruthy()
    expect(names()).toEqual(['Livraria Nova'])
  })

  test('se só a contagem não bate, também lê as duas de novo', async () => {
    const [first] = store['2027-03']
    const refund = group(line('Quitanda do Porto', -first.amount_cents), line('IOF', 0, { type: 'iof' }))
    store['2027-03'] = [first, refund]
    const old = summary('2027-03', [group(line('Livraria Nova', 0))])
    expect(old.total_cents).toBe(summary('2027-03', store['2027-03']).total_cents)
    let reads = 0
    override = (path) => (path === '/api/statements' && reads++ < 2 ? { body: [old] } : undefined)
    await open()

    expect(within(strip()).getByText('3 lançamentos')).toBeTruthy()
    expect(names()).toHaveLength(3)
  })

  test('se o mês some entre as duas respostas, diz que não há fatura', async () => {
    let reads = 0
    const old = { body: [summary('2027-04', marchGroups()), summary('2027-03', store['2027-03'])] }
    override = (path) => (path === '/api/statements' && reads++ < 2 ? old : undefined)
    await open('/extrato?mes=2027-04')
    expect(status()).toBe('Não há fatura importada neste mês')
  })

  test('se as respostas nunca concordam, não mostra nenhuma das duas', async () => {
    const other = { ...summary('2027-03', store['2027-03']), total_cents: 1 }
    override = (path) => (path === '/api/statements' ? { body: [other] } : undefined)
    await open()
    expect(screen.getByRole('alert').textContent).toContain('A fatura mudou durante a leitura.')
    expect(screen.queryByRole('table')).toBeNull()
    expect(screen.queryByText('R$ 0,01')).toBeNull()
    const asked = lists().length
    await settle(3000)
    expect(lists()).toHaveLength(asked)
  })

  test('uma fatura importada em outra aba aparece ao voltar', async () => {
    await open('/extrato?mes=2027-04')
    expect(status()).toBe('Não há fatura importada neste mês')
    store['2027-04'] = [group(line('Livraria Nova', 700))]
    await comeBack()
    expect(names()).toEqual(['Livraria Nova'])
  })

  test('os dados em cache são conferidos ao voltar à página', async () => {
    const { router } = await open()
    await act(async () => router.navigate('/categorias'))
    store['2027-03'] = [group(line('Livraria Nova', 700))]
    await act(async () => router.navigate('/extrato'))
    await waitFor(() => expect(names()).toEqual(['Livraria Nova']))
  })
})
