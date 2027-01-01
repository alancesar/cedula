import { QueryClientProvider, useQuery } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { StrictMode } from 'react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { createQueryClient } from '@/lib/query-client'
import type { StatementPreview } from '@/lib/statements-api'
import { UploadPage } from '@/pages/UploadPage'

type Call = {
  path: string
  month: string | null
  replace: string | null
  body: string
  isAnswered: boolean
  answer: (body: unknown, status?: number) => Promise<void>
  fail: () => Promise<void>
}

/** Every request waits here until the test answers it, in any order. */
let calls: Call[]

beforeEach(() => {
  calls = []
  vi.stubGlobal('fetch', (url: string, init: RequestInit) => {
    let resolve!: (response: Response) => void
    let reject!: (error: Error) => void
    const promise = new Promise<Response>((onAnswer, onFailure) => {
      resolve = onAnswer
      reject = onFailure
    })
    const { pathname, searchParams } = new URL(url, 'http://localhost')
    const call: Call = {
      path: pathname,
      month: searchParams.get('month'),
      replace: searchParams.get('replace'),
      body: new TextDecoder().decode(init.body as ArrayBuffer),
      isAnswered: false,
      answer: (body, status = 200) => {
        call.isAnswered = true
        return act(async () => resolve(Response.json(body, { status })))
      },
      fail: () => {
        call.isAnswered = true
        return act(async () => reject(new TypeError('Failed to fetch')))
      },
    }
    calls.push(call)
    return promise
  })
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
  vi.unstubAllGlobals()
})

let reads: number

function Reader() {
  useQuery({ queryKey: ['any'], queryFn: () => ++reads })
  return null
}

function open() {
  reads = 0
  const router = createMemoryRouter(
    [
      { path: '/', element: <><Reader /><UploadPage /></> },
      { path: '/extrato', element: <p>Página do extrato</p> },
    ],
    { initialEntries: ['/'] },
  )
  render(
    <StrictMode>
      <QueryClientProvider client={createQueryClient()}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </StrictMode>,
  )
  return router
}

function preview(month: string, patch: Partial<StatementPreview> = {}): StatementPreview {
  return {
    situation: 'new',
    suggested_month: month,
    month,
    period_start: `${month}-02`,
    period_end: `${month}-28`,
    total_cents: 123456,
    transaction_count: 10,
    payment_count: 1,
    categorized_count: 5,
    uncategorized_count: 4,
    current_statement: null,
    ...patch,
  }
}

const current = (month: string) => ({
  id: 1,
  month,
  period_start: `${month}-02`,
  period_end: `${month}-28`,
  total_cents: 99900,
  transaction_count: 7,
})
const taken = (month: string) =>
  preview(month, { situation: 'month_imported', current_statement: current(month) })
const repeated = (month: string, storedIn = month) =>
  preview(month, { situation: 'repeated_file', current_statement: current(storedIn) })
const stored = (month: string, uncategorized_count = 4) => ({
  id: 9,
  ...preview(month, { uncategorized_count }),
})

const ofx = (name: string, content = name) => new File([content], name)
const fileInput = () => document.querySelector<HTMLInputElement>('input[type="file"]')!
const button = (name: string | RegExp) => screen.getByRole('button', { name })
const isBlocked = (element: HTMLElement) => element.getAttribute('aria-disabled') === 'true'
const imports = () => calls.filter(({ path }) => path === '/api/statements')
const importsSent = () => imports().map(({ body, month, replace }) => [body, month, replace])
const previewOf = (body: string) =>
  calls.findLast((call) => call.path.endsWith('/preview') && call.body === body && !call.isAnswered)!
const rowOf = (name: string) => screen.getByRole('rowheader', { name }).closest('tr')!
const names = () =>
  screen.getAllByRole('rowheader').map((header) => header.textContent)

async function pick(...files: File[]) {
  await act(async () => fireEvent.change(fileInput(), { target: { files } }))
}

/** Picks one file per name and answers its preview. */
async function pickAll(answers: Record<string, StatementPreview>) {
  await pick(...Object.keys(answers).map((name) => ofx(name)))
  for (const [name, answer] of Object.entries(answers)) await previewOf(name).answer(answer)
}

async function chooseMonth(name: string, label: string) {
  fireEvent.keyDown(within(rowOf(name)).getByRole('combobox'), { key: 'Enter' })
  await act(async () => fireEvent.keyDown(screen.getByRole('option', { name: label }), { key: 'Enter' }))
}

const tick = (name: string) => fireEvent.click(within(rowOf(name)).getByRole('checkbox'))

async function drop(files: File[]) {
  const event = new Event('drop', { bubbles: true, cancelable: true })
  Object.assign(event, {
    dataTransfer: {
      types: ['Files'],
      files,
      items: files.map(() => ({ webkitGetAsEntry: () => ({ isDirectory: false }) })),
    },
  })
  await act(async () => {
    document.body.dispatchEvent(event)
  })
}

describe('conferir', () => {
  test('aceita vários no seletor e pede uma prévia de cada, sem importar', async () => {
    open()
    expect(fileInput().multiple).toBe(true)
    await pick(ofx('b.ofx'), ofx('a.ofx'))

    expect(calls.map(({ path, month }) => [path, month])).toEqual([
      ['/api/statements/preview', null],
      ['/api/statements/preview', null],
    ])
    expect(screen.getByRole('status').textContent).toBe('Lendo as faturas…')
    expect(isBlocked(button('Importar faturas'))).toBe(true)
  })

  test('mostra as faturas em ordem de mês', async () => {
    open()
    await pickAll({ 'b.ofx': preview('2027-02'), 'a.ofx': preview('2027-01') })

    expect(names()).toEqual(['a.ofx', 'b.ofx'])
    const row = rowOf('a.ofx')
    expect(row.textContent).toContain('Janeiro de 2027')
    expect(row.textContent).toContain('1.234,56')
    expect(row.textContent).toContain('02/01 a 28/01 de 2027')
    expect(row.textContent).toContain('Nova')
    expect(isBlocked(button('Importar 2 faturas'))).toBe(false)
    expect(screen.getByRole('status').textContent).toBe('2 de 2 faturas prontas para importar.')
  })

  test('soltar vários também abre a lista', async () => {
    open()
    await drop([ofx('a.ofx'), ofx('b.ofx')])
    expect(names()).toEqual(['a.ofx', 'b.ofx'])
  })

  test('um problema em um arquivo não trava os outros', async () => {
    open()
    const big = ofx('grande.ofx')
    Object.defineProperty(big, 'size', { value: 5 * 1024 * 1024 + 1 })
    const unreadable = ofx('ilegivel.ofx')
    unreadable.arrayBuffer = () => Promise.reject(new DOMException('', 'NotReadableError'))
    await pick(big, unreadable, ofx('foto.ofx'), ofx('a.ofx'))
    await previewOf('foto.ofx').answer({ code: 'invalid_file', detail: 'Não é OFX.' }, 422)
    await previewOf('a.ofx').answer(preview('2027-01'))

    expect(rowOf('grande.ofx').textContent).toContain('O arquivo passa do limite de 5 MB.')
    expect(rowOf('ilegivel.ofx').textContent).toContain('Não foi possível ler o arquivo.')
    expect(rowOf('foto.ofx').textContent).toContain('Não é OFX.')
    fireEvent.click(button('Importar 1 fatura'))
    expect(importsSent()).toEqual([['a.ofx', '2027-01', 'false']])
  })

  test('uma prévia sem resposta pode ser repetida na linha', async () => {
    open()
    await pick(ofx('a.ofx'), ofx('b.ofx'))
    await previewOf('a.ofx').fail()
    await previewOf('b.ofx').answer(preview('2027-02'))
    fireEvent.click(within(rowOf('a.ofx')).getByRole('button', { name: /Tentar de novo/ }))
    await previewOf('a.ofx').answer(preview('2027-01'))
    expect(isBlocked(button('Importar 2 faturas'))).toBe(false)
  })

  test('arquivo já importado fica de fora e diz o mês em que está', async () => {
    open()
    await pickAll({ 'a.ofx': repeated('2027-01', '2026-12'), 'b.ofx': preview('2027-02') })
    expect(rowOf('a.ofx').textContent).toContain('Já importado na fatura de dezembro de 2026')
    fireEvent.click(button('Importar 1 fatura'))
    expect(importsSent()).toEqual([['b.ofx', '2027-02', 'false']])
  })

  test('de arquivos idênticos só o primeiro entra; sem ele, entra o outro', async () => {
    open()
    await pick(ofx('a.ofx', 'x'), ofx('copia.ofx', 'x'))
    for (const call of [...calls]) await call.answer(preview('2027-01'))
    expect(rowOf('copia.ofx').textContent).toContain('Idêntico a a.ofx')
    expect(button('Importar 1 fatura')).toBeTruthy()

    fireEvent.click(button('Remover a.ofx'))
    expect(rowOf('copia.ofx').textContent).toContain('Nova')
    expect(button('Importar 1 fatura')).toBeTruthy()
  })

  test('dois arquivos do mesmo mês ficam de fora até trocar o mês', async () => {
    open()
    await pickAll({ 'a.ofx': preview('2027-01'), 'b.ofx': preview('2027-01') })
    expect(rowOf('a.ofx').textContent).toContain('mesmo mês')
    expect(rowOf('b.ofx').textContent).toContain('mesmo mês')
    expect(isBlocked(button('Importar faturas'))).toBe(true)

    await chooseMonth('b.ofx', 'Fevereiro de 2027')
    expect(calls.at(-1)).toMatchObject({ body: 'b.ofx', month: '2027-02' })
    expect(isBlocked(button(/^Importar/))).toBe(true)
    await previewOf('b.ofx').answer(preview('2027-02', { suggested_month: '2027-01' }))
    fireEvent.click(button('Importar 2 faturas'))
    expect(importsSent()).toEqual([['a.ofx', '2027-01', 'false']])
  })

  test('remover durante a prévia descarta a resposta', async () => {
    open()
    await pick(ofx('a.ofx'), ofx('b.ofx'))
    await previewOf('b.ofx').answer(preview('2027-02'))
    const late = previewOf('a.ofx')
    fireEvent.click(button('Remover a.ofx'))
    await late.answer(preview('2027-01'))
    expect(names()).toEqual(['b.ofx'])
    expect(document.activeElement).toBe(button('Trocar arquivos'))
    expect(button('Importar 1 fatura')).toBeTruthy()
  })

  test('uma resposta antiga do mês não substitui a mais nova', async () => {
    open()
    await pickAll({ 'a.ofx': preview('2027-01'), 'b.ofx': preview('2027-03') })
    await chooseMonth('a.ofx', 'Fevereiro de 2027')
    const old = previewOf('a.ofx')
    await chooseMonth('a.ofx', 'Janeiro de 2027')
    await previewOf('a.ofx').answer(preview('2027-01'))
    await old.answer(preview('2027-02'))
    fireEvent.click(button('Importar 2 faturas'))
    expect(importsSent()).toEqual([['a.ofx', '2027-01', 'false']])
  })

  test('remover todas ou cancelar volta à tela vazia, com o foco no botão', async () => {
    open()
    await pickAll({ 'a.ofx': preview('2027-01'), 'b.ofx': preview('2027-02') })
    fireEvent.click(button('Remover a.ofx'))
    fireEvent.click(button('Remover b.ofx'))
    expect(document.activeElement).toBe(button('Escolher arquivo'))

    await pickAll({ 'a.ofx': preview('2027-01'), 'b.ofx': preview('2027-02') })
    fireEvent.click(button('Cancelar'))
    expect(document.activeElement).toBe(button('Escolher arquivo'))
    expect(imports()).toEqual([])
  })

  test('uma nova escolha troca a lista, e um arquivo só usa a tela de sempre', async () => {
    open()
    await pickAll({ 'a.ofx': preview('2027-01'), 'b.ofx': preview('2027-02') })
    await pick(ofx('c.ofx'), ofx('d.ofx'))
    expect(names()).toEqual(['c.ofx', 'd.ofx'])
    await pick(ofx('e.ofx'))
    await previewOf('e.ofx').answer(preview('2027-03'))
    expect(screen.queryByRole('table')).toBeNull()
    expect(button('Importar fatura')).toBeTruthy()
  })
})

describe('substituir', () => {
  test('só a linha marcada é substituída', async () => {
    open()
    await pickAll({
      'a.ofx': taken('2027-01'),
      'b.ofx': taken('2027-02'),
      'c.ofx': preview('2027-03'),
    })
    expect(rowOf('a.ofx').textContent).toContain('7 lançamentos, R$ 999,00')
    expect(button('Importar 1 fatura')).toBeTruthy()
    tick('b.ofx')
    fireEvent.click(button('Importar 2 faturas, substituindo 1'))
    await imports()[0].answer(stored('2027-02'), 201)
    await imports()[1].answer(stored('2027-03'), 201)

    expect(importsSent()).toEqual([
      ['b.ofx', '2027-02', 'true'],
      ['c.ofx', '2027-03', 'false'],
    ])
    expect(rowOf('b.ofx').textContent).toContain('Substituída')
  })

  test('trocar o mês desmarca', async () => {
    open()
    await pickAll({ 'a.ofx': taken('2027-01'), 'b.ofx': preview('2027-03') })
    tick('a.ofx')
    await chooseMonth('a.ofx', 'Fevereiro de 2027')
    await previewOf('a.ofx').answer(taken('2027-02'))
    expect(button('Importar 1 fatura')).toBeTruthy()
  })

  test('outra do mês que acabou de entrar é conferida de novo antes de poder substituir', async () => {
    open()
    await pickAll({ 'a.ofx': taken('2027-01'), 'b.ofx': taken('2027-01') })
    tick('a.ofx')
    fireEvent.click(button('Substituir 1 fatura'))
    await imports()[0].answer(stored('2027-01'), 201)

    expect(isBlocked(button('Importar faturas'))).toBe(true)
    await previewOf('b.ofx').answer(taken('2027-01'))
    expect(within(rowOf('b.ofx')).getByRole('checkbox').getAttribute('aria-checked')).toBe('false')
    expect(imports()).toHaveLength(1)
  })
})

describe('importar', () => {
  async function start(router = open()) {
    await pickAll({
      'c.ofx': preview('2027-03'),
      'a.ofx': preview('2027-01'),
      'b.ofx': preview('2027-02'),
    })
    button('Importar 3 faturas').focus()
    fireEvent.click(button('Importar 3 faturas'))
    return router
  }

  test('uma por vez, da mais antiga para a mais nova', async () => {
    await start()
    expect(importsSent()).toEqual([['a.ofx', '2027-01', 'false']])
    expect(button('Importando 1 de 3…')).toBe(document.activeElement)
    await imports()[0].answer(stored('2027-01', 3), 201)
    expect(imports()).toHaveLength(2)
    await imports()[1].answer(stored('2027-02', 0), 201)
    const before = reads
    await imports()[2].answer(stored('2027-03', 2), 201)

    expect(imports().map(({ body }) => body)).toEqual(['a.ofx', 'b.ofx', 'c.ofx'])
    expect(document.activeElement!.textContent).toBe(
      '3 faturas importadas5 lançamentos estão sem categoria.',
    )
    expect(within(rowOf('a.ofx')).getByRole('link').getAttribute('href')).toBe('/extrato?mes=2027-01')
    expect(reads).toBe(before + 1)
    expect(button('Enviar outros arquivos')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Cancelar' })).toBeNull()
  })

  test('enquanto importa, nada mais pode ser feito', async () => {
    await start()
    fireEvent.click(button('Importando 1 de 3…'))
    fireEvent.click(button('Remover c.ofx'))
    fireEvent.click(button('Cancelar'))
    await pick(ofx('outro.ofx'))
    await drop([ofx('x.ofx'), ofx('y.ofx')])
    expect(names()).toEqual(['a.ofx', 'b.ofx', 'c.ofx'])
    expect(calls).toHaveLength(4)
  })

  test('dois cliques começam uma vez', async () => {
    open()
    await pickAll({ 'a.ofx': preview('2027-01'), 'b.ofx': preview('2027-02') })
    const element = button('Importar 2 faturas')
    act(() => {
      element.click()
      element.click()
    })
    expect(imports()).toHaveLength(1)
  })

  test('para na primeira recusa e continua de onde parou', async () => {
    await start()
    await imports()[0].answer(stored('2027-01', 1), 201)
    await imports()[1].answer({ code: 'database_busy', detail: 'O banco está ocupado.' }, 503)

    expect(imports()).toHaveLength(2)
    expect(document.activeElement!.textContent).toContain('1 de 3 faturas importadas')
    expect(rowOf('a.ofx').textContent).toContain('Importada')
    expect(rowOf('b.ofx').textContent).toContain('O banco está ocupado.')
    expect(rowOf('c.ofx').textContent).toContain('Nova')
    expect(screen.queryByRole('button', { name: 'Cancelar' })).toBeNull()

    fireEvent.click(within(rowOf('b.ofx')).getByRole('button', { name: /Tentar de novo/ }))
    await previewOf('b.ofx').answer(preview('2027-02'))
    fireEvent.click(button('Importar 2 faturas'))
    await imports()[2].answer(stored('2027-02', 1), 201)
    await imports()[3].answer(stored('2027-03', 1), 201)
    expect(document.activeElement!.textContent).toBe(
      '3 faturas importadas3 lançamentos estão sem categoria.',
    )
  })

  test('um 409 refaz a prévia e nunca reenvia sozinho', async () => {
    await start()
    await imports()[0].answer({ code: 'month_imported', detail: 'x' }, 409)
    expect(imports()).toHaveLength(1)
    await previewOf('a.ofx').answer(taken('2027-01'))
    expect(rowOf('a.ofx').textContent).toContain('A situação mudou desde a prévia.')
    expect(within(rowOf('a.ofx')).getByRole('checkbox').getAttribute('aria-checked')).toBe('false')
    expect(button('Importar 2 faturas')).toBeTruthy()
  })

  test('sem resposta, pede para verificar antes de continuar', async () => {
    await start()
    await imports()[0].fail()
    expect(imports()).toHaveLength(1)
    expect(isBlocked(button('Importar 2 faturas'))).toBe(true)
    expect(screen.queryByRole('button', { name: 'Remover a.ofx' })).toBeNull()

    fireEvent.click(within(rowOf('a.ofx')).getByRole('button', { name: /Verificar/ }))
    await previewOf('a.ofx').answer(repeated('2027-01'))
    expect(rowOf('a.ofx').textContent).toContain('Importada')
    expect(isBlocked(button('Importar 2 faturas'))).toBe(false)
  })

  test('verificar diz quando ela não foi gravada', async () => {
    await start()
    await imports()[0].fail()
    fireEvent.click(within(rowOf('a.ofx')).getByRole('button', { name: /Verificar/ }))
    await previewOf('a.ofx').answer(preview('2027-01'))
    expect(rowOf('a.ofx').textContent).toContain('A fatura ainda não foi importada.')
    expect(button('Remover a.ofx')).toBeTruthy()
    expect(isBlocked(button('Importar 3 faturas'))).toBe(false)
  })

  test('trocar o mês durante a verificação não a dispensa', async () => {
    await start()
    await imports()[0].fail()
    fireEvent.click(within(rowOf('a.ofx')).getByRole('button', { name: /Verificar/ }))
    expect(within(rowOf('a.ofx')).queryByRole('combobox')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Remover a.ofx' })).toBeNull()
    await previewOf('a.ofx').fail()
    expect(isBlocked(button('Importar 2 faturas'))).toBe(true)
    expect(within(rowOf('a.ofx')).getByRole('button', { name: /Verificar/ })).toBeTruthy()
  })

  /** The replacement by a.ofx was lost, and b.ofx is for the same month. */
  async function loseReplacement() {
    open()
    await pickAll({ 'a.ofx': taken('2027-01'), 'b.ofx': taken('2027-01') })
    tick('a.ofx')
    fireEvent.click(button('Substituir 1 fatura'))
    await imports()[0].fail()
  }
  const verify = () =>
    fireEvent.click(within(rowOf('a.ofx')).getByRole('button', { name: /Verificar/ }))

  test('uma prévia pedida antes da verificação é refeita depois dela', async () => {
    await loseReplacement()
    const old = previewOf('b.ofx')
    verify()
    await previewOf('a.ofx').answer(repeated('2027-01'))
    await old.answer(taken('2027-01'))
    expect(within(rowOf('b.ofx')).queryByRole('checkbox')).toBeNull()
    expect(rowOf('b.ofx').textContent).toContain('Conferindo…')
    await previewOf('b.ofx').answer(taken('2027-01'))
    expect(within(rowOf('b.ofx')).getByRole('checkbox')).toBeTruthy()
  })

  test('uma prévia pronta antes da verificação também, e os dados são buscados de novo', async () => {
    await loseReplacement()
    await previewOf('b.ofx').answer(taken('2027-01'))
    verify()
    const before = reads
    await previewOf('a.ofx').answer(repeated('2027-01'))
    expect(rowOf('a.ofx').textContent).toContain('Substituída')
    expect(rowOf('b.ofx').textContent).toContain('Conferindo…')
    expect(reads).toBe(before + 1)
  })

  test('importa no mês escolhido, sem mover a linha', async () => {
    open()
    await pickAll({ 'a.ofx': preview('2027-01'), 'b.ofx': preview('2027-02') })
    await chooseMonth('a.ofx', 'Fevereiro de 2027')
    await previewOf('a.ofx').answer(preview('2027-02', { suggested_month: '2027-01' }))
    await chooseMonth('b.ofx', 'Março de 2027')
    await previewOf('b.ofx').answer(preview('2027-03', { suggested_month: '2027-02' }))
    fireEvent.click(button('Importar 2 faturas'))
    await imports()[0].answer(stored('2027-02'), 201)
    expect(importsSent()).toEqual([
      ['a.ofx', '2027-02', 'false'],
      ['b.ofx', '2027-03', 'false'],
    ])
  })

  test('a linha não muda de lugar quando o mês passa o de outra', async () => {
    open()
    await pickAll({ 'a.ofx': taken('2027-01'), 'b.ofx': preview('2027-01') })
    await chooseMonth('a.ofx', 'Fevereiro de 2027')
    await previewOf('a.ofx').answer(preview('2027-02'))
    expect(names()).toEqual(['a.ofx', 'b.ofx'])
  })

  test('não importa por uma mudança que ainda não apareceu', async () => {
    open()
    await pickAll({ 'a.ofx': taken('2027-01'), 'b.ofx': preview('2027-02') })
    const box = within(rowOf('a.ofx')).getByRole('checkbox')
    const element = button('Importar 1 fatura')
    act(() => {
      box.click()
      element.click()
    })
    expect(imports()).toEqual([])
    expect(button('Importar 2 faturas, substituindo 1')).toBeTruthy()
  })

  test('sair da página para depois da fatura em andamento', async () => {
    const router = await start()
    await act(async () => router.navigate('/extrato'))
    await imports()[0].answer(stored('2027-01'), 201)
    expect(imports()).toHaveLength(1)
  })
})
