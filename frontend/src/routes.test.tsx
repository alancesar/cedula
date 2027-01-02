import { QueryClientProvider } from '@tanstack/react-query'
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react'
import { useState } from 'react'
import { createMemoryRouter, RouterProvider, type RouteObject } from 'react-router'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { useReportStatements } from './lib/has-statements'
import { createQueryClient } from './lib/query-client'
import { analyzed } from './pages/analysis-fakes'
import { group, line, summary } from './pages/statement-fakes'
import { pages, routes } from './routes'

beforeEach(() => {
  // The pages' data never comes; the tests that need some answer for themselves.
  vi.stubGlobal(
    'fetch',
    vi.fn(() => new Promise<Response>(() => {})),
  )
  // jsdom has no scrolling, which the router restores after each navigation.
  vi.stubGlobal('scrollTo', vi.fn())
})

afterEach(() => {
  cleanup()
  document.title = ''
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function open(path: string, table: RouteObject[] = routes) {
  const router = createMemoryRouter(table, { initialEntries: [path] })
  render(
    <QueryClientProvider client={createQueryClient()}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
  return router
}

function currentLinks() {
  return screen
    .getAllByRole('link')
    .filter((link) => link.getAttribute('aria-current') === 'page')
    .map((link) => link.textContent)
}

/** The one in the header. */
const uploadLink = () =>
  within(screen.getByRole('banner')).queryByRole('link', { name: 'Enviar fatura' })

const screens = [
  { path: '/', title: 'Resumo', current: ['Resumo'], upload: true },
  { path: '/analise', title: 'Análise', current: ['Análise'], upload: true },
  { path: '/extrato', title: 'Extrato', current: ['Extrato'], upload: true },
  { path: '/extrato/', title: 'Extrato', current: ['Extrato'], upload: true },
  { path: '/categorias', title: 'Categorias', current: ['Categorias'], upload: true },
  { path: '/enviar-fatura', title: 'Enviar fatura', current: [], upload: false },
  { path: '/boas-vindas', title: 'Boas-vindas', current: [], upload: false },
  { path: '/identificacao', title: 'Identificação', current: [], upload: true },
  { path: '/entrar', title: 'Entrar', current: [], upload: false },
  { path: '/nao-existe', title: 'Página não encontrada', current: [], upload: true },
  { path: '/extrato/nao-existe', title: 'Página não encontrada', current: [], upload: true },
]

describe.each(screens)('endereço $path', ({ path, title, current, upload }) => {
  test('abre direto, com um só título de página', () => {
    open(path)

    const headings = screen.getAllByRole('heading', { level: 1 })
    expect(headings.map((heading) => heading.textContent)).toEqual([title])
    expect(within(screen.getByRole('main')).getByRole('heading', { level: 1 })).toBeTruthy()
    expect(document.title).toBe(`${title} · Cédula`)
    expect(screen.getByRole('main', { name: title })).toBeTruthy()
  })

  test('marca só o link da página atual', () => {
    open(path)

    expect(currentLinks()).toEqual(current)
  })

  test(upload ? 'mostra "Enviar fatura"' : 'esconde "Enviar fatura"', () => {
    open(path)

    expect(within(screen.getByRole('banner')).getByText('Cédula')).toBeTruthy()
    expect(uploadLink() !== null).toBe(upload)
  })
})

test('o cabeçalho leva a todas as páginas', () => {
  const router = open('/')
  const nav = screen.getByRole('navigation', { name: 'Principal' })

  for (const [name, path] of [
    ['Análise', '/analise'],
    ['Extrato', '/extrato'],
    ['Categorias', '/categorias'],
    ['Resumo', '/'],
  ]) {
    fireEvent.click(within(nav).getByRole('link', { name }))
    expect(router.state.location.pathname).toBe(path)
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(name)
    expect(document.title).toBe(`${name} · Cédula`)
    expect(currentLinks()).toEqual([name])
  }

  fireEvent.click(uploadLink()!)
  expect(router.state.location.pathname).toBe('/enviar-fatura')
  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Enviar fatura')
})

describe('"Enviar fatura" depende de haver faturas só na Análise', () => {
  /** The page itself finds out, from the API. Undefined: it never answers. */
  async function openWith(path: string, hasStatements: boolean | undefined) {
    const store = { '2027-03': [group(line('Quitanda do Porto', 5230))] }
    vi.stubGlobal('fetch', (url: string) => {
      const { pathname, searchParams } = new URL(url, 'http://localhost')
      if (hasStatements === undefined) return new Promise(() => {})
      return Promise.resolve(
        Response.json(
          pathname === '/api/statements' && hasStatements
            ? [summary('2027-03', store['2027-03'])]
            : pathname === '/api/analysis'
              ? analyzed(store, searchParams)
              : [],
        ),
      )
    })
    const router = open(path)
    expect(screen.getByRole('banner')).toBeTruthy()
    if (path === '/' && hasStatements === false) {
      expect((await screen.findAllByText('Nenhuma fatura por aqui')).length).toBeGreaterThan(0)
    } else if (path === '/' && hasStatements) {
      expect(await screen.findByRole('list', { name: 'Mês a mês' })).toBeTruthy()
    } else if (path === '/extrato' && hasStatements === false) {
      // The empty page has a link of its own, with the same name.
      const main = within(screen.getByRole('main'))
      expect(await main.findByRole('link', { name: 'Enviar fatura' })).toBeTruthy()
    } else {
      await act(async () => {})
    }
    return router
  }

  test.each([
    ['/', false, false],
    ['/', true, true],
    ['/', undefined, true],
    ['/extrato', false, true],
    ['/categorias', false, true],
    ['/enviar-fatura', true, false],
  ])('em %s, com faturas = %s, aparece: %s', async (path, hasStatements, visible) => {
    await openWith(path, hasStatements)

    expect(uploadLink() !== null).toBe(visible)
  })

  test('volta a aparecer ao sair da Análise vazia', async () => {
    const router = await openWith('/', false)
    expect(uploadLink()).toBeNull()
    await act(() => router.navigate('/categorias'))
    expect(uploadLink()).toBeTruthy()
  })
})

describe('foco', () => {
  test('não é movido ao abrir a página', () => {
    open('/extrato')

    expect(screen.getByRole('main')).toBeTruthy()
    expect(document.activeElement).toBe(document.body)
  })

  test('vai para o conteúdo quando o link usado some com a troca de página', () => {
    open('/')
    const link = uploadLink()!
    link.focus()

    fireEvent.click(link)

    expect(link.isConnected).toBe(false)
    expect(document.activeElement).toBe(screen.getByRole('main'))
    expect(screen.getByRole('main', { name: 'Enviar fatura' })).toBeTruthy()
  })

  test('fica onde está quando só os filtros da URL mudam', async () => {
    const router = open('/extrato')
    const link = screen.getByRole('link', { name: 'Extrato' })
    link.focus()

    await act(() => router.navigate('/extrato?categoria=1'))

    expect(router.state.location.search).toBe('?categoria=1')
    expect(document.activeElement).toBe(link)
  })

  test('o primeiro link da página pula para o conteúdo', () => {
    open('/extrato')

    const [first] = screen.getAllByRole('link')
    expect(first.textContent).toBe('Pular para o conteúdo')
    expect(first.getAttribute('href')).toBe(`#${screen.getByRole('main').id}`)
  })
})

test('se a Análise vazia quebra, "Enviar fatura" volta com o erro', () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  function EmptyThenBroken() {
    const [isBroken, setIsBroken] = useState(false)
    useReportStatements(false)
    if (isBroken) throw new Error('quebrou')
    return <button onClick={() => setIsBroken(true)}>Quebrar</button>
  }
  const [layout] = routes
  const [boundary] = layout.children!
  open('/', [
    {
      element: layout.element,
      children: [
        {
          errorElement: boundary.errorElement,
          children: [{ ...pages[0], element: <EmptyThenBroken /> } as RouteObject],
        },
      ],
    },
  ])
  expect(uploadLink()).toBeNull()

  fireEvent.click(screen.getByRole('button', { name: 'Quebrar' }))
  expect(screen.getByRole('alert').textContent).toContain('Algo deu errado')
  expect(uploadLink()).toBeTruthy()
})

test('uma página que quebra mostra o erro, com o título certo, e deixa sair dela', () => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  function Broken(): never {
    throw new Error('quebrou')
  }
  const [layout] = routes
  const [boundary] = layout.children!
  const [analysis, ...others] = pages
  open('/', [
    {
      element: layout.element,
      children: [
        {
          errorElement: boundary.errorElement,
          children: [{ ...analysis, element: <Broken /> } as RouteObject, ...others],
        },
      ],
    },
  ])

  expect(screen.getByRole('alert').textContent).toContain('Algo deu errado')
  expect(document.title).toBe('Algo deu errado · Cédula')
  expect(screen.getByRole('main', { name: 'Algo deu errado' })).toBeTruthy()

  fireEvent.click(screen.getByRole('link', { name: 'Extrato' }))
  expect(screen.queryByRole('alert')).toBeNull()
  expect(document.title).toBe('Extrato · Cédula')
  expect(screen.getByRole('main', { name: 'Extrato' })).toBeTruthy()
})
