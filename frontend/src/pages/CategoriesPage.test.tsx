import { focusManager, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, createEvent, fireEvent, render, screen, within } from '@testing-library/react'
import { StrictMode } from 'react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { AppLayout } from '@/components/AppLayout'
import type { CategorySummary } from '@/lib/categories-api'
import { createQueryClient } from '@/lib/query-client'
import { CategoriesPage } from './CategoriesPage'

// An invented API with the rules of the real one that these tests need. The real
// one is checked against the page in a browser.

type Failure = 'lost' | 'lost-after-saving' | { code: string; detail: string; status: number }
type Write = [method: string, values: Record<string, string>]

let store: CategorySummary[]
let month: string | null
let writes: Write[]
let reads: number
/** One for each write to come; undefined works. */
let failures: (Failure | undefined)[]
let isDown: boolean
/** While true, writes wait for `release`. */
let isHeld: boolean
let held: (() => Promise<void>)[]

const category = (name: string, values: Partial<CategorySummary> = {}): CategorySummary => ({
  name,
  is_system: false,
  merchant_count: 0,
  transaction_count: 0,
  month_count: 0,
  month_total_cents: 0,
  ...values,
})
const find = (name: string) => store.find((each) => each.name === name)!

const refusal = ({ code, detail, status }: Exclude<Failure, string>) =>
  Response.json({ code, detail }, { status })
const unknown = { code: 'unknown_category', detail: 'Esta categoria não existe mais.', status: 404 }
const changed = { code: 'category_changed', detail: 'Mudaram. Confira de novo.', status: 409 }

function save([method, values]: Write): Response {
  const name = (values.new_name ?? values.name).trim()
  const current = find(values.name)
  if (method !== 'PUT' && !current) return refusal(unknown)
  if (method === 'DELETE') {
    if (
      Number(values.transaction_count) !== current.transaction_count ||
      Number(values.merchant_count) !== current.merchant_count
    ) {
      return refusal(changed)
    }
    store = store.filter((each) => each !== current)
    return Response.json({})
  }
  const repeated = store.find(
    (each) => each.name.toLowerCase() === name.toLowerCase() && (method === 'PUT' || each !== current),
  )
  if (repeated) {
    const detail = `Já existe a categoria “${repeated.name}”.`
    return refusal({ code: 'category_exists', detail, status: 409 })
  }
  if (method === 'PUT') store = [...store, category(name)]
  else store = store.map((each) => (each === current ? { ...each, name } : each))
  return Response.json({ name })
}

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  store = [
    category('Moradia', { merchant_count: 2, transaction_count: 7, month_count: 3, month_total_cents: 123456 }),
    category('Pets', { merchant_count: 1, transaction_count: 4, month_count: 2, month_total_cents: 9870 }),
    category('Lazer'),
    category('Ajustes', { is_system: true, transaction_count: 1, month_count: 1, month_total_cents: -350 }),
  ]
  month = '2027-03'
  writes = []
  reads = 0
  failures = []
  isDown = false
  isHeld = false
  held = []
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    const { pathname, searchParams } = new URL(url, 'http://localhost')
    const method = init.method ?? 'GET'
    if (method === 'GET') {
      if (isDown) throw new TypeError('Failed to fetch')
      if (pathname !== '/api/categories/summary') return Response.json({}, { status: 404 })
      reads++
      const systemLast = [...store].sort(
        (one, other) =>
          Number(one.is_system) - Number(other.is_system) ||
          other.month_total_cents - one.month_total_cents,
      )
      return Response.json({ month, categories: structuredClone(systemLast) })
    }
    expect(pathname).toBe('/api/categories')
    const values = method === 'DELETE' ? Object.fromEntries(searchParams) : JSON.parse(init.body as string)
    const write: Write = [method, values]
    writes.push(write)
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
    const answer = save(write)
    if (failure === 'lost-after-saving') throw new TypeError('Failed to fetch')
    return answer
  })
  vi.stubGlobal('scrollTo', vi.fn())
})

afterEach(() => {
  cleanup()
  focusManager.setFocused(undefined)
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const settle = (ms = 20) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)))
/** Past the time in which a key or click could be meant for what was there before. */
const readQuestion = () => settle(500)

async function open() {
  const router = createMemoryRouter(
    [
      {
        element: <AppLayout />,
        children: [
          { path: '/categorias', element: <CategoriesPage />, handle: { uploadLink: 'always' } },
          { path: '/extrato', element: <h1>Outra página</h1>, handle: { uploadLink: 'always' } },
        ],
      },
    ],
    { initialEntries: ['/categorias'] },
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
  return { router, queryClient }
}

const button = (name: string | RegExp) => screen.getByRole('button', { name })
const field = () => screen.getByRole<HTMLInputElement>('textbox', { name: 'Nome da nova categoria' })
const renameField = (name: string) =>
  screen.getByRole<HTMLInputElement>('textbox', { name: `Novo nome de ${name}` })
const text = () => document.body.textContent
const alert = () => screen.getByRole('alert').textContent
const focused = () => document.activeElement
const names = () =>
  screen
    .getAllByRole('row')
    .slice(1)
    .map((row) => row.getAttribute('data-ref'))
const cells = (name: string) =>
  within(screen.getAllByRole('row').find((row) => row.getAttribute('data-ref') === name)!)
    .getAllByRole('cell')
    .map((cell) => cell.textContent)
const errorOf = (input: HTMLInputElement) => {
  expect(input.getAttribute('aria-invalid')).toBe('true')
  return document.getElementById(input.getAttribute('aria-describedby')!)!.textContent
}

const press = async (element: Element, options: { detail?: number } = {}) => {
  await act(async () => {
    ;(element as HTMLElement).focus()
    fireEvent.click(element, options)
  })
  await settle()
}
const key = async (name: string, options: { repeat?: boolean; isComposing?: boolean } = {}) => {
  const target = document.activeElement!
  const event = createEvent.keyDown(target, { key: name, ...options })
  await act(async () => void fireEvent(target, event))
  // Browsers click a button with Enter; jsdom does not.
  if (name === 'Enter' && target.tagName === 'BUTTON' && !event.defaultPrevented) {
    await act(async () => void fireEvent.click(target))
  }
  await settle()
}
const type = (input: Element, value: string) =>
  act(async () => {
    ;(input as HTMLElement).focus()
    fireEvent.change(input, { target: { value } })
  })
const refetch = async () => {
  await act(async () => {
    focusManager.setFocused(false)
    focusManager.setFocused(true)
  })
  await settle(3000)
}

describe('a tabela', () => {
  test('mostra os números da fatura mais recente, e Ajustes sem "Remover"', async () => {
    await open()

    expect(screen.getAllByRole('columnheader').map((cell) => cell.textContent)).toEqual([
      'Categoria',
      'Estabelecimentos',
      'Lançamentos em marLançamentos em março de 2027',
      'Total em marTotal em março de 2027, em reais',
      'Ações',
    ])
    expect(names()).toEqual(['Moradia', 'Pets', 'Lazer', 'Ajustes'])
    expect(cells('Moradia').slice(0, 3)).toEqual(['2', '3', '1.234,56'])
    expect(cells('Ajustes').slice(0, 3)).toEqual(['0', '1', '−3,50'])
    expect(button('Remover Pets')).toBeTruthy()
    expect(button('Renomear Ajustes')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Remover Ajustes' })).toBeNull()
  })

  test('Ajustes renomeada continua sem "Remover", e outra chamada Ajustes tem', async () => {
    store = [category('Ajustes'), category('Créditos', { is_system: true })]
    await open()
    expect(button('Remover Ajustes')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Remover Créditos' })).toBeNull()
  })

  test('sem faturas, não inventa mês nem zeros', async () => {
    month = null
    await open()
    expect(text()).toContain('Nenhuma fatura importada ainda.')
    expect(screen.getAllByRole('columnheader')[2].textContent).toBe('Lançamentos')
    expect(cells('Lazer').slice(0, 3)).toEqual(['0', '—', '—'])
    expect(button('Remover Lazer')).toBeTruthy()
  })

  test('sem resposta, diz e deixa tentar de novo', async () => {
    isDown = true
    await open()
    await settle(3000)
    expect(alert()).toContain('Não foi possível falar com o aplicativo')
    isDown = false
    await press(button('Tentar de novo'))
    expect(names()).toHaveLength(4)
    expect(focused()).not.toBe(document.body)
  })
})

describe('criar', () => {
  test('com Enter: limpa o campo, mantém o foco e avisa', async () => {
    await open()
    await type(field(), 'Viagem')
    await key('Enter')

    expect(writes).toEqual([['PUT', { name: 'Viagem' }]])
    expect(names()).toContain('Viagem')
    expect(field().value).toBe('')
    expect(focused()).toBe(field())
    expect(text()).toContain('Categoria Viagem criada.')
  })

  test('com o botão, o foco volta para o campo', async () => {
    await open()
    await type(field(), 'Viagem')
    await press(button('Criar'))
    expect(focused()).toBe(field())
  })

  test('nome repetido: a recusa aparece no campo, com o texto intacto', async () => {
    await open()
    await type(field(), 'pets')
    await key('Enter')

    expect(errorOf(field())).toBe('Já existe a categoria “Pets”.')
    expect(field().value).toBe('pets')
    expect(focused()).toBe(field())
    // It may exist only for having been created elsewhere: the list is read again.
    expect(reads).toBeGreaterThan(1)
    await type(field(), 'pets 2')
    expect(field().getAttribute('aria-invalid')).toBeNull()
  })

  test('campo vazio não envia e diz por quê', async () => {
    await open()
    await type(field(), '   ')
    await key('Enter')
    expect(writes).toHaveLength(0)
    expect(errorOf(field())).toBe('Digite um nome.')
  })

  test('Enter segurado ou de composição não envia, e o segundo envio espera', async () => {
    await open()
    await type(field(), 'Viagem')
    await key('Enter', { repeat: true })
    await key('Enter', { isComposing: true })
    expect(writes).toHaveLength(0)
    isHeld = true
    await key('Enter')
    await key('Enter')
    await press(button('Criar'))
    expect(writes).toHaveLength(1)
    expect(button('Criar').getAttribute('aria-disabled')).toBe('true')
    expect(text()).not.toContain('Categoria Viagem criada.')
    await held.shift()!()
    expect(text()).toContain('Categoria Viagem criada.')
  })
})

describe('renomear', () => {
  test('só com o teclado: o campo recebe o foco, e depois o botão da linha', async () => {
    await open()
    button('Renomear Pets').focus()
    await key('Enter')
    expect(focused()).toBe(renameField('Pets'))
    expect(renameField('Pets').value).toBe('Pets')
    await type(focused()!, 'Bichos')
    await key('Enter')

    expect(writes).toEqual([['PATCH', { name: 'Pets', new_name: 'Bichos' }]])
    expect(names()).toEqual(['Moradia', 'Bichos', 'Lazer', 'Ajustes'])
    expect(focused()).toBe(button('Renomear Bichos'))
    expect(text()).toContain('Pets agora se chama Bichos.')
  })

  test.each([
    ['Esc', async () => key('Escape')],
    ['Cancelar', async () => press(button('Cancelar'))],
  ])('%s desiste e devolve o foco', async (_, cancel) => {
    await open()
    await press(button('Renomear Pets'))
    await type(renameField('Pets'), 'Bichos')
    await cancel()
    expect(writes).toHaveLength(0)
    expect(focused()).toBe(button('Renomear Pets'))
  })

  test('o mesmo nome, mesmo com espaços a mais, fecha sem enviar', async () => {
    await open()
    await press(button('Renomear Pets'))
    await type(renameField('Pets'), '  Pets ')
    await key('Enter')
    expect(writes).toHaveLength(0)
    expect(focused()).toBe(button('Renomear Pets'))
  })

  test('mudar só a caixa envia', async () => {
    await open()
    await press(button('Renomear Pets'))
    await type(renameField('Pets'), 'PETS')
    await press(button('Salvar'))
    expect(writes).toHaveLength(1)
    expect(focused()).toBe(button('Renomear PETS'))
  })

  test('vazio e repetido: o motivo fica no campo, com o texto', async () => {
    await open()
    await press(button('Renomear Pets'))
    await type(renameField('Pets'), ' ')
    await key('Enter')
    expect(errorOf(renameField('Pets'))).toBe('Digite um nome.')
    expect(writes).toHaveLength(0)
    await type(renameField('Pets'), 'lazer')
    await press(button('Salvar'))
    expect(errorOf(renameField('Pets'))).toBe('Já existe a categoria “Lazer”.')
    expect(renameField('Pets').value).toBe('lazer')
    expect(focused()).toBe(renameField('Pets'))
  })

  test('a ordem não muda com a linha aberta, só depois', async () => {
    await open()
    await press(button('Renomear Pets'))
    find('Lazer').month_total_cents = 999999
    store.push(category('Nova', { month_total_cents: 888888 }))
    await refetch()
    expect(names()).toEqual(['Moradia', 'Pets', 'Lazer', 'Nova', 'Ajustes'])
    expect(renameField('Pets')).toBe(focused())
    await key('Escape')
    expect(names()).toEqual(['Lazer', 'Nova', 'Moradia', 'Pets', 'Ajustes'])
  })

  test('se a categoria não existe mais, diz o que tinha sido digitado', async () => {
    await open()
    await press(button('Renomear Pets'))
    await type(renameField('Pets'), 'Bichos')
    store = store.filter(({ name }) => name !== 'Pets')
    await key('Enter')
    expect(alert()).toContain('A categoria Pets não existe mais')
    expect(alert()).toContain('O nome digitado foi “Bichos”.')
    expect(names()).toEqual(['Moradia', 'Lazer', 'Ajustes'])
    expect(focused()).toBe(button('Renomear Lazer'))
    // Opening another row does not take the message away.
    await press(button('Renomear Lazer'))
    expect(alert()).toContain('A categoria Pets não existe mais')
    await press(button('Fechar aviso'))
    expect(screen.queryByRole('alert')).toBeNull()
    expect(focused()).not.toBe(document.body)
  })

  test('também quando ela some com o campo aberto, sem nada enviado', async () => {
    await open()
    await press(button('Renomear Pets'))
    await type(renameField('Pets'), 'Bichos')
    store = store.filter(({ name }) => name !== 'Pets')
    await refetch()
    expect(alert()).toContain('O nome digitado foi “Bichos”.')
    expect(writes).toHaveLength(0)
    expect(focused()).toBe(button('Renomear Lazer'))
  })
})

describe('remover', () => {
  const ask = async (name: string) => {
    await press(button(`Remover ${name}`))
    await readQuestion()
  }
  const confirm = () => button('Remover')

  test('pergunta com os números de todas as faturas e passa à próxima linha', async () => {
    await open()
    button('Remover Pets').focus()
    await key('Enter')
    expect(text()).toContain(
      'Remover Pets? 4 lançamentos em todas as faturas e 1 estabelecimento ficam sem categoria. Não dá para desfazer.',
    )
    expect(focused()).toBe(button('Manter'))
    await readQuestion()
    confirm().focus()
    await key('Enter')

    expect(writes).toEqual([
      ['DELETE', { name: 'Pets', transaction_count: '4', merchant_count: '1' }],
    ])
    expect(names()).toEqual(['Moradia', 'Lazer', 'Ajustes'])
    expect(text()).toContain('Categoria Pets removida.')
    expect(focused()).toBe(button('Remover Lazer'))
  })

  test.each([
    ['Manter', async () => press(button('Manter'))],
    ['Esc', async () => key('Escape')],
  ])('%s não remove e devolve o foco', async (_, keep) => {
    await open()
    await ask('Pets')
    await keep()
    expect(writes).toHaveLength(0)
    expect(focused()).toBe(button('Remover Pets'))
  })

  test('o resto de um clique duplo, a pressa e uma tecla segurada não confirmam', async () => {
    await open()
    await press(button('Remover Pets'))
    await press(confirm(), { detail: 1 })
    expect(writes).toHaveLength(0)
    await readQuestion()
    await press(confirm(), { detail: 2 })
    await key('Enter', { repeat: true })
    expect(writes).toHaveLength(0)
    await press(confirm(), { detail: 1 })
    expect(writes).toHaveLength(1)
  })

  test('se os números mudaram, nada é removido e a pergunta volta com os novos', async () => {
    await open()
    await ask('Pets')
    find('Pets').transaction_count = 6
    await press(confirm())

    expect(names()).toContain('Pets')
    expect(alert()).toContain('Os números mudaram, e nada foi removido.')
    expect(text()).toContain('Remover Pets? 6 lançamentos')
    expect(focused()).toBe(button('Manter'))
    await press(confirm())
    expect(writes).toHaveLength(1)
    await readQuestion()
    await press(confirm())
    expect(writes[1][1].transaction_count).toBe('6')
    expect(names()).not.toContain('Pets')
  })

  test('uma atualização da lista não troca os números da pergunta por baixo', async () => {
    await open()
    await ask('Pets')
    find('Pets').transaction_count = 6
    await refetch()
    expect(text()).toContain('Remover Pets? 4 lançamentos')
    await press(confirm())
    expect(writes[0][1].transaction_count).toBe('4')
    expect(names()).toContain('Pets')
  })

  test('outra recusa fica na tela, com a pergunta aberta', async () => {
    failures = [{ code: 'database_busy', detail: 'O banco está ocupado.', status: 503 }]
    await open()
    await ask('Pets')
    await press(confirm())
    expect(alert()).toContain('O banco está ocupado.')
    expect(button('Manter')).toBeTruthy()
  })
})

test('abrir uma linha fecha a outra', async () => {
  await open()
  await press(button('Renomear Pets'))
  await press(button('Remover Lazer'))
  expect(screen.queryByRole('textbox', { name: 'Novo nome de Pets' })).toBeNull()
  expect(focused()).toBe(button('Manter'))
})

test('com uma mudança a caminho, nada mais é aberto nem enviado', async () => {
  isHeld = true
  await open()
  await press(button('Renomear Pets'))
  await type(renameField('Pets'), 'Bichos')
  await key('Enter')
  await press(button('Remover Lazer'))
  await key('Escape')
  await type(field(), 'Viagem')
  await key('Enter')
  expect(writes).toHaveLength(1)
  expect(renameField('Pets').value).toBe('Bichos')
  expect(field().value).toBe('Viagem')
  await held.shift()!()
  expect(names()).toContain('Bichos')
  expect(field().value).toBe('Viagem')
})

describe('sem resposta, nada é reenviado', () => {
  test('a mudança que foi salva é reconhecida', async () => {
    failures = ['lost-after-saving', 'lost-after-saving', 'lost-after-saving']
    await open()
    await type(field(), 'Viagem')
    await key('Enter')
    expect(text()).toContain('O aplicativo não respondeu, mas a mudança foi salva. Categoria Viagem criada.')
    expect(field().value).toBe('')
    await press(button('Renomear Pets'))
    await type(renameField('Pets'), 'PETS')
    await key('Enter')
    expect(text()).toContain('mas a mudança foi salva. Pets agora se chama PETS.')
    expect(focused()).toBe(button('Renomear PETS'))
    await press(button('Remover PETS'))
    await readQuestion()
    await press(button('Remover'))
    expect(text()).toContain('mas a mudança foi salva. Categoria PETS removida.')
    expect(writes).toHaveLength(3)
  })

  test('a que não foi salva é dita assim, com o texto no campo', async () => {
    failures = ['lost', 'lost']
    await open()
    await press(button('Renomear Pets'))
    await type(renameField('Pets'), 'Bichos')
    await key('Enter')
    expect(alert()).toContain('A mudança não aparece como salva')
    expect(renameField('Pets').value).toBe('Bichos')
    expect(focused()).toBe(renameField('Pets'))
    await type(field(), 'Viagem')
    await key('Enter')
    expect(screen.getAllByRole('alert')).toHaveLength(2)
    expect(field().value).toBe('Viagem')
    expect(writes).toHaveLength(2)
  })

  test('sem nem a leitura, oferece "Verificar", que só lê', async () => {
    failures = ['lost-after-saving']
    await open()
    await press(button('Renomear Pets'))
    await type(renameField('Pets'), 'Bichos')
    isDown = true
    await key('Enter')
    await settle(5000)
    expect(text()).toContain('Não deu para confirmar a mudança')
    expect(renameField('Pets').value).toBe('Bichos')
    isDown = false
    await press(button('Verificar'))
    await settle(3000)

    expect(writes).toHaveLength(1)
    expect(text()).toContain('Pets agora se chama Bichos.')
    expect(names()).toContain('Bichos')
    expect(screen.queryByRole('alert')).toBeNull()
    expect(focused()).toBe(button('Renomear Bichos'))
  })
})

describe('sem resposta e sem como saber, nada diz que não foi salvo', () => {
  const alerts = () => screen.getAllByRole('alert').map((each) => each.textContent)

  test('renomeada, e renomeada de novo em outra aba', async () => {
    isHeld = true
    failures = ['lost']
    await open()
    await press(button('Renomear Pets'))
    await type(renameField('Pets'), 'Bichos')
    await key('Enter')
    // As if it had been saved, and then renamed by the other tab.
    find('Pets').name = 'Animais'
    await held.shift()!()

    expect(alerts()).toHaveLength(1)
    expect(alert()).toContain('a lista não mostra se a mudança de Pets para “Bichos” foi salva')
    expect(text()).not.toContain('não foi salvo')
    expect(names()).toEqual(['Moradia', 'Animais', 'Lazer', 'Ajustes'])
    expect(focused()).not.toBe(document.body)
  })

  test('uma remoção, com um nome novo na lista', async () => {
    isHeld = true
    failures = ['lost']
    await open()
    await press(button('Remover Pets'))
    await readQuestion()
    await press(button('Remover'))
    find('Pets').name = 'Animais'
    await held.shift()!()

    expect(alerts()).toHaveLength(1)
    expect(alert()).toContain('a lista não mostra se a remoção de Pets foi salva')
    expect(text()).not.toContain('em outro lugar')
  })

  test('uma criação, com o nome já criado em outra aba', async () => {
    store.push(category('Viagem'))
    await open()
    failures = ['lost']
    await type(field(), 'Viagem')
    await key('Enter')

    expect(alerts()).toHaveLength(1)
    expect(alert()).toContain('a lista não mostra se a criação de “Viagem” foi salva')
    expect(text()).not.toContain('não foi salvo')
    expect(field().value).toBe('Viagem')
  })

  test('a que chega atrasada, depois de não aparecer como salva', async () => {
    failures = ['lost']
    await open()
    await press(button('Renomear Pets'))
    await type(renameField('Pets'), 'Bichos')
    await key('Enter')
    expect(alert()).toContain('A mudança não aparece como salva')
    find('Pets').name = 'Bichos'
    await refetch()

    expect(screen.queryByRole('alert')).toBeNull()
    expect(text()).toContain('mas a mudança foi salva. Pets agora se chama Bichos.')
  })

  test('também com a linha fechada e aberta de novo', async () => {
    failures = ['lost']
    await open()
    await press(button('Renomear Pets'))
    await type(renameField('Pets'), 'Bichos')
    await key('Enter')
    await key('Escape')
    await press(button('Renomear Pets'))
    await type(renameField('Pets'), 'Bichos')
    find('Pets').name = 'Bichos'
    await refetch()

    expect(text()).not.toContain('não foi salvo')
    expect(text()).not.toContain('em outro lugar')
    expect(screen.queryByRole('alert')).toBeNull()
    expect(text()).toContain('mas a mudança foi salva. Pets agora se chama Bichos.')
    expect(writes).toHaveLength(1)
  })

  test('o que foi digitado depois não some calado', async () => {
    failures = ['lost']
    await open()
    await press(button('Renomear Pets'))
    await type(renameField('Pets'), 'Bichos')
    await key('Enter')
    await type(renameField('Pets'), 'Animais')
    find('Pets').name = 'Bichos'
    await refetch()

    expect(alerts()).toEqual([
      'A categoria Pets não existe maisConfira a lista. O nome digitado foi “Animais”.Fechar aviso',
    ])
  })

  test('a que ficou sem leitura, com o aviso já fechado', async () => {
    failures = ['lost-after-saving']
    await open()
    await press(button('Renomear Pets'))
    await type(renameField('Pets'), 'Bichos')
    isDown = true
    await key('Enter')
    await settle(5000)
    await press(button('Fechar aviso'))
    isDown = false
    await refetch()

    expect(names()).toContain('Bichos')
    expect(alert()).toContain('A categoria Pets não existe mais')
    expect(alert()).toContain('O nome digitado foi “Bichos”.')
    expect(text()).not.toContain('não foi salvo')
  })
})

describe('uma categoria tem no máximo um aviso, e o mais novo vale', () => {
  const alerts = () => screen.getAllByRole('alert').map((each) => each.textContent)
  const gone = 'A categoria Pets não existe maisConfira a lista.Fechar aviso'
  const removePets = async () => {
    await readQuestion()
    await press(button('Remover'))
  }

  test('confirmar a remoção do que outra aba já removeu', async () => {
    await open()
    await press(button('Remover Pets'))
    store = store.filter(({ name }) => name !== 'Pets')
    await removePets()
    expect(alerts()).toEqual([gone])
    expect(focused()).toBe(button('Remover Lazer'))
  })

  test('confirmar de novo a remoção sem resposta, que chegou atrasada', async () => {
    failures = ['lost']
    await open()
    await press(button('Remover Pets'))
    await removePets()
    expect(alert()).toContain('Pets continua na lista')
    store = store.filter(({ name }) => name !== 'Pets')
    await press(button('Remover'))
    expect(alerts()).toEqual([gone])
  })

  test('tentar de novo, com sucesso, tira o aviso de que não tinha sido salva', async () => {
    failures = ['lost', undefined, 'lost']
    await open()
    await press(button('Renomear Pets'))
    await type(renameField('Pets'), 'Bichos')
    await key('Enter')
    expect(alert()).toContain('A mudança não aparece como salva')
    await key('Enter')
    expect(text()).toContain('Pets agora se chama Bichos.')
    expect(screen.queryByRole('alert')).toBeNull()

    // A notice about another category stays.
    await type(field(), 'Viagem')
    await key('Enter')
    await press(button('Renomear Bichos'))
    await type(renameField('Bichos'), 'Animais')
    await key('Enter')
    expect(names()).toContain('Animais')
    expect(alert()).toContain('“Viagem” não está na lista')
  })
})

test('uma leitura de fundo resolve a mudança sem resposta, e só uma leitura nova', async () => {
  failures = ['lost-after-saving']
  await open()
  await press(button('Renomear Pets'))
  await type(renameField('Pets'), 'Bichos')
  isDown = true
  await key('Enter')
  await settle(5000)
  // What is in memory is from before the change, and proves nothing.
  expect(button('Verificar')).toBeTruthy()
  expect(text()).not.toContain('A mudança não aparece como salva')
  isDown = false
  await refetch()

  expect(screen.queryByRole('button', { name: 'Verificar' })).toBeNull()
  expect(screen.queryByRole('alert')).toBeNull()
  expect(text()).toContain('mas a mudança foi salva. Pets agora se chama Bichos.')
  expect(screen.queryByRole('textbox', { name: /^Novo nome/ })).toBeNull()
  expect(writes).toHaveLength(1)
})

test('"Verificar" não apaga o nome digitado depois', async () => {
  failures = ['lost-after-saving']
  await open()
  await type(field(), 'Viagem')
  isDown = true
  await key('Enter')
  await settle(5000)
  await type(field(), 'Jardim')
  isDown = false
  await press(button('Verificar'))
  await settle(3000)

  expect(text()).toContain('Categoria Viagem criada.')
  expect(field().value).toBe('Jardim')
})

describe('o resultado não tira o foco de onde a pessoa está', () => {
  test('de uma linha, ao criar', async () => {
    isHeld = true
    await open()
    await type(field(), 'Viagem')
    await key('Enter')
    button('Renomear Pets').focus()
    await held.shift()!()
    expect(text()).toContain('Categoria Viagem criada.')
    expect(focused()).toBe(button('Renomear Pets'))
  })

  test('do campo de criar, ao renomear', async () => {
    isHeld = true
    await open()
    await press(button('Renomear Pets'))
    await type(renameField('Pets'), 'Bichos')
    await key('Enter')
    field().focus()
    await held.shift()!()
    expect(names()).toContain('Bichos')
    expect(focused()).toBe(field())
  })

  test('do campo de criar, quando a pergunta volta', async () => {
    await open()
    await press(button('Remover Pets'))
    await readQuestion()
    isHeld = true
    find('Pets').transaction_count = 6
    await press(button('Remover'))
    await type(field(), 'Via')
    await held.shift()!()
    expect(alert()).toContain('Os números mudaram')
    expect(focused()).toBe(field())
    await type(focused()!, 'Viagem')
    expect(field().value).toBe('Viagem')
    // And it still cannot be answered in a hurry.
    await press(button('Remover'))
    expect(writes).toHaveLength(1)
  })
})

test('se os números mudaram e não dá para ler os novos, a pergunta não mostra os antigos', async () => {
  await open()
  await press(button('Remover Pets'))
  await readQuestion()
  find('Pets').transaction_count = 6
  isDown = true
  await press(button('Remover'))
  await settle(5000)

  expect(text()).toContain('Os números mudaram, e nada foi removido. Não foi possível ler os novos.')
  expect(text()).not.toContain('4 lançamentos')
  expect(button('Remover').getAttribute('aria-disabled')).toBe('true')
  await readQuestion()
  await press(button('Remover'))
  expect(writes).toHaveLength(1)

  isDown = false
  await press(button('Tentar de novo'))
  await settle(3000)
  expect(text()).toContain('Remover Pets? 6 lançamentos')
  expect(text()).not.toContain('Não foi possível ler os novos')
  expect(focused()).toBe(button('Manter'))
  await readQuestion()
  await press(button('Remover'))
  expect(writes[1][1].transaction_count).toBe('6')
  expect(names()).not.toContain('Pets')
})

test('a pergunta destaca o nome sem deixar de ser uma frase só', async () => {
  await open()
  await press(button('Remover Pets'))
  const question = screen.getByRole('group', {
    name: 'Remover Pets? 4 lançamentos em todas as faturas e 1 estabelecimento ficam sem categoria. Não dá para desfazer.',
  })
  expect(question.querySelector('strong')!.textContent).toBe('Remover Pets?')
})

describe('sair da página durante uma mudança', () => {
  test.each([undefined, 'lost', 'lost-after-saving'] as const)(
    'não pergunta, e o resultado (%s) atualiza o que as outras telas mostram',
    async (failure) => {
      isHeld = true
      failures = [failure]
      const { router, queryClient } = await open()
      const others = [['statement-view', {}], ['categories'], ['tags']]
      for (const queryKey of others) queryClient.setQueryData(queryKey, [])
      await type(field(), 'Viagem')
      await key('Enter')
      await act(() => router.navigate('/extrato'))
      expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Outra página')
      for (const queryKey of others) {
        expect(queryClient.getQueryState(queryKey)!.isInvalidated).toBe(false)
      }

      await held.shift()!()

      for (const queryKey of [...others, ['categories', 'summary']]) {
        expect(queryClient.getQueryState(queryKey)!.isInvalidated).toBe(true)
      }
      expect(writes).toHaveLength(1)
    },
  )
})
