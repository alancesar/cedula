import { focusManager, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, createEvent, fireEvent, render, screen, within } from '@testing-library/react'
import { StrictMode } from 'react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { AppLayout } from '@/components/AppLayout'
import { createQueryClient } from '@/lib/query-client'
import type { Group } from '@/lib/transactions-api'
import { StatementPage } from './StatementPage'
import { filtered, group, line, summary } from './statement-fakes'

// An invented API that also saves, with the rules of the real one that these tests
// need. The real one is checked against the page in a browser.

type Edit = { refs: string[]; category?: string | null; add?: string[]; remove?: string[] }
type Failure = 'lost' | 'lost-after-saving' | { code: string; detail: string; status: number }

let store: Record<string, Group[]>
let writes: Edit[]
/** One for each write to come; undefined works. */
let failures: (Failure | undefined)[]
let isDown: boolean
let hasNoCategories: boolean
/** While true, writes wait for `release`. */
let isHeld: boolean
let held: (() => Promise<void>)[]
/** While set, the list is not read again; everything else still is. */
let slowList: Promise<void> | null

const all = () => Object.keys(store).sort().reverse().flatMap((month) => store[month])
const find = (name: string, month = '2027-03') =>
  store[month].find(({ description }) => description === name)!
const stale = { code: 'stale_transactions', detail: 'Os lançamentos mudaram.', status: 409 }

function save({ refs, category, add = [], remove = [] }: Edit): Response {
  const chosen = refs.map((ref) => all().find((each) => each.ref === ref))
  if (!chosen.every((each) => each !== undefined)) return refusal(stale)
  if (category === undefined) {
    for (const each of chosen) {
      each.tags = [...each.tags.filter((tag) => !remove.includes(tag)), ...add]
      for (const iof of each.iofs) iof.tags = iof.tags.filter((tag) => !remove.includes(tag))
    }
    return Response.json({ changed_count: refs.length })
  }
  for (const each of chosen) {
    each.category = category
    for (const iof of each.iofs) iof.category = category
  }
  const merchants = new Set(chosen.map(({ merchant }) => merchant))
  const older = all().filter(
    (each) =>
      each.merchant !== null &&
      merchants.has(each.merchant) &&
      !refs.includes(each.ref) &&
      each.category !== category,
  )
  return Response.json({
    changed_count: refs.length,
    older: {
      uncategorized: older.filter((each) => each.category === null).map(({ ref }) => ref),
      other_category: older.filter((each) => each.category !== null).map(({ ref }) => ref),
    },
  })
}

const refusal = ({ code, detail, status }: Exclude<Failure, string>) =>
  Response.json({ code, detail }, { status })

function read(path: string, params: URLSearchParams): unknown {
  if (path === '/api/statements') {
    return Object.keys(store).sort().reverse().map((month) => summary(month, store[month]))
  }
  if (path === '/api/categories') {
    if (hasNoCategories) return []
    return ['Educação', 'Mercado', 'Outros', 'Saúde e beleza'].map((name) => ({ name }))
  }
  if (path === '/api/tags') {
    const used = all().flatMap((each) => [each, ...each.iofs]).flatMap(({ tags }) => tags)
    return [...new Set(used)].sort().map((name) => ({ name }))
  }
  const month = params.get('month')
  return structuredClone(filtered(month ? store[month] : all(), params))
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  store = {
    '2027-03': [
      group(line('Quitanda do Porto', 5230, { category: 'Mercado', tags: ['feira'] })),
      group(
        line('Editora Lumen', 8000, { category: 'Educação', tags: ['curso'] }),
        line('IOF', 310, { type: 'iof', merchant: null, category: 'Educação' }),
      ),
      group(line('Oficina Trilho', 15000, { category: null })),
      group(line('Quitanda da Vila', 1999, { category: null })),
      group(line('IOF de compra antiga', 120, { type: 'iof', merchant: null, category: null })),
      group(line('Pagamento recebido', -90000, { type: 'payment', merchant: null, category: null })),
    ],
    '2027-02': [group(line('Armazém Sul', 4400, { month: '2027-02' }))],
  }
  writes = []
  failures = []
  isDown = false
  hasNoCategories = false
  isHeld = false
  held = []
  slowList = null
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    const { pathname: path, searchParams: params } = new URL(url, 'http://localhost')
    if ((init.method ?? 'GET') === 'GET') {
      if (isDown) throw new TypeError('Failed to fetch')
      if (path === '/api/statements') await slowList
      return Response.json(read(path, params))
    }
    const edit = JSON.parse(init.body as string) as Edit
    writes.push(edit)
    if (isHeld) {
      await new Promise<void>((resolve) => {
        held.push(async () => {
          await act(async () => resolve())
          await settle()
        })
      })
    }
    const failure = failures.shift()
    if (typeof failure === 'object') return refusal(failure)
    if (failure === 'lost') throw new TypeError('Failed to fetch')
    const answer = save(edit)
    if (failure === 'lost-after-saving') throw new TypeError('Failed to fetch')
    return answer
  })
  vi.stubGlobal('scrollTo', vi.fn())
  vi.stubGlobal('scrollBy', vi.fn())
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

const settle = (ms = 20) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)))

async function open(entry = '/extrato') {
  const router = createMemoryRouter(
    [
      {
        element: <AppLayout />,
        children: [
          { path: '/extrato', element: <StatementPage />, handle: { uploadLink: 'always' } },
          { path: '/categorias', element: <h1>Outra página</h1>, handle: { uploadLink: 'always' } },
        ],
      },
    ],
    { initialEntries: ['/categorias', entry] },
  )
  const queryClient = createQueryClient()
  render(
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </StrictMode>,
  )
  await settle()
  return { router, queryClient, url: () => decodeURIComponent(router.state.location.search) }
}

const button = (name: string | RegExp) => screen.getByRole('button', { name })
const names = () =>
  screen.getAllByRole('rowheader').map((cell) => cell.querySelector('span')!.textContent)
const box = (name: string) => screen.getByRole('checkbox', { name: new RegExp(`^Selecionar ${name}`) })
const everyBox = () => screen.getByRole('checkbox', { name: 'Selecionar os lançamentos na tela' })
const alert = () => screen.getByRole('alert').textContent
const text = () => document.body.textContent
const question = () => screen.queryByRole('dialog', { name: /^Mudar também/ })
const isQuestion = () => question() !== null

const press = async (element: Element) => {
  await act(async () => {
    ;(element as HTMLElement).focus()
    fireEvent.click(element)
  })
  await settle()
}
const key = async (name: string, options: { repeat?: boolean } = {}) => {
  const target = document.activeElement!
  const event = createEvent.keyDown(target, { key: name, ...options })
  await act(async () => void fireEvent(target, event))
  // Browsers click a button with Enter; jsdom does not.
  if (name === 'Enter' && target.tagName === 'BUTTON' && !event.defaultPrevented) {
    await act(async () => void fireEvent.click(target))
  }
  await settle()
}
const search = async (value: string) => {
  await act(async () => void fireEvent.change(document.activeElement!, { target: { value } }))
  await settle()
}
/** All by keyboard, from the control that opens the menu. */
async function pick(opener: Element, typed: string) {
  ;(opener as HTMLElement).focus()
  await key('Enter')
  await search(typed)
  await key('Enter')
}
const categorize = (name: string, typed: string) =>
  pick(button(new RegExp(`(Escolher categoria|, categoria) de ${name}$`)), typed)
const tagsOf = (name: string) => button(new RegExp(`(^Adicionar tag a|: tags de) ${name}$`))
/** Past the time in which a key could be meant for what was there before. */
const readQuestion = () => settle(500)

const more = (name: string, category: string | null, month = '2027-03') =>
  group(line(name, 1000, { category, month }))

describe('categoria na linha', () => {
  test('um pedido por escolha; a linha espera a resposta e a contagem acompanha', async () => {
    await open()
    isHeld = true
    await categorize('Oficina Trilho', 'merc')

    expect(writes).toEqual([{ refs: [find('Oficina Trilho').ref], category: 'Mercado' }])
    expect(button('Salvando… Oficina Trilho').textContent).toBe('Salvando…')
    expect(text()).not.toContain('Oficina Trilho: Mercado.')
    await held.shift()!()

    expect(button('Mercado, categoria de Oficina Trilho')).toBe(document.activeElement)
    expect(text()).toContain('Oficina Trilho: Mercado. Faltam 2 sem categoria em toda a fatura.')
    expect(button('Só os 2 sem categoria')).toBeTruthy()
    expect(writes).toHaveLength(1)
  })

  test('a busca ignora acentos, e nada é escolhido quando nada combina', async () => {
    await open()
    await categorize('Oficina Trilho', 'xyz')
    expect(screen.getByText('Nenhuma categoria com esse nome')).toBeTruthy()
    expect(writes).toHaveLength(0)
    await search('saude')
    await key('Enter')
    expect(writes[0].category).toBe('Saúde e beleza')
  })

  test('escolher a categoria atual corrige o IOF que tem outra', async () => {
    find('Editora Lumen').iofs[0].category = 'Outros'
    await open()
    expect(text()).toContain('Outros, diferente da compra')
    await press(button('Educação, categoria de Editora Lumen'))
    await press(screen.getByRole('option', { name: 'Educação (atual, corrige o IOF)' }))

    expect(writes).toEqual([{ refs: [find('Editora Lumen').ref], category: 'Educação' }])
    expect(text()).toContain('Mesma categoria da compra')
  })

  test('remover diz que a lembrança também some', async () => {
    await open()
    await press(button('Mercado, categoria de Quitanda do Porto'))
    await press(screen.getByRole('option', { name: 'Remover categoria' }))
    expect(writes).toEqual([{ refs: [find('Quitanda do Porto').ref], category: null }])
    expect(text()).toContain('O aplicativo não lembra mais uma categoria para Quitanda do Porto.')
  })

  test('sem a lista de categorias, Enter não remove a que existe', async () => {
    hasNoCategories = true
    await open()
    await press(box('Quitanda do Porto'))
    await press(box('Oficina Trilho'))
    button('Definir categoria').focus()
    await key('Enter')
    await key('Enter')
    expect(writes).toHaveLength(0)
  })

  test('se a lista fica desatualizada com o menu aberto, a escolha não some calada', async () => {
    await open()
    button('Escolher categoria de Oficina Trilho').focus()
    await key('Enter')
    isDown = true
    await act(async () => {
      focusManager.setFocused(false)
      focusManager.setFocused(true)
    })
    await settle(3000)
    await search('merc')
    await key('Enter')
    expect(writes).toHaveLength(0)
    expect(screen.getByRole('listbox')).toBeTruthy()
    expect(text()).toContain('Atualize a lista antes de escolher.')
  })

  test('o IOF de uma compra não tem controle; o que está sem compra tem', async () => {
    await open()
    const rows = screen.getAllByRole('row')
    const iof = rows.find((each) => each.textContent.includes('IOF da compra'))!
    expect(within(iof).queryAllByRole('button')).toHaveLength(0)
    await categorize('IOF de compra antiga', 'outros')
    expect(writes).toEqual([{ refs: [find('IOF de compra antiga').ref], category: 'Outros' }])
    expect(isQuestion()).toBe(false)
  })

  test('uma tecla segurada não abre o menu de novo nem escolhe', async () => {
    await open()
    button('Escolher categoria de Oficina Trilho').focus()
    await key('Enter', { repeat: true })
    expect(screen.queryByRole('listbox')).toBeNull()
    await key('Enter')
    await key('Enter', { repeat: true })
    expect(writes).toHaveLength(0)
  })
})

describe('zerar os sem categoria', () => {
  test('só com o teclado, o foco vai de linha em linha até a mensagem final', async () => {
    const { url } = await open('/extrato?sem-categoria=1')
    expect(names()).toEqual(['Oficina Trilho', 'Quitanda da Vila', 'IOF de compra antiga'])
    button('Escolher categoria de Oficina Trilho').focus()
    await pick(document.activeElement!, 'out')
    expect(document.activeElement).toBe(button('Escolher categoria de Quitanda da Vila'))
    await pick(document.activeElement!, 'merc')
    expect(document.activeElement).toBe(button('Escolher categoria de IOF de compra antiga'))
    await pick(document.activeElement!, 'out')

    expect(screen.getByText('Tudo categorizado nesta fatura')).toBeTruthy()
    expect(document.activeElement).toBe(button('Ver a fatura inteira'))
    await key('Enter')
    expect(url()).toBe('')
    expect(names()).toHaveLength(7)
  })

  test('depois da última linha, o foco vai para a anterior', async () => {
    await open('/extrato?sem-categoria=1')
    await categorize('IOF de compra antiga', 'out')
    expect(document.activeElement).toBe(button('Escolher categoria de Quitanda da Vila'))
  })

  test.each([
    ['?categoria=Mercado', 'Mercado, categoria de Quitanda do Porto', 'outros'],
    ['?tag=feira', 'feira: tags de Quitanda do Porto', 'feira'],
  ])('com %s, a linha que deixa de combinar também passa o foco', async (query, control, typed) => {
    find('Quitanda da Vila').category = 'Mercado'
    find('Quitanda da Vila').tags = ['feira']
    await open(`/extrato${query}`)
    await pick(button(control), typed)
    expect(names()).toEqual(['Quitanda da Vila'])
    expect(document.activeElement).toBe(button(control.replace('do Porto', 'da Vila')))
    expect(text()).toContain('Quitanda do Porto: ')
  })
})

describe('os outros do estabelecimento', () => {
  beforeEach(() => {
    store['2027-03'].push(more('Oficina Trilho', null), more('Oficina Trilho', 'Outros'))
    store['2027-02'].push(
      more('Oficina Trilho', null, '2027-02'),
      more('Oficina Trilho', 'Educação', '2027-02'),
      more('Oficina Trilho', 'Mercado', '2027-02'),
    )
  })
  const others = () =>
    all().filter((each) => each.description === 'Oficina Trilho').map(({ category }) => category)
  const first = () => screen.getAllByRole('button', { name: 'Escolher categoria de Oficina Trilho' })[0]

  test('diz quantos, onde e o que têm, e sem nada marcado Enter não muda nada', async () => {
    await open()
    await pick(first(), 'merc')
    await readQuestion()

    const content = question()!.textContent
    expect(content).toContain('Mudar também os outros de Oficina Trilho?')
    expect(content).toContain('2 sem categoria passam para Mercado')
    expect(content).toContain('1 nesta fatura e 1 em fevereiro de 2027')
    expect(content).toContain('2 com outra categoria trocam para Mercado')
    expect(content).toContain('Hoje: 1 em Outros e 1 em Educação')
    expect(content).toContain('Sem nada marcado, Enter e Esc deixam como estão.')
    expect(button('Mudar os marcados').getAttribute('aria-disabled')).toBe('true')
    await press(button('Mudar os marcados'))
    expect(isQuestion()).toBe(true)
    screen.getByRole('checkbox', { name: /^2 sem categoria/ }).focus()
    await key('Enter')

    expect(isQuestion()).toBe(false)
    expect(writes).toHaveLength(1)
    expect(others()).toEqual(['Mercado', null, 'Outros', null, 'Educação', 'Mercado'])
    expect(document.activeElement).toBe(
      screen.getAllByRole('button', { name: 'Mercado, categoria de Oficina Trilho' })[0],
    )
  })

  test.each([
    [/^2 sem categoria/, ['Mercado', 'Mercado', 'Outros', 'Mercado', 'Educação', 'Mercado']],
    [/^2 com outra/, ['Mercado', null, 'Mercado', null, 'Mercado', 'Mercado']],
  ])('marcar %s muda exatamente esses, e não pergunta de novo', async (name, expected) => {
    await open()
    const before = all().map((each) => [each.ref, each.category])
    await pick(first(), 'merc')
    await readQuestion()
    await press(screen.getByRole('checkbox', { name }))
    expect(question()!.textContent).toContain('Enter muda 2 lançamentos.')
    screen.getByRole('checkbox', { name }).focus()
    await key('Enter')

    expect(others()).toEqual(expected)
    expect(writes).toHaveLength(2)
    const changed = all().filter((each, index) => each.category !== before[index][1])
    expect([...writes[0].refs, ...writes[1].refs].sort()).toEqual(changed.map(({ ref }) => ref).sort())
    expect(isQuestion()).toBe(false)
    expect(text()).toContain('Os outros também: 2 lançamentos: Mercado.')
  })

  test('um clique duplo no botão envia um pedido só', async () => {
    await open()
    await pick(first(), 'merc')
    await readQuestion()
    await press(screen.getByRole('checkbox', { name: /^2 sem/ }))
    const confirm = button('Mudar 2 lançamentos')
    await act(async () => {
      fireEvent.click(confirm)
      fireEvent.click(confirm)
    })
    await settle()
    expect(writes).toHaveLength(2)
  })

  test('uma tecla que era para outra coisa não responde', async () => {
    await open()
    await pick(first(), 'merc')
    expect(isQuestion()).toBe(true)
    for (const name of ['Enter', 'Escape']) await key(name)
    await settle(600)
    screen.getByRole('checkbox', { name: /^2 sem/ }).focus()
    await key('Enter', { repeat: true })
    await key('Escape', { repeat: true })
    expect(isQuestion()).toBe(true)
    await key('Escape')
    expect(isQuestion()).toBe(false)
    expect(writes).toHaveLength(1)
  })

  test('aparece com a resposta, antes de o foco ir para a próxima linha', async () => {
    await open('/extrato?sem-categoria=1')
    isHeld = true
    await pick(first(), 'merc')
    const opener = document.activeElement
    expect(opener).toBe(button('Salvando… Oficina Trilho'))
    await held.shift()!()
    expect(question()!.contains(document.activeElement)).toBe(true)
    await readQuestion()
    await key('Escape')
    expect(document.activeElement).toBe(button('Escolher categoria de Quitanda da Vila'))
  })

  test('espera quem já está em outro menu, e não inclui a linha escolhida nele', async () => {
    await open()
    isHeld = true
    const [one, two] = screen.getAllByRole('button', { name: 'Escolher categoria de Oficina Trilho' })
    await pick(one, 'merc')
    two.focus()
    await key('Enter')
    await held.shift()!()
    expect(isQuestion()).toBe(false)
    await search('educ')
    await key('Enter')
    expect(isQuestion()).toBe(false)
    await held.shift()!()
    await readQuestion()

    // The first question, now without the row that got its own choice.
    expect(question()!.textContent).toContain('Você escolheu Mercado')
    expect(question()!.textContent).toContain('1 sem categoria passa para Mercado')
    expect(question()!.textContent).toContain('2 com outra categoria trocam')
    await key('Escape')
    await readQuestion()
    expect(question()!.textContent).toContain('Você escolheu Educação')
    await key('Escape')
    expect(isQuestion()).toBe(false)
    expect(writes).toHaveLength(2)
  })

  test('a resposta é enviada mesmo com uma das linhas ainda à espera da leitura', async () => {
    await open()
    isHeld = true
    const [one, two] = screen.getAllByRole('button', { name: 'Escolher categoria de Oficina Trilho' })
    const tags = screen.getAllByRole('button', { name: 'Adicionar tag a Oficina Trilho' })[1]
    await pick(one, 'merc')
    await pick(tags, 'obra')
    await key('Escape')
    await held.shift()!()
    let finish = () => {}
    slowList = new Promise((resolve) => (finish = resolve))
    await held.shift()!()
    await readQuestion()
    expect(two.getAttribute('aria-disabled')).toBe('true')
    isHeld = false
    await press(screen.getByRole('checkbox', { name: /^2 sem/ }))
    await press(button('Mudar 2 lançamentos'))
    slowList = null
    finish()
    await settle(100)

    expect(writes).toHaveLength(3)
    expect(writes[2].category).toBe('Mercado')
    expect(others()).toEqual(['Mercado', 'Mercado', 'Outros', 'Mercado', 'Educação', 'Mercado'])
    expect(text()).toContain('Os outros também: 2 lançamentos: Mercado.')
    expect(text()).not.toContain('Salvando')
  })

  test('um clique que era para outra coisa não responde, nem um clique fora', async () => {
    await open()
    await pick(first(), 'merc')
    await act(async () => void fireEvent.click(button('Deixar como estão')))
    expect(isQuestion()).toBe(true)
    await readQuestion()
    await act(async () => {
      const overlay = document.querySelector('[data-slot=dialog-overlay]')!
      fireEvent.pointerDown(overlay)
      fireEvent.click(overlay)
    })
    await settle()
    expect(isQuestion()).toBe(true)
    await press(button('Deixar como estão'))
    expect(isQuestion()).toBe(false)
  })

  test('espera quem está digitando na busca', async () => {
    await open()
    isHeld = true
    await pick(first(), 'merc')
    const field = screen.getByRole('textbox', { name: 'Buscar estabelecimento' })
    await act(async () => field.focus())
    await held.shift()!()
    expect(isQuestion()).toBe(false)
    expect(document.activeElement).toBe(field)
    await act(async () => field.blur())
    await settle()
    expect(isQuestion()).toBe(true)
  })

  test('em lote, detalha cada estabelecimento', async () => {
    store['2027-02'].push(more('Quitanda da Vila', 'Outros', '2027-02'))
    await open()
    await press(screen.getAllByRole('checkbox', { name: /^Selecionar Oficina/ })[0])
    await press(box('Quitanda da Vila'))
    await pick(button('Definir categoria'), 'merc')
    await readQuestion()
    const content = question()!.textContent
    expect(content).toContain('Mudar também os outros destes estabelecimentos?')
    expect(content).toContain('Você escolheu Mercado para 2 lançamentos.')
    expect(content).toContain('Oficina Trilho: 1 nesta fatura e 1 em fevereiro de 2027')
    expect(content).toContain('Quitanda da Vila: 1 em fevereiro de 2027. Hoje: 1 em Outros')
    await press(screen.getByRole('checkbox', { name: /^3 com outra/ }))
    await press(button('Mudar 3 lançamentos'))
    expect(writes[1].refs).toHaveLength(3)
    expect(find('Quitanda da Vila', '2027-02').category).toBe('Mercado')
    expect(others().filter((each) => each === null)).toHaveLength(2)
  })

  test('remover pergunta só pelos que têm categoria', async () => {
    await open()
    await press(button('Outros, categoria de Oficina Trilho'))
    await press(screen.getByRole('option', { name: 'Remover categoria' }))
    await readQuestion()
    expect(question()!.textContent).toContain('2 com outra categoria ficam sem categoria')
    expect(within(question()!).getAllByRole('checkbox')).toHaveLength(1)
  })

  test('sem conseguir ler os outros, nada muda e dá para tentar de novo', async () => {
    await open()
    isHeld = true
    await pick(first(), 'merc')
    isDown = true
    await held.shift()!()
    await readQuestion()
    expect(question()!.textContent).toContain('Nenhum deles mudou.')
    isDown = false
    await press(button('Tentar de novo'))
    expect(question()!.textContent).toContain('2 sem categoria passam para Mercado')
  })

  test('se a fatura muda com a pergunta aberta, diz que só a primeira mudança foi salva', async () => {
    await open()
    failures = [undefined, stale]
    await pick(first(), 'merc')
    await readQuestion()
    await press(screen.getByRole('checkbox', { name: /^2 sem/ }))
    await press(button('Mudar 2 lançamentos'))
    expect(alert()).toContain('Os outros lançamentos não mudaram')
    expect(alert()).toContain('A mudança em Oficina Trilho foi salva.')
    expect(text()).not.toContain('Os outros também')
    expect(writes).toHaveLength(2)
  })

  test.each([
    ['lost-after-saving' as const, 'Os outros também: 2 lançamentos: Mercado.'],
    ['lost' as const, 'os outros de Oficina Trilho (1 em março de 2027 e 1 em fevereiro de 2027) continuam como antes'],
  ])('sem resposta à segunda mudança (%s), diz o que a leitura mostra', async (failure, expected) => {
    await open()
    failures = [undefined, failure]
    await pick(first(), 'merc')
    await readQuestion()
    await press(screen.getByRole('checkbox', { name: /^2 sem/ }))
    await press(button('Mudar 2 lançamentos'))
    expect(text()).toContain(expected)
    expect(writes).toHaveLength(2)
  })

  test('a pergunta vem mesmo quando a resposta da primeira mudança se perde', async () => {
    await open()
    failures = ['lost-after-saving']
    await pick(first(), 'merc')
    await readQuestion()
    expect(question()!.textContent).toContain('2 sem categoria passam para Mercado')
    expect(question()!.textContent).toContain('2 com outra categoria trocam')
    expect(writes).toHaveLength(1)
  })
})

describe('falhas', () => {
  test('uma recusa não muda nada e mostra o motivo', async () => {
    await open()
    failures = [{ code: 'unknown_category', detail: 'Esta categoria não existe mais.', status: 404 }]
    await categorize('Oficina Trilho', 'merc')
    expect(alert()).toContain('Nada foi alterado')
    expect(alert()).toContain('Oficina Trilho: Esta categoria não existe mais.')
    expect(button('Escolher categoria de Oficina Trilho')).toBeTruthy()
    await press(button('Fechar aviso'))
    expect(screen.queryByRole('alert')).toBeNull()
  })

  test('uma tela antiga é atualizada, e o que estava na fila não é enviado', async () => {
    await open()
    isHeld = true
    failures = [stale]
    await categorize('Oficina Trilho', 'merc')
    await categorize('Quitanda da Vila', 'merc')
    expect(writes).toHaveLength(1)
    find('Quitanda do Porto').merchant = 'Quitanda Nova'
    await held.shift()!()

    expect(alert()).toContain('A fatura mudou. Nada foi alterado')
    expect(alert()).toContain('Outra escolha não foi enviada: Quitanda da Vila.')
    expect(names()[0]).toBe('Quitanda Nova')
    expect(writes).toHaveLength(1)
    expect(text()).not.toContain('Salvando')
    expect(text()).not.toContain('Oficina Trilho: Mercado')
  })

  test('sem resposta, mas salva: diz isso e não repete', async () => {
    await open()
    failures = ['lost-after-saving']
    await categorize('Oficina Trilho', 'merc')
    expect(text()).toContain('a mudança foi salva. Oficina Trilho: Mercado.')
    expect(writes).toHaveLength(1)
  })

  test('sem resposta e não salva: diz isso e não repete', async () => {
    await open()
    failures = ['lost']
    await categorize('Oficina Trilho', 'merc')
    await settle(5000)
    expect(alert()).toContain('A mudança não aparece como salva')
    expect(writes).toHaveLength(1)
    expect(button('Escolher categoria de Oficina Trilho')).toBeTruthy()
  })

  test('sem resposta e com a mesma categoria: não finge que sabe', async () => {
    await open()
    failures = ['lost-after-saving']
    await categorize('Quitanda do Porto', 'merc')
    expect(alert()).toContain('Não deu para confirmar a mudança')
    expect(alert()).toContain('Os outros lançamentos de Quitanda do Porto não mudaram.')
    expect(text()).not.toContain('foi salva. Quitanda do Porto')
  })

  test('sem resposta e com a linha mudada por outra aba: também não', async () => {
    await open()
    isHeld = true
    failures = ['lost']
    await categorize('Oficina Trilho', 'merc')
    find('Oficina Trilho').category = 'Educação'
    await held.shift()!()
    expect(alert()).toContain('os dados não mostram se a mudança em Oficina Trilho foi salva')
  })

  test('sem nem a leitura, oferece verificar, que não envia de novo', async () => {
    await open()
    isHeld = true
    failures = ['lost-after-saving']
    await categorize('Oficina Trilho', 'merc')
    isDown = true
    await held.shift()!()
    await settle(3000)
    expect(text()).toContain('pode ter sido salva ou não')
    // What is on screen may be old, so it cannot be edited.
    expect(button(/de Quitanda da Vila$/).getAttribute('aria-disabled')).toBe('true')
    isDown = false
    await press(button('Verificar'))
    expect(text()).toContain('a mudança foi salva. Oficina Trilho: Mercado.')
    expect(screen.queryByRole('button', { name: 'Verificar' })).toBeNull()
    expect(writes).toHaveLength(1)
  })
})

describe('mudanças seguidas', () => {
  test('em linhas diferentes, vão uma de cada vez e nenhuma se perde', async () => {
    await open()
    isHeld = true
    await categorize('Oficina Trilho', 'merc')
    await categorize('Quitanda da Vila', 'out')
    expect(writes).toHaveLength(1)
    await held.shift()!()
    expect(writes).toHaveLength(2)
    await held.shift()!()
    expect(find('Oficina Trilho').category).toBe('Mercado')
    expect(find('Quitanda da Vila').category).toBe('Outros')
    expect(text()).toContain('Falta 1 sem categoria em toda a fatura.')
  })

  test('na mesma linha, a segunda espera a primeira', async () => {
    await open()
    isHeld = true
    await categorize('Oficina Trilho', 'merc')
    await press(button('Salvando… Oficina Trilho'))
    expect(screen.queryByRole('listbox')).toBeNull()
    await press(tagsOf('Oficina Trilho'))
    expect(screen.queryByRole('listbox')).toBeNull()
    await held.shift()!()
    expect(writes).toHaveLength(1)
  })
})

describe('seleção', () => {
  const bar = () => screen.queryByRole('group', { name: 'Ações para os selecionados' })
  const checked = (element: Element) => element.getAttribute('aria-checked')

  test('conta a compra e o IOF como um, com a soma de cada parte', async () => {
    await open()
    expect(bar()).toBeNull()
    await press(box('Oficina Trilho'))
    expect(bar()!.textContent).toContain('1 selecionado, R$ 150,00')
    await press(box('Editora Lumen'))
    expect(bar()!.textContent).toContain('2 selecionados, R$ 230,00 e R$ 3,10 de IOF')
    expect(checked(everyBox())).toBe('mixed')
    await press(button('Limpar seleção'))
    expect(bar()).toBeNull()
    expect(document.activeElement).toBe(box('Editora Lumen'))
  })

  test('em lote, envia os marcados, mantém a seleção e aceita uma tag depois', async () => {
    await open()
    await press(box('Oficina Trilho'))
    await press(box('IOF de compra antiga'))
    const refs = [find('Oficina Trilho').ref, find('IOF de compra antiga').ref]
    await pick(button('Definir categoria'), 'merc')
    expect(writes).toEqual([{ refs, category: 'Mercado' }])
    expect(text()).toContain('2 lançamentos: Mercado. Falta 1 sem categoria em toda a fatura.')
    await pick(button('Adicionar tag'), 'obra')
    expect(writes[1]).toEqual({ refs, add: ['obra'], remove: [] })
    expect(checked(box('Oficina Trilho'))).toBe('true')
  })

  test('selecionar todos não alcança o que está atrás de Mostrar mais nem os pagamentos', async () => {
    store['2027-03'].push(...Array.from({ length: 60 }, (_, index) => more(`Loja ${index}`, null)))
    await open()
    await press(everyBox())
    // 50 rows, one of them a payment.
    expect(bar()!.textContent).toContain('49 selecionados')
    expect(checked(everyBox())).toBe('true')
    await press(button('Mostrar mais'))
    expect(checked(everyBox())).toBe('mixed')
    await pick(button('Definir categoria'), 'merc')
    expect(writes[0].refs).toHaveLength(49)
    expect(find('Loja 59').category).toBeNull()
  })

  test('selecionar todos deixa de fora a compra que só aparece pelo IOF', async () => {
    find('Editora Lumen').iofs[0].category = null
    await open('/extrato?sem-categoria=1')
    await press(everyBox())
    expect(bar()!.textContent).toContain('3 selecionados')
    expect(checked(box('Editora Lumen'))).toBe('false')
  })

  test('outro filtro desfaz a seleção', async () => {
    await open()
    await press(box('Quitanda do Porto'))
    await press(button('Só os 3 sem categoria'))
    expect(bar()).toBeNull()
    await press(button('Só os 3 sem categoria'))
    expect(bar()).toBeNull()
  })

  test('uma linha que saiu da tela sai da seleção, com aviso, e não é enviada', async () => {
    await open()
    await press(box('Oficina Trilho'))
    await press(box('Quitanda da Vila'))
    store['2027-03'].splice(3, 1)
    await act(async () => {
      focusManager.setFocused(false)
      focusManager.setFocused(true)
    })
    await settle()
    expect(bar()!.textContent).toContain('1 selecionado')
    expect(text()).toContain('1 lançamento saiu da seleção, porque não está mais na tela.')
    await pick(button('Definir categoria'), 'merc')
    expect(writes[0].refs).toEqual([find('Oficina Trilho').ref])
  })

  test('Enter na caixa leva à barra e Esc volta', async () => {
    await open()
    await press(box('Oficina Trilho'))
    await key('Enter')
    expect(document.activeElement).toBe(button('Definir categoria'))
    await key('Escape')
    expect(document.activeElement).toBe(box('Oficina Trilho'))
  })

  test('com todas as linhas da seleção fora, o foco vai para a próxima', async () => {
    await open('/extrato?sem-categoria=1')
    await press(box('Oficina Trilho'))
    await pick(button('Definir categoria'), 'merc')
    expect(bar()).toBeNull()
    expect(document.activeElement).toBe(box('Quitanda da Vila'))
  })
})

describe('tags', () => {
  test('cria digitando, sem repetir uma que só difere em espaços e maiúsculas', async () => {
    find('Quitanda do Porto').tags = ['sala verde']
    await open()
    await pick(tagsOf('Oficina Trilho'), ' Obra   grande ')
    expect(writes).toEqual([{ refs: [find('Oficina Trilho').ref], add: ['Obra grande'], remove: [] }])
    // Still open, ready for another one.
    expect((document.activeElement as HTMLInputElement).value).toBe('')
    await search('SALA   verde')
    expect(screen.queryByRole('option', { name: /^Criar/ })).toBeNull()
    await key('Enter')
    expect(writes[1].add).toEqual(['sala verde'])
  })

  test('a mesma regra vale para a tag do endereço', async () => {
    find('Quitanda do Porto').tags = ['sala verde']
    await open('/extrato?tag=SALA%20%20verde')
    expect(screen.getByRole('combobox', { name: 'Tag' }).textContent).toBe('sala verde')
  })

  test('escolher uma que a linha tem a remove', async () => {
    await open()
    await pick(tagsOf('Quitanda do Porto'), 'feira')
    expect(writes).toEqual([{ refs: [find('Quitanda do Porto').ref], add: [], remove: ['feira'] }])
    expect(text()).toContain('Quitanda do Porto: tag “feira” removida.')
  })

  test('Enter cria a tag digitada antes de escolher uma parecida', async () => {
    find('Quitanda do Porto').tags = ['obra grande']
    await open()
    await pick(tagsOf('Quitanda do Porto'), 'obra')
    await pick(tagsOf('Oficina Trilho'), 'obra g')
    expect(writes.map(({ add, remove }) => [add, remove])).toEqual([[['obra'], []], [['obra g'], []]])
    await press(box('Quitanda da Vila'))
    await pick(button('Adicionar tag'), 'grande')
    expect(writes[2].add).toEqual(['grande'])
  })

  test('em lote, uma tag que todos já têm não passa a vez para outra', async () => {
    find('Quitanda do Porto').tags = ['obra', 'litoral']
    find('Quitanda da Vila').tags = ['obra', 'obra grande']
    await open()
    await press(box('Quitanda do Porto'))
    await press(box('Quitanda da Vila'))
    await pick(button('Adicionar tag'), 'obra')
    expect(writes).toHaveLength(0)
  })

  test('uma igual vem antes das que só contêm o texto', async () => {
    find('Quitanda do Porto').tags = ['a obra', 'obra', 'obra grande']
    await open()
    await pick(tagsOf('Oficina Trilho'), 'OBRA')
    expect(writes[0].add).toEqual(['obra'])
    await pick(tagsOf('Quitanda do Porto'), 'OBRA')
    expect(writes[1].remove).toEqual(['obra'])
  })

  test('Enter sem nada digitado não muda nada, nem logo depois de salvar', async () => {
    await open()
    tagsOf('Quitanda do Porto').focus()
    await key('Enter')
    await key('Enter')
    expect(writes).toHaveLength(0)
    await search('obra')
    await key('Enter')
    await key('Enter')
    expect(writes).toHaveLength(1)
    // The arrows still reach the list.
    await key('ArrowDown')
    await key('Enter')
    expect(writes).toHaveLength(2)
  })

  test('a tag só do IOF sai pela compra', async () => {
    find('Editora Lumen').iofs[0].tags = ['litoral']
    await open()
    await press(tagsOf('Editora Lumen'))
    await press(screen.getByRole('option', { name: 'Remover “litoral” do IOF' }))
    expect(writes).toEqual([{ refs: [find('Editora Lumen').ref], add: [], remove: ['litoral'] }])
    expect(find('Editora Lumen').iofs[0].tags).toEqual([])
  })

  test('uma tag recusada mostra o motivo no menu e mantém o texto', async () => {
    await open()
    failures = [{ code: 'invalid_tag', detail: 'A tag deve ter de 1 a 50 caracteres.', status: 422 }]
    const long = 'a'.repeat(51)
    await pick(tagsOf('Oficina Trilho'), long)
    expect(text()).toContain('A tag deve ter de 1 a 50 caracteres.')
    expect((document.activeElement as HTMLInputElement).value).toBe(long)
    expect(screen.queryByRole('alert')).toBeNull()
  })

  test('uma recusa que chega com o menu fechado aparece na página', async () => {
    await open()
    isHeld = true
    failures = [{ code: 'invalid_tag', detail: 'A tag deve ter de 1 a 50 caracteres.', status: 422 }]
    await pick(tagsOf('Oficina Trilho'), 'obra')
    await key('Escape')
    await held.shift()!()
    expect(alert()).toContain('Oficina Trilho: A tag deve ter de 1 a 50 caracteres.')
  })

  test('em lote só adiciona', async () => {
    await open()
    await press(box('Quitanda do Porto'))
    await press(button('Adicionar tag'))
    expect(screen.getByRole('option', { name: 'feira (já em todos)' }).getAttribute('aria-disabled')).toBe('true')
  })
})

describe('sair com algo pendente', () => {
  test('avisa, espera e sai sozinho quando tudo foi salvo', async () => {
    const { router } = await open()
    isHeld = true
    await categorize('Oficina Trilho', 'merc')
    await act(async () => void router.navigate('/categorias'))
    await settle()
    expect(screen.getByRole('dialog', { name: 'Salvando antes de sair…' })).toBeTruthy()
    expect(router.state.location.pathname).toBe('/extrato')
    await held.shift()!()
    expect(router.state.location.pathname).toBe('/categorias')
  })

  test('sair sem esperar não envia a fila, e a resposta atrasada só atualiza os dados', async () => {
    const { router, queryClient, url } = await open()
    store['2027-02'].push(more('Oficina Trilho', null, '2027-02'))
    isHeld = true
    await categorize('Oficina Trilho', 'merc')
    await categorize('Quitanda da Vila', 'merc')
    await act(async () => void router.navigate('/extrato?mes=2027-02'))
    await settle()
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries')
    await press(button('Sair sem esperar'))
    expect(url()).toBe('?mes=2027-02')
    const focused = document.activeElement
    await held.shift()!()
    await readQuestion()

    expect(writes).toHaveLength(1)
    expect(isQuestion()).toBe(false)
    expect(text()).not.toContain('Oficina Trilho: Mercado.')
    expect(document.activeElement).toBe(focused)
    expect(invalidate).toHaveBeenCalled()
    expect(names()).toEqual(['Armazém Sul', 'Oficina Trilho'])
  })

  test('com a pergunta aberta, pede a resposta e depois sai', async () => {
    store['2027-02'].push(more('Oficina Trilho', null, '2027-02'))
    const { router } = await open()
    await categorize('Oficina Trilho', 'merc')
    await readQuestion()
    await act(async () => void router.navigate(-1))
    await settle()
    expect(question()!.textContent).toContain('Responda antes de sair desta fatura.')
    await press(button('Deixar como estão'))
    expect(router.state.location.pathname).toBe('/categorias')
    expect(writes).toHaveLength(1)
  })

  test('se a mudança falha, fica para mostrar o motivo', async () => {
    const { router } = await open()
    isHeld = true
    failures = [stale]
    await categorize('Oficina Trilho', 'merc')
    await act(async () => void router.navigate('/categorias'))
    await settle()
    await held.shift()!()
    expect(router.state.location.pathname).toBe('/extrato')
    expect(alert()).toContain('Nada foi alterado')
  })

  test('um aviso antigo ainda aberto não impede de sair', async () => {
    const { router } = await open()
    failures = [{ code: 'unknown_category', detail: 'Recusada.', status: 404 }]
    await categorize('Quitanda da Vila', 'merc')
    expect(alert()).toContain('Recusada.')
    isHeld = true
    await categorize('Oficina Trilho', 'merc')
    await act(async () => void router.navigate('/categorias'))
    await settle()
    await held.shift()!()
    expect(router.state.location.pathname).toBe('/categorias')
  })

  test('depois de ficar por causa de um erro, a saída seguinte não para nele', async () => {
    const { router } = await open()
    isHeld = true
    failures = [{ code: 'unknown_category', detail: 'Recusada.', status: 404 }]
    await categorize('Quitanda da Vila', 'merc')
    await act(async () => void router.navigate('/categorias'))
    await settle()
    await held.shift()!()
    expect(router.state.location.pathname).toBe('/extrato')
    expect(alert()).toContain('Recusada.')
    await categorize('Oficina Trilho', 'merc')
    await act(async () => void router.navigate('/categorias'))
    await settle()
    await held.shift()!()
    expect(router.state.location.pathname).toBe('/categorias')
  })

  test('tentar sair de novo não esconde um erro que surgiu na espera', async () => {
    const { router } = await open()
    isHeld = true
    failures = [{ code: 'unknown_category', detail: 'Recusada.', status: 404 }]
    await categorize('Quitanda da Vila', 'merc')
    await categorize('Oficina Trilho', 'merc')
    await act(async () => void router.navigate('/categorias'))
    await settle()
    await held.shift()!()
    await act(async () => void router.navigate('/categorias'))
    await settle()
    await held.shift()!()
    expect(router.state.location.pathname).toBe('/extrato')
    expect(alert()).toContain('Recusada.')
  })

  test('com um aviso antigo e a pergunta aberta, voltar também espera a resposta', async () => {
    store['2027-02'].push(more('Oficina Trilho', null, '2027-02'))
    const { router } = await open()
    failures = [{ code: 'unknown_category', detail: 'Recusada.', status: 404 }]
    await categorize('Quitanda da Vila', 'merc')
    await categorize('Oficina Trilho', 'merc')
    await readQuestion()
    await act(async () => void router.navigate(-1))
    await settle()
    expect(question()!.textContent).toContain('Responda antes de sair desta fatura.')
    await press(button('Deixar como estão'))
    expect(router.state.location.pathname).toBe('/categorias')
  })

  test('o texto da busca ainda não aplicado não cancela a saída', async () => {
    const { router, url } = await open()
    isHeld = true
    await categorize('Oficina Trilho', 'merc')
    const field = screen.getByRole('textbox', { name: 'Buscar estabelecimento' })
    await act(async () => {
      field.focus()
      fireEvent.change(field, { target: { value: 'quitanda' } })
    })
    await act(async () => void router.navigate(-1))
    await settle(1000)
    expect(url()).toBe('')
    expect(screen.getByRole('dialog', { name: 'Salvando antes de sair…' })).toBeTruthy()
    await held.shift()!()
    expect(router.state.location.pathname).toBe('/categorias')
  })

  test('quem fica na fatura não perde o texto da busca', async () => {
    const { router, url } = await open()
    isHeld = true
    await categorize('Oficina Trilho', 'merc')
    const field = screen.getByRole('textbox', { name: 'Buscar estabelecimento' })
    await act(async () => {
      field.focus()
      fireEvent.change(field, { target: { value: 'quitanda' } })
    })
    await act(async () => void router.navigate(-1))
    await settle(1000)
    await press(button('Ficar nesta fatura'))
    await settle(400)
    expect(url()).toBe('?busca=quitanda')
    await held.shift()!()
  })

  test('fechar a aba só pede confirmação enquanto há algo pendente', async () => {
    const close = () => {
      const event = new Event('beforeunload', { cancelable: true })
      window.dispatchEvent(event)
      return event.defaultPrevented
    }
    await open()
    expect(close()).toBe(false)
    isHeld = true
    await categorize('Oficina Trilho', 'merc')
    expect(close()).toBe(true)
    await held.shift()!()
    expect(close()).toBe(false)
  })

  test('trocar de fatura limpa os avisos da anterior', async () => {
    const { router } = await open()
    failures = [{ code: 'unknown_category', detail: 'Recusada.', status: 404 }]
    await categorize('Oficina Trilho', 'merc')
    await categorize('Quitanda da Vila', 'merc')
    expect(text()).toContain('Quitanda da Vila: Mercado.')
    await act(async () => void router.navigate('/extrato?mes=2027-02'))
    await settle()
    expect(names()).toEqual(['Armazém Sul'])
    expect(screen.queryByRole('alert')).toBeNull()
    expect(text()).not.toContain('Quitanda da Vila: Mercado.')
  })
})
