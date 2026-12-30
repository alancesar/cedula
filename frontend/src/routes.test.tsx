import { QueryClientProvider } from '@tanstack/react-query'
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react'
import { createMemoryRouter, RouterProvider, type RouteObject } from 'react-router'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { AppLayout } from './components/AppLayout'
import { createQueryClient } from './lib/query-client'
import { pages, routes } from './routes'

beforeEach(() => {
  // The Análise placeholder asks for /api/health; these tests do not depend on it.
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

const uploadLink = () => screen.queryByRole('link', { name: 'Enviar fatura' })

const screens = [
  { path: '/', title: 'Análise', current: ['Análise'], upload: true },
  { path: '/extrato', title: 'Extrato', current: ['Extrato'], upload: true },
  { path: '/extrato/', title: 'Extrato', current: ['Extrato'], upload: true },
  { path: '/categorias', title: 'Categorias', current: ['Categorias'], upload: true },
  { path: '/enviar-fatura', title: 'Enviar fatura', current: [], upload: false },
  { path: '/nao-existe', title: 'Página não encontrada', current: [], upload: true },
  { path: '/extrato/nao-existe', title: 'Página não encontrada', current: [], upload: true },
]

describe.each(screens)('endereço $path', ({ path, title, current, upload }) => {
  test('abre direto, com um só título de página', () => {
    open(path)

    const headings = screen.getAllByRole('heading', { level: 1 })
    expect(headings.map((heading) => heading.textContent)).toEqual([title])
    expect(within(screen.getByRole('main')).getByRole('heading', { level: 1 })).toBeTruthy()
    expect(document.title).toBe(`${title} · Finance`)
    expect(screen.getByRole('main', { name: title })).toBeTruthy()
  })

  test('marca só o link da página atual', () => {
    open(path)

    expect(currentLinks()).toEqual(current)
  })

  test(upload ? 'mostra "Enviar fatura"' : 'esconde "Enviar fatura"', () => {
    open(path)

    expect(screen.getByRole('banner')).toBeTruthy()
    expect(uploadLink() !== null).toBe(upload)
  })
})

test('o cabeçalho leva a todas as páginas', () => {
  const router = open('/')
  const nav = screen.getByRole('navigation', { name: 'Principal' })

  for (const [name, path] of [
    ['Extrato', '/extrato'],
    ['Categorias', '/categorias'],
    ['Análise', '/'],
  ]) {
    fireEvent.click(within(nav).getByRole('link', { name }))
    expect(router.state.location.pathname).toBe(path)
    expect(screen.getByRole('heading', { level: 1 }).textContent).toBe(name)
    expect(document.title).toBe(`${name} · Finance`)
    expect(currentLinks()).toEqual([name])
  }

  fireEvent.click(uploadLink()!)
  expect(router.state.location.pathname).toBe('/enviar-fatura')
  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Enviar fatura')
})

describe('"Enviar fatura" depende de haver faturas só na Análise', () => {
  function openWith(path: string, hasStatements: boolean | undefined) {
    open(path, [
      { element: <AppLayout hasStatements={hasStatements} />, children: pages },
    ])
    expect(screen.getByRole('banner')).toBeTruthy()
  }

  test.each([
    ['/', false, false],
    ['/', true, true],
    ['/', undefined, true],
    ['/extrato', false, true],
    ['/categorias', false, true],
    ['/enviar-fatura', true, false],
  ])('em %s, com faturas = %s, aparece: %s', (path, hasStatements, visible) => {
    openWith(path, hasStatements)

    expect(uploadLink() !== null).toBe(visible)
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
  expect(document.title).toBe('Algo deu errado · Finance')
  expect(screen.getByRole('main', { name: 'Algo deu errado' })).toBeTruthy()

  fireEvent.click(screen.getByRole('link', { name: 'Extrato' }))
  expect(screen.queryByRole('alert')).toBeNull()
  expect(document.title).toBe('Extrato · Finance')
  expect(screen.getByRole('main', { name: 'Extrato' })).toBeTruthy()
})
