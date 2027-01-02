import { QueryClientProvider, type QueryClient } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { StrictMode } from 'react'
import { createMemoryRouter, RouterProvider, useBlocker } from 'react-router'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { AppLayout } from '@/components/AppLayout'
import { PageTitle } from '@/components/PageTitle'
import { resetLogin } from '@/lib/login'
import { createQueryClient } from '@/lib/query-client'
import type { Session } from '@/lib/session-api'
import { routes } from '@/routes'
import { analyzed } from './analysis-fakes'
import { group, line, summary } from './statement-fakes'

// An invented API with the login on. The real one is checked against it in a browser.

let session: Session
let isSignedIn: boolean
let store: Record<string, ReturnType<typeof group>[]>
/** Method and address of every change. */
let changes: string[]
let answers: Record<string, () => Response | Promise<Response>>
let client: QueryClient

const ana: Session = {
  mode: 'oidc',
  name: 'Ana',
  username: 'ana',
  is_onboarded: true,
  offers_local_data: false,
}
const march = () => ({ '2027-03': [group(line('Quitanda do Porto', 5230))] })

beforeEach(() => {
  resetLogin()
  session = ana
  isSignedIn = true
  store = march()
  changes = []
  answers = {}
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    const { pathname, searchParams } = new URL(url, 'http://localhost')
    const method = init.method ?? 'GET'
    if (method !== 'GET') changes.push(`${method} ${pathname}`)
    const answer = answers[`${method} ${pathname}`]
    if (answer) return answer()
    if (pathname === '/api/auth/logout') {
      isSignedIn = false
      return Response.json({ status: 'ok' })
    }
    if (!isSignedIn) {
      return Response.json(
        { code: 'login_required', detail: 'Entre para continuar.' },
        { status: 401 },
      )
    }
    if (pathname === '/api/session') {
      if (method === 'PATCH') session = { ...session, ...JSON.parse(init.body as string) }
      return Response.json(session)
    }
    if (pathname === '/api/auth/local-data') {
      session = { ...session, offers_local_data: false }
      store = march()
      return Response.json(session)
    }
    if (pathname === '/api/statements') {
      return Response.json(Object.keys(store).map((month) => summary(month, store[month])))
    }
    if (pathname === '/api/analysis') return Response.json(analyzed(store, searchParams))
    if (pathname === '/api/categories/summary') {
      return Response.json({ month: null, categories: [] })
    }
    return Response.json({ code: 'unexpected', detail: 'Recusado.' }, { status: 404 })
  })
  vi.stubGlobal('scrollTo', vi.fn())
})

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

async function settle() {
  for (let turn = 0; turn < 4; turn++) {
    await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 5))))
  }
}

async function open(path: string, table = routes) {
  client = createQueryClient()
  const router = createMemoryRouter(table, { initialEntries: [path] })
  render(
    <StrictMode>
      <QueryClientProvider client={client}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </StrictMode>,
  )
  await settle()
  return router
}
type Router = Awaited<ReturnType<typeof open>>

const at = ({ state }: Router) => state.location.pathname + state.location.search
const title = () => screen.getByRole('heading', { level: 1 }).textContent
const header = () => within(screen.getByRole('banner'))
const loginAddress = () =>
  screen.getByRole('link', { name: 'Entrar com Pocket ID' }).getAttribute('href')
async function press(name: string) {
  fireEvent.click(screen.getByRole('button', { name }))
  await settle()
}

// Who did not sign in

test.each([
  ['/', '/'],
  ['/extrato?mes=2027-03&tag=f%C3%A9rias', '/extrato?mes=2027-03&tag=f%C3%A9rias'],
  ['/boas-vindas', '/boas-vindas'],
  ['/nao-existe', '/nao-existe'],
  // Or it would come back to what went wrong before.
  ['/entrar?falha=expirou', '/'],
  ['/entrar', '/'],
])('sem login, "%s" pede para entrar e volta para "%s"', async (path, next) => {
  isSignedIn = false

  await open(path)

  expect(title()).toBe('Entrar')
  const address = new URL(loginAddress()!, 'http://localhost')
  expect(address.pathname).toBe('/api/auth/login')
  expect(address.searchParams.get('next')).toBe(next)
  // Nothing that would only ask for the login again.
  expect(header().queryAllByRole('link')).toEqual([])
  expect(screen.queryByRole('alert') !== null).toBe(path.includes('falha'))
})

test.each([
  ['recusado', 'não autorizou'],
  ['expirou', 'demorou demais'],
  ['indisponivel', 'não respondeu'],
  ['falhou', 'não aceitou'],
  ['outra-coisa', 'não aceitou'],
])('quando a entrada falha por "%s", diz o motivo', async (reason, text) => {
  isSignedIn = false

  await open(`/entrar?falha=${reason}`)

  const notice = screen.queryByRole('alert')
  expect(notice?.textContent).toContain('Não foi possível entrar')
  expect(notice?.textContent).toContain(text)
  expect(loginAddress()).toBe('/api/auth/login?next=%2F')
})

test('a tela de entrar mostra o logo no lugar da roseta sem tinta', async () => {
  isSignedIn = false
  await open('/')

  const button = await screen.findByRole('link', { name: 'Entrar com Pocket ID' })
  const note = button.closest('main')!

  // Decoration: the header already says the name.
  const logo = note.querySelector('img')!
  expect(logo.getAttribute('alt')).toBe('')
  expect(logo.getAttribute('src')).toContain('logo')
  expect(logo.classList).toContain('@max-[1024px]/note:hidden')
  expect(note.querySelector('svg[viewBox="0 0 380 380"], .rounded-full')).toBeNull()
  // In color, like the note of a month.
  expect(note.querySelectorAll('svg[stroke^="url("]')).toHaveLength(3)
  expect(note.querySelector('.border-dashed')).toBeNull()
  expect(note.querySelector('[class*="@container/note"]')!.classList).toContain('border-foreground')
})

test('quem já entrou não fica na tela de entrar', async () => {
  expect(at(await open('/entrar?falha=expirou'))).toBe('/')
})

// A session that ends

test('a sessão que acaba no meio do uso avisa da última alteração', async () => {
  const router = await open('/categorias')
  isSignedIn = false

  await act(() => router.navigate('/extrato?mes=2027-03'))
  await settle()

  expect(title()).toBe('Entrar')
  expect(screen.getByText(/última alteração pode não ter sido salva/)).toBeTruthy()
  expect(loginAddress()).toBe('/api/auth/login?next=%2Fextrato%3Fmes%3D2027-03')
  expect(document.activeElement).toBe(screen.getByRole('main'))
})

test('sem nada aberto antes, não fala em alteração', async () => {
  isSignedIn = false

  await open('/extrato')

  expect(screen.queryByText(/última alteração/)).toBeNull()
})

// Signing out

test('o cabeçalho mostra quem entrou, e Sair encerra', async () => {
  const router = await open('/extrato?mes=2027-03')
  expect(header().getByText('Ana')).toBeTruthy()
  expect(header().queryByRole('link', { name: 'Ana' })).toBeNull()

  await press('Sair')

  expect(changes).toEqual(['POST /api/auth/logout'])
  expect(title()).toBe('Entrar')
  expect(screen.getByText(/Você saiu/).textContent).toContain('Pocket ID continua')
  expect(screen.queryByText(/última alteração/)).toBeNull()
  // Nothing of the person stays in the page.
  expect(client.getQueryCache().getAll()).toEqual([])
  // Somebody else may be next: not at what this person was looking at, even after
  // loading the page again.
  expect(at(router)).toBe('/')
  expect(loginAddress()).toBe('/api/auth/login?next=%2F')
})

test('Sair limpa o endereço também com uma alteração sendo gravada', async () => {
  // As Extrato does, so that leaving it does not lose the change.
  function Saving() {
    useBlocker(true)
    return <PageTitle>Gravando</PageTitle>
  }
  const handle = { uploadLink: 'never' }
  const router = await open('/extrato?busca=Quitanda', [
    {
      element: <AppLayout />,
      children: [
        { path: 'extrato', element: <Saving />, handle },
        { index: true, element: null, handle },
      ],
    },
  ])

  await press('Sair')

  expect(title()).toBe('Entrar')
  expect(at(router)).toBe('/')
})

test('se Sair não funciona, diz e continua ali', async () => {
  await open('/extrato')
  answers['POST /api/auth/logout'] = () => Promise.reject(new TypeError('Failed to fetch'))

  await press('Sair')

  expect(header().getByRole('alert').textContent).toBe('Não foi possível sair. Tente de novo.')
  expect(title()).toBe('Extrato')
  delete answers['POST /api/auth/logout']
  await press('Sair')
  expect(title()).toBe('Entrar')
})

test('sem nome, mostra o usuário; sem nenhum, só Sair', async () => {
  session = { ...ana, name: null }
  await open('/extrato')
  expect(header().getByText('ana')).toBeTruthy()
  cleanup()

  session = { ...ana, name: null, username: null }
  await open('/extrato')
  expect(header().getByRole('button', { name: 'Sair' })).toBeTruthy()
})

test('sem login configurado, não há Sair', async () => {
  session = { ...ana, mode: 'local' }

  await open('/extrato')

  expect(header().queryByRole('button', { name: 'Sair' })).toBeNull()
  expect(header().getByRole('link', { name: 'Ana' })).toBeTruthy()
})

test('com login, a identificação vem do Pocket ID e não tem tela', async () => {
  expect(at(await open('/identificacao'))).toBe('/')
})

// The welcome, with a login

const isNew = () => {
  session = { ...ana, is_onboarded: false }
  store = {}
}

test('as boas-vindas não perguntam o que o Pocket ID já diz', async () => {
  isNew()

  const router = await open('/')

  expect(at(router)).toBe('/boas-vindas')
  expect(screen.getByText('Passo 1 de 2')).toBeTruthy()
  expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('Suas categorias')
  expect(screen.queryByRole('button', { name: 'Voltar' })).toBeNull()
  await press('Continuar')
  expect(screen.getByText('Passo 2 de 2')).toBeTruthy()
  await press('Voltar')
  expect(screen.getByText('Passo 1 de 2')).toBeTruthy()
})

const offered = () => {
  isNew()
  session.offers_local_data = true
}

test('os dados de antes do login são oferecidos, e o sim mostra as faturas', async () => {
  offered()
  const router = await open('/')
  expect(screen.getByText('Passo 1 de 3')).toBeTruthy()
  expect(screen.getByRole('heading', { level: 2 }).textContent).toBe(
    'Já há dados guardados nesta Cédula. São seus?',
  )
  // Skipping here would be a "no" that does not look like one.
  expect(screen.queryByRole('button', { name: 'Pular boas-vindas' })).toBeNull()

  await press('Sim, usar estes dados')

  expect(changes).toEqual(['PUT /api/auth/local-data'])
  expect(at(router)).toBe('/')
  expect(screen.getByRole('list', { name: 'Mês a mês' })).toBeTruthy()
})

test('o não começa do zero, sem vincular nada, e dá para voltar atrás', async () => {
  offered()
  const router = await open('/')

  await press('Não, começar do zero')

  expect(at(router)).toBe('/boas-vindas?passo=categorias')
  expect(changes).toEqual([])
  await press('Voltar')
  expect(screen.getByRole('button', { name: 'Sim, usar estes dados' })).toBeTruthy()
})

test('se o vínculo é recusado, diz o motivo e lê de novo o que vale', async () => {
  offered()
  const router = await open('/')
  answers['PUT /api/auth/local-data'] = () => {
    session = { ...session, offers_local_data: false }
    return Response.json(
      { code: 'data_has_owner', detail: 'Os dados já são de uma conta.' },
      { status: 409 },
    )
  }

  await press('Sim, usar estes dados')

  expect(screen.getByRole('alert').textContent).toContain('Os dados já são de uma conta.')
  expect(screen.getByText('Passo 1 de 2')).toBeTruthy()
  expect(at(router)).toBe('/boas-vindas')
  await press('Continuar')
  expect(screen.queryByRole('alert')).toBeNull()
})

test('dois cliques vinculam uma vez só', async () => {
  offered()
  await open('/')
  let release = () => {}
  answers['PUT /api/auth/local-data'] = () =>
    new Promise((resolve) => {
      release = () => resolve(Response.json({ ...session, offers_local_data: false }))
    })
  const button = screen.getByRole('button', { name: 'Sim, usar estes dados' })
  fireEvent.click(button)
  await settle()
  fireEvent.click(button)
  fireEvent.click(screen.getByRole('button', { name: 'Não, começar do zero' }))
  await settle()

  expect(changes).toHaveLength(1)
  release()
  await settle()
})
