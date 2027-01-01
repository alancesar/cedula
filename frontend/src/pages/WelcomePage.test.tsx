import { focusManager, QueryClientProvider } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { StrictMode } from 'react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { createQueryClient } from '@/lib/query-client'
import type { Session } from '@/lib/session-api'
import { routes } from '@/routes'
import { analyzed } from './analysis-fakes'
import { group, line, summary } from './statement-fakes'

// An invented API with what these pages ask. The real one is checked against them
// in a browser.

let session: Session
let store: Record<string, ReturnType<typeof group>[]>
let edits: Record<string, unknown>[]
/** For the session's requests. */
let failure: 'down' | { code: string; detail: string } | null
let isHeld: boolean
/** What the list of statements waits for. */
let statementsGate: Promise<void> | null
let release: () => Promise<void>

beforeEach(() => {
  session = {
    mode: 'local',
    name: null,
    username: null,
    is_onboarded: false,
    offers_local_data: false,
  }
  store = {}
  edits = []
  failure = null
  isHeld = false
  statementsGate = null
  vi.stubGlobal('fetch', async (url: string, init: RequestInit = {}) => {
    const { pathname, searchParams } = new URL(url, 'http://localhost')
    if (pathname === '/api/session') {
      // A held reading comes late, with what was true when it was asked.
      const asked = session
      if (isHeld) {
        await new Promise<void>((resolve) => {
          release = async () => {
            isHeld = false
            await act(async () => resolve())
            await settle()
          }
        })
      }
      if (failure === 'down') throw new TypeError('Failed to fetch')
      if (failure) return Response.json(failure, { status: 422 })
      if (init.method === 'PATCH') {
        const edit = JSON.parse(init.body as string)
        edits.push(edit)
        for (const field of ['name', 'username']) {
          if (field in edit) edit[field] = edit[field].trim() || null
        }
        session = { ...session, ...edit }
        return Response.json(session)
      }
      return Response.json(asked)
    }
    if (pathname === '/api/statements') {
      await statementsGate
      return Response.json(Object.keys(store).map((month) => summary(month, store[month])))
    }
    if (pathname === '/api/analysis') return Response.json(analyzed(store, searchParams))
    if (pathname === '/api/categories/summary') {
      const empty = { merchant_count: 0, transaction_count: 0, month_count: 0, month_total_cents: 0 }
      return Response.json({
        month: null,
        categories: [
          { name: 'Mercado', is_system: false, ...empty },
          { name: 'Ajustes', is_system: true, ...empty },
        ],
      })
    }
    return Response.json({ code: 'unexpected', detail: 'Recusado.' }, { status: 404 })
  })
  vi.stubGlobal('scrollTo', vi.fn())
})

afterEach(() => {
  cleanup()
  focusManager.setFocused(undefined)
  vi.unstubAllGlobals()
})

/** Several turns: a page that leads to another only starts its requests after one. */
async function settle() {
  for (let turn = 0; turn < 4; turn++) {
    await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 5))))
  }
}

async function open(...entries: string[]) {
  const router = createMemoryRouter(routes, { initialEntries: entries })
  render(
    <StrictMode>
      <QueryClientProvider client={createQueryClient()}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </StrictMode>,
  )
  await settle()
  return router
}
type Router = Awaited<ReturnType<typeof open>>

const at = ({ state }: Router) => state.location.pathname + state.location.search
const step = () => screen.getByRole('heading', { level: 2 }).textContent
const field = (label: string) =>
  screen.getByRole<HTMLInputElement>('textbox', { name: `${label} (opcional)` })
const type = (label: string, value: string) =>
  fireEvent.change(field(label), { target: { value } })
async function press(name: string) {
  fireEvent.click(screen.getByRole('button', { name }))
  await settle()
}
async function pressEnter(label: string, options = {}) {
  fireEvent.keyDown(field(label), { key: 'Enter', ...options })
  await settle()
}
const identityLink = (name: string) =>
  within(screen.getByRole('banner')).queryByRole('link', { name })

// Who gets the welcome

test('quem nunca usou e abre a Análise vai para as boas-vindas', async () => {
  const router = await open('/extrato', '/')

  expect(at(router)).toBe('/boas-vindas')
  expect(screen.getByRole('heading', { level: 1 }).textContent).toBe('Boas-vindas')
  expect(step()).toBe('Como podemos chamar você?')
  expect(screen.getByText('Passo 1 de 3')).toBeTruthy()
  // Back must not come to an address that leads here again.
  await act(() => router.navigate(-1))
  expect(at(router)).toBe('/extrato')
})

test('quem já tem faturas não é levado para lá', async () => {
  store = { '2027-03': [group(line('Quitanda do Porto', 5230))] }

  const router = await open('/')

  expect(at(router)).toBe('/')
  expect(screen.getByRole('list', { name: 'Mês a mês' })).toBeTruthy()
})

test('quem saiu delas e importou não é levado de volta', async () => {
  const router = await open('/')
  expect(at(router)).toBe('/boas-vindas')
  await act(() => router.navigate('/enviar-fatura'))
  store = { '2027-03': [group(line('Quitanda do Porto', 5230))] }

  await act(() => router.navigate('/'))
  await settle()

  expect(session.is_onboarded).toBe(false)
  expect(at(router)).toBe('/')
  expect(screen.getByRole('list', { name: 'Mês a mês' })).toBeTruthy()
})

test('enquanto a leitura vazia é refeita, nada diz que não há fatura', async () => {
  const router = await open('/')
  await act(() => router.navigate('/enviar-fatura'))
  store = { '2027-03': [group(line('Quitanda do Porto', 5230))] }
  let answer = () => {}
  statementsGate = new Promise((resolve) => (answer = resolve))

  await act(() => router.navigate('/'))
  await settle()

  expect(at(router)).toBe('/')
  expect(screen.getByText('Carregando a análise…')).toBeTruthy()
  expect(screen.queryByText('Nenhuma fatura por aqui')).toBeNull()

  answer()
  await settle()
  expect(screen.getByRole('list', { name: 'Mês a mês' })).toBeTruthy()
})

test('se a leitura vazia não pode ser refeita, ela não leva para lá', async () => {
  const router = await open('/')
  await act(() => router.navigate('/enviar-fatura'))
  statementsGate = Promise.reject(new TypeError('Failed to fetch'))

  await act(() => router.navigate('/'))
  // The reading has a second try, one second later.
  await act(async () => void (await new Promise((resolve) => setTimeout(resolve, 1100))))
  await settle()

  expect(at(router)).toBe('/')
  expect(screen.getByRole('alert').textContent).toContain('Não foi possível atualizar')
})

test('quem saiu delas sem importar ainda volta para lá', async () => {
  const router = await open('/')
  await act(() => router.navigate('/extrato'))
  await settle()

  await act(() => router.navigate('/'))
  await settle()

  expect(at(router)).toBe('/boas-vindas')
})

test('quem já passou por elas vê a Análise vazia, e o endereço leva de volta', async () => {
  session.is_onboarded = true

  const router = await open('/boas-vindas')

  expect(at(router)).toBe('/')
  expect(screen.getAllByText('Nenhuma fatura por aqui').length).toBeGreaterThan(0)
})

test('os outros endereços abrem normalmente', async () => {
  for (const path of ['/extrato', '/categorias', '/enviar-fatura']) {
    const router = await open(path)
    expect(at(router)).toBe(path)
    cleanup()
  }
})

test('enquanto não se sabe, a Análise vazia não aparece', async () => {
  isHeld = true
  const router = await open('/')

  expect(at(router)).toBe('/')
  expect(screen.queryByText('Nenhuma fatura por aqui')).toBeNull()
  expect(screen.getByText('Carregando a análise…')).toBeTruthy()

  await release()
  expect(at(router)).toBe('/boas-vindas')
})

test('se a resposta não vem, a Análise vazia ainda leva ao envio', async () => {
  failure = 'down'

  const router = await open('/')

  expect(at(router)).toBe('/')
  expect(screen.getByRole('button', { name: 'Escolher arquivo OFX' })).toBeTruthy()
})

// The steps

test('os três passos gravam cada um o seu e levam o foco', async () => {
  const router = await open('/boas-vindas')
  type('Nome', ' Ana ')
  type('Usuário do Pocket ID', 'ana')

  await press('Continuar')

  expect(edits).toHaveLength(1)
  expect(session).toMatchObject({ name: 'Ana', username: 'ana', is_onboarded: false })
  expect(at(router)).toBe('/boas-vindas?passo=categorias')
  expect(step()).toBe('Suas categorias')
  expect(document.activeElement?.textContent).toBe('Suas categorias')
  expect(screen.getByRole('button', { name: 'Renomear Mercado' })).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Remover Ajustes' })).toBeNull()

  await press('Continuar')

  expect(at(router)).toBe('/boas-vindas?passo=fatura')
  expect(document.activeElement?.textContent).toBe('Sua primeira fatura')
  expect(edits).toHaveLength(1)
})

test('voltar e recarregar mantêm o que foi gravado', async () => {
  const router = await open('/boas-vindas')
  type('Nome', 'Ana')
  await press('Continuar')
  await press('Voltar')
  expect(field('Nome').value).toBe('Ana')
  await act(() => router.navigate(-1))
  expect(step()).toBe('Suas categorias')
  cleanup()

  await open('/boas-vindas?passo=categorias')
  expect(step()).toBe('Suas categorias')
  cleanup()

  await open('/boas-vindas')
  expect(field('Nome').value).toBe('Ana')
})

test('um passo que não existe é o primeiro', async () => {
  await open('/boas-vindas?passo=outro')

  expect(step()).toBe('Como podemos chamar você?')
})

test.each([
  ['', 'Pular boas-vindas'],
  ['?passo=categorias', 'Pular boas-vindas'],
  ['?passo=fatura', 'Enviar depois'],
])('em "%s", "%s" conclui e não pergunta de novo', async (search, name) => {
  const router = await open(`/boas-vindas${search}`)

  await press(name)

  expect(edits).toEqual([{ is_onboarded: true }])
  expect(at(router)).toBe('/')
  expect(screen.getByRole('button', { name: 'Escolher arquivo OFX' })).toBeTruthy()
  cleanup()
  expect(at(await open('/'))).toBe('/')
})

test('se pular não foi gravado, diz e continua ali', async () => {
  const router = await open('/boas-vindas')
  failure = 'down'

  await press('Pular boas-vindas')

  expect(at(router)).toBe('/boas-vindas')
  expect(screen.getByRole('alert').textContent).toContain('Não foi possível falar com o aplicativo')
  failure = null
  await press('Pular boas-vindas')
  expect(at(router)).toBe('/')
})

test('o aviso de que pular falhou não segue para o outro passo', async () => {
  await open('/boas-vindas')
  failure = 'down'
  await press('Pular boas-vindas')
  failure = null

  await press('Continuar')

  expect(step()).toBe('Suas categorias')
  expect(screen.queryByRole('alert')).toBeNull()
})

test('escolher o arquivo conclui e segue para o envio', async () => {
  const router = await open('/boas-vindas?passo=fatura')
  const input = document.querySelector<HTMLInputElement>('input[type=file]')!

  fireEvent.change(input, { target: { files: [new File(['x'], 'fatura.ofx')] } })
  await settle()

  expect(at(router)).toBe('/enviar-fatura')
  expect(edits).toEqual([{ is_onboarded: true }])
})

test('um campo recusado mostra o motivo, recebe o foco e mantém o texto', async () => {
  const router = await open('/boas-vindas')
  failure = { code: 'invalid_username', detail: 'Sem espaços.' }
  type('Usuário do Pocket ID', 'ana lima')

  await press('Continuar')

  const input = field('Usuário do Pocket ID')
  expect(at(router)).toBe('/boas-vindas')
  expect(input.getAttribute('aria-invalid')).toBe('true')
  expect(document.getElementById(input.getAttribute('aria-describedby')!)!.textContent).toBe(
    'Sem espaços.',
  )
  expect(document.activeElement).toBe(input)
  expect(input.value).toBe('ana lima')
  type('Usuário do Pocket ID', 'ana')
  expect(input.getAttribute('aria-invalid')).toBeNull()
})

test('Enter em qualquer campo continua', async () => {
  for (const label of ['Nome', 'Usuário do Pocket ID']) {
    const router = await open('/boas-vindas')
    // Held from before, or ending the composition of a character.
    await pressEnter(label, { repeat: true })
    await pressEnter(label, { isComposing: true })
    expect(at(router)).toBe('/boas-vindas')

    await pressEnter(label)

    expect(at(router)).toBe('/boas-vindas?passo=categorias')
    cleanup()
  }
  expect(edits).toHaveLength(2)
})

test('dois cliques enviam uma vez só', async () => {
  await open('/boas-vindas')
  isHeld = true
  const button = screen.getByRole('button', { name: 'Continuar' })
  fireEvent.click(button)
  await settle()
  fireEvent.click(screen.getByRole('button', { name: 'Salvando…' }))
  await pressEnter('Nome')

  await release()

  expect(edits).toHaveLength(1)
})

// Identificação

test('o cabeçalho leva à identificação, que mostra o que foi gravado', async () => {
  session = { ...session, is_onboarded: true }
  const router = await open('/extrato')

  fireEvent.click(identityLink('Identificação')!)
  await settle()
  expect(at(router)).toBe('/identificacao')
  type('Nome', '  Ana  ')
  await press('Salvar')

  expect(screen.getByText('Salvo.')).toBeTruthy()
  expect(field('Nome').value).toBe('Ana')
  expect(identityLink('Ana')?.getAttribute('aria-current')).toBe('page')
  expect(identityLink('Identificação')).toBeNull()
  // Only the welcome ends the welcome.
  expect(edits).toEqual([{ name: 'Ana', username: null }])
})

test('salvar mantém o foco, e "Salvo." só vale até a próxima mudança', async () => {
  await open('/identificacao')
  const button = screen.getByRole('button', { name: 'Salvar' })
  // Already there, or a screen reader may not say what comes into it.
  const saved = within(screen.getByRole('main')).getByRole('status')
  expect(saved.textContent).toBe('')
  button.focus()

  await press('Salvar')

  expect(document.activeElement).toBe(button)
  expect(saved.isConnected).toBe(true)
  expect(saved.textContent).toBe('Salvo.')

  type('Usuário do Pocket ID', 'ana lima')
  expect(saved.textContent).toBe('')
  failure = { code: 'invalid_username', detail: 'Sem espaços.' }
  await press('Salvar')
  expect(saved.textContent).toBe('')
  expect(screen.getByText('Sem espaços.')).toBeTruthy()
})

test('uma leitura de antes da mudança não a desfaz', async () => {
  await open('/identificacao')
  type('Nome', 'Ana')
  isHeld = true
  await act(async () => focusManager.setFocused(true))
  await settle()
  isHeld = false

  await press('Salvar')
  await release()

  expect(identityLink('Ana')).toBeTruthy()
})

test('sem resposta, a identificação diz isso e tenta de novo', async () => {
  failure = 'down'
  await open('/identificacao')
  expect(identityLink('Identificação')).toBeNull()
  expect(screen.getByRole('alert').textContent).toContain('Não foi possível falar com o aplicativo')

  failure = null
  await press('Tentar de novo')

  expect(field('Nome')).toBeTruthy()
})
