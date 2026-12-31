import { QueryClientProvider, useQuery } from '@tanstack/react-query'
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { StrictMode } from 'react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import { createQueryClient } from '@/lib/query-client'
import type { StatementPreview } from '@/lib/statements-api'
import { UploadPage } from './UploadPage'

type Call = {
  path: string
  month: string | null
  replace: string | null
  body: string
  contentType: string | null
  answer: (body: unknown, status?: number) => Promise<void>
  answerText: (text: string, status: number) => Promise<void>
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
    calls.push({
      path: pathname,
      month: searchParams.get('month'),
      replace: searchParams.get('replace'),
      body: new TextDecoder().decode(init.body as ArrayBuffer),
      contentType: new Headers(init.headers).get('content-type'),
      // Aborting is left out on purpose: a late answer must be harmless anyway.
      answer: (body, status = 200) => act(async () => resolve(Response.json(body, { status }))),
      answerText: (text, status) => act(async () => resolve(new Response(text, { status }))),
      fail: () => act(async () => reject(new TypeError('Failed to fetch'))),
    })
    return promise
  })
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
  vi.unstubAllGlobals()
})

function open() {
  const queryClient = createQueryClient()
  const router = createMemoryRouter(
    [
      { path: '/', element: <UploadPage /> },
      { path: '/extrato', element: <p>Página do extrato</p> },
    ],
    { initialEntries: ['/'] },
  )
  render(
    <StrictMode>
      <QueryClientProvider client={queryClient}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </StrictMode>,
  )
  return queryClient
}

const december: StatementPreview = {
  situation: 'new',
  suggested_month: '2026-12',
  month: '2026-12',
  period_start: '2026-11-18',
  period_end: '2026-12-18',
  total_cents: 1234567,
  transaction_count: 64,
  payment_count: 3,
  categorized_count: 11,
  uncategorized_count: 50,
  current_statement: null,
}

const current = {
  id: 1,
  month: '2026-12',
  period_start: '2026-11-18',
  period_end: '2026-12-18',
  total_cents: 1140146,
  transaction_count: 89,
}

const imported = { ...december, situation: 'month_imported', current_statement: current }
const repeated = { ...december, situation: 'repeated_file', current_statement: current }

function stored(month = '2026-12') {
  const { situation: _, suggested_month: __, current_statement: ___, ...statement } = december
  return { ...statement, id: 1, month }
}

const ofx = (name = 'fatura.ofx', content = 'conteúdo inventado') => new File([content], name)
const fileInput = () => document.querySelector<HTMLInputElement>('input[type="file"]')!
const button = (name: string | RegExp) => screen.getByRole('button', { name })
const isBlocked = (element: HTMLElement) => element.getAttribute('aria-disabled') === 'true'
const pageText = () => document.body.textContent
const imports = () => calls.filter(({ path }) => path === '/api/statements')

async function pick(file: File) {
  await act(async () => fireEvent.change(fileInput(), { target: { files: [file] } }))
}

async function pickAndPreview(answer: unknown = december) {
  await pick(ofx())
  await calls.at(-1)!.answer(answer)
}

async function chooseMonth(label: string) {
  fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Enter' })
  await act(async () => fireEvent.keyDown(screen.getByRole('option', { name: label }), { key: 'Enter' }))
}

async function drag(
  type: 'dragover' | 'drop',
  files: File[],
  { folder = false, target = document.body as Element } = {},
) {
  const event = new Event(type, { bubbles: true, cancelable: true })
  Object.assign(event, {
    dataTransfer: {
      types: ['Files'],
      files,
      items: files.map(() => ({ webkitGetAsEntry: () => ({ isDirectory: folder }) })),
    },
  })
  await act(async () => {
    target.dispatchEvent(event)
  })
  return event
}

describe('importar', () => {
  test('importa o arquivo e o mês da prévia', async () => {
    open()
    await pick(ofx('nubank.ofx', 'abc'))

    expect(calls).toHaveLength(1)
    expect(calls[0]).toMatchObject({
      path: '/api/statements/preview',
      month: null,
      body: 'abc',
      contentType: 'application/octet-stream',
    })
    await calls[0].answer(december)

    expect(pageText()).toContain('nubank.ofx')
    expect(pageText()).toContain('Período de 18/11 a 18/12 de 2026')
    expect(screen.getByText('R$ 12.345,67')).toBeTruthy()
    expect(screen.getByRole('combobox', { name: 'Mês da fatura' }).textContent).toBe('Dezembro de 2026')
    expect(pageText()).toContain('Sugerido pelo fim do período, em 18/12.')
    expect(imports()).toHaveLength(0)

    fireEvent.click(button('Importar fatura'))
    expect(imports()).toHaveLength(1)
    expect(imports()[0]).toMatchObject({
      month: '2026-12',
      replace: 'false',
      body: 'abc',
      contentType: 'application/octet-stream',
    })
    await imports()[0].answer(stored(), 201)

    expect(screen.getByText('Fatura de dezembro de 2026 importada')).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Ver fatura' }).getAttribute('href')).toBe(
      '/extrato?mes=2026-12',
    )
    expect(button('Enviar outro arquivo')).toBeTruthy()
  })

  test('dois cliques enviam uma vez', async () => {
    open()
    await pickAndPreview()
    const confirm = button('Importar fatura')

    // In one batch, so that React does not render between them.
    act(() => {
      confirm.click()
      confirm.click()
    })

    expect(imports()).toHaveLength(1)
  })

  test('o segundo clique de um clique duplo não confirma outra ação', async () => {
    open()
    await pickAndPreview(imported)

    fireEvent.click(button('Substituir fatura'), { detail: 2 })

    expect(imports()).toHaveLength(0)
  })

  test('enquanto importa, nada mais pode ser feito', async () => {
    open()
    await pickAndPreview()
    fireEvent.click(button('Importar fatura'))

    expect(isBlocked(button('Importando…'))).toBe(true)
    expect(isBlocked(button('Cancelar'))).toBe(true)
    fireEvent.click(button('Cancelar'))
    await pick(ofx('outro.ofx'))
    const event = await drag('drop', [ofx('outro.ofx')])

    expect(event.defaultPrevented).toBe(true)
    expect(calls).toHaveLength(2)
    expect(pageText()).toContain('fatura.ofx')
    expect(pageText()).not.toContain('outro.ofx')
  })

  test('depois de importar, os dados em cache são buscados de novo', async () => {
    const fetchTotal = vi.fn(async () => 1)
    function Total() {
      useQuery({ queryKey: ['total'], queryFn: fetchTotal, staleTime: Infinity })
      return null
    }
    const queryClient = open()
    render(
      <QueryClientProvider client={queryClient}>
        <Total />
      </QueryClientProvider>,
    )
    await waitFor(() => expect(fetchTotal).toHaveBeenCalledTimes(1))
    await pickAndPreview()
    fireEvent.click(button('Importar fatura'))
    expect(fetchTotal).toHaveBeenCalledTimes(1)
    await imports()[0].answer(stored(), 201)

    await waitFor(() => expect(fetchTotal).toHaveBeenCalledTimes(2))
  })
})

describe('mês', () => {
  test('trocar o mês atualiza a situação', async () => {
    open()
    await pickAndPreview()
    await chooseMonth('Novembro de 2026')

    expect(calls[1]).toMatchObject({ path: '/api/statements/preview', month: '2026-11' })
    await calls[1].answer({ ...imported, month: '2026-11', current_statement: { ...current, month: '2026-11' } })

    expect(screen.getByRole('alert').textContent).toContain('Novembro de 2026 já tem uma fatura')
    expect(button('Substituir fatura')).toBeTruthy()

    await chooseMonth('Janeiro de 2027')
    await calls[2].answer({ ...december, month: '2027-01' })

    expect(screen.queryByRole('alert')).toBeNull()
    expect(pageText()).toContain('1JAN')
    fireEvent.click(button('Importar fatura'))
    expect(imports()[0]).toMatchObject({ month: '2027-01', replace: 'false' })
  })

  test('uma resposta antiga não substitui a mais nova', async () => {
    open()
    await pickAndPreview()
    await chooseMonth('Novembro de 2026')
    await chooseMonth('Janeiro de 2027')

    await calls[2].answer({ ...december, month: '2027-01' })
    await calls[1].answer({ ...imported, month: '2026-11' })

    expect(screen.getByRole('combobox').textContent).toBe('Janeiro de 2027')
    expect(screen.queryByRole('alert')).toBeNull()
    fireEvent.click(button('Importar fatura'))
    expect(imports()[0]).toMatchObject({ month: '2027-01', replace: 'false' })
  })

  test('uma resposta antiga de outro arquivo também não', async () => {
    open()
    await pick(ofx('a.ofx', 'a'))
    await pick(ofx('b.ofx', 'b'))
    await calls[1].answer(december)
    await calls[0].answer(imported)

    expect(screen.queryByRole('alert')).toBeNull()
    fireEvent.click(button('Importar fatura'))
    expect(imports()[0]).toMatchObject({ body: 'b', replace: 'false' })
  })

  test('não importa enquanto a prévia do novo mês carrega', async () => {
    open()
    await pickAndPreview()
    await chooseMonth('Novembro de 2026')

    expect(isBlocked(button('Importar fatura'))).toBe(true)
    fireEvent.click(button('Importar fatura'))
    expect(imports()).toHaveLength(0)
  })

  test('diz qual era o mês sugerido depois de trocar', async () => {
    open()
    await pickAndPreview()
    await chooseMonth('Novembro de 2026')
    await calls[1].answer({ ...december, month: '2026-11' })

    expect(pageText()).toContain('O fim do período, em 18/12, sugere dezembro de 2026.')
  })
})

describe('mês já importado', () => {
  test('só substitui a partir do aviso', async () => {
    open()
    await pickAndPreview(imported)

    expect(screen.getByRole('alert').textContent).toBe(
      'Dezembro de 2026 já tem uma fatura' +
        'Substituir troca a fatura inteira. Lançamentos iguais mantêm suas categorias e tags; ' +
        'os demais entram como novos.',
    )
    expect(pageText()).toContain('Nova fatura, de 18/11 a 18/12 de 2026')
    expect(pageText()).toContain('Fatura atual, que será substituída')
    expect(pageText()).toContain('89 lançamentos, R$ 11.401,46')
    expect(imports()).toHaveLength(0)

    fireEvent.click(button('Substituir fatura'))
    expect(imports()[0]).toMatchObject({ month: '2026-12', replace: 'true' })
    expect(button('Substituindo…')).toBeTruthy()
    await imports()[0].answer(stored(), 201)

    expect(screen.getByText('Fatura de dezembro de 2026 substituída')).toBeTruthy()
  })

  test.each(['month_imported', 'import_conflict'])(
    'um 409 (%s) na importação refaz a prévia e não substitui sozinho',
    async (code) => {
      open()
      await pickAndPreview()
      button('Importar fatura').focus()
      fireEvent.click(button('Importar fatura'))
      await imports()[0].answer({ code, detail: 'Dezembro já tem uma fatura.' }, 409)

      expect(calls[2]).toMatchObject({ path: '/api/statements/preview', month: '2026-12' })
      await calls[2].answer(imported)

      expect(imports()).toHaveLength(1)
      expect(pageText()).toContain('A situação mudou desde a prévia. Confira de novo.')
      // Off the button, or the key that asked to import would now replace.
      expect(document.activeElement).toBe(screen.getByRole('alert'))
      fireEvent.click(button('Substituir fatura'))
      expect(imports()[1]).toMatchObject({ replace: 'true' })
    },
  )

  test('se a nova prévia depois do 409 falhar, dá para tentar de novo', async () => {
    open()
    await pickAndPreview()
    fireEvent.click(button('Importar fatura'))
    await imports()[0].answer({ code: 'month_imported', detail: 'x' }, 409)
    await calls[2].fail()

    fireEvent.click(button('Tentar de novo'))
    await calls[3].answer(imported)

    expect(button('Substituir fatura')).toBeTruthy()
    expect(pageText()).toContain('A situação mudou desde a prévia.')
    expect(imports()).toHaveLength(1)
  })

  test('conta um só lançamento no singular', async () => {
    open()
    await pickAndPreview({
      ...imported,
      transaction_count: 1,
      payment_count: 0,
      categorized_count: 1,
      uncategorized_count: 0,
      current_statement: { ...current, transaction_count: 1 },
    })

    expect(pageText()).toContain('1 lançamento, R$ 11.401,46')
    expect(pageText()).toContain('1lançamento1já categorizado0sem categoria')
  })
})

describe('arquivo repetido', () => {
  test('recusa arquivo repetido, sem data de envio', async () => {
    open()
    await pickAndPreview({ ...repeated, month: '2027-01' })

    // Where it is stored, not the month asked about.
    expect(screen.getByRole('alert').textContent).toBe(
      'Este arquivo já foi importadoEle é idêntico ao da fatura de dezembro de 2026.',
    )
    expect(pageText()).toContain('12DEZ')
    expect(pageText()).toContain('Já importada')
    expect(pageText()).toContain('Nada foi alterado.')
    expect(pageText()).not.toContain('enviado em')
    expect(screen.queryByRole('combobox')).toBeNull()
    expect(screen.queryByRole('button', { name: /Importar|Substituir/ })).toBeNull()
    expect(screen.getByRole('link', { name: 'Ver fatura' })).toBeTruthy()
  })

  test('"Ver fatura" abre o mês em que o arquivo está gravado', async () => {
    open()
    await pickAndPreview({ ...repeated, current_statement: { ...current, month: '2026-11' } })

    expect(screen.getByRole('link', { name: 'Ver fatura' }).getAttribute('href')).toBe(
      '/extrato?mes=2026-11',
    )
  })

  test('escolher outro arquivo abre o seletor', async () => {
    open()
    await pickAndPreview(repeated)
    const click = vi.spyOn(fileInput(), 'click')

    fireEvent.click(button('Escolher outro arquivo'))

    expect(click).toHaveBeenCalledOnce()
  })
})

test('explica os pagamentos na contagem', async () => {
  open()
  await pickAndPreview()

  expect(pageText()).toContain('64lançamentos11já categorizados50sem categoria')
  expect(pageText()).toContain('Dos 64 lançamentos, 3 são pagamentos e não entram no total.')
})

describe('erros', () => {
  test.each([
    ['invalid_file', 422, 'Escolher outro arquivo'],
    ['file_too_large', 413, 'Escolher outro arquivo'],
    ['invalid_month', 422, 'Escolher outro arquivo'],
    ['database_busy', 503, 'Tentar de novo'],
    ['database_not_ready', 503, 'Tentar de novo'],
    ['invalid_request', 422, 'Tentar de novo'],
    ['invalid_content_type', 415, 'Tentar de novo'],
  ])('a recusa %s mostra o texto da API e uma saída', async (code, status, exit) => {
    open()
    await pick(ofx())
    await calls[0].answer({ code, detail: 'Texto da API.' }, status)

    expect(screen.getByRole('alert').textContent).toContain('Texto da API.')
    expect(isBlocked(button(exit))).toBe(false)
    expect(isBlocked(button('Cancelar'))).toBe(false)
  })

  test('um mês recusado continua podendo ser trocado', async () => {
    open()
    await pickAndPreview()
    await chooseMonth('Novembro de 2026')
    await calls[1].answer({ code: 'invalid_month', detail: 'O mês não combina.' }, 422)

    expect(screen.getByRole('combobox').textContent).toBe('Novembro de 2026')
    await chooseMonth('Dezembro de 2026')
    await calls[2].answer(december)
    expect(isBlocked(button('Importar fatura'))).toBe(false)
  })

  test.each([
    ['rede', (call: Call) => call.fail()],
    ['proxy sem API', (call: Call) => call.answerText('', 500)],
  ])('sem resposta (%s) na prévia, tenta de novo', async (_name, fail) => {
    open()
    await pick(ofx())
    await fail(calls[0])
    expect(screen.getByRole('alert').textContent).toContain('Não foi possível falar com o aplicativo')

    fireEvent.click(button('Tentar de novo'))
    expect(isBlocked(button('Tentar de novo'))).toBe(true)
    await calls[1].answer(december)

    expect(isBlocked(button('Importar fatura'))).toBe(false)
    expect(imports()).toHaveLength(0)
  })

  test('banco ocupado na importação volta à prévia, sem reenviar sozinho', async () => {
    open()
    await pickAndPreview()
    fireEvent.click(button('Importar fatura'))
    await imports()[0].answer({ code: 'database_busy', detail: 'Banco ocupado.' }, 503)
    expect(screen.getByRole('alert').textContent).toContain('Banco ocupado.')

    fireEvent.click(button('Tentar de novo'))
    await calls[2].answer(december)

    expect(imports()).toHaveLength(1)
    expect(pageText()).toContain('A fatura ainda não foi importada.')
    expect(isBlocked(button('Importar fatura'))).toBe(false)
  })
})

describe('resposta da importação perdida', () => {
  test.each([
    ['importação', december, 'Fatura de dezembro de 2026 importada'],
    ['substituição', imported, 'Fatura de dezembro de 2026 substituída'],
  ])('%s: verificar diz que deu certo quando ela foi gravada', async (_name, preview, text) => {
    const queryClient = open()
    const invalidate = vi.spyOn(queryClient, 'invalidateQueries')
    await pickAndPreview(preview)
    fireEvent.click(button(/fatura$/))
    await imports()[0].fail()
    expect(screen.getByRole('alert').textContent).toContain('Não deu para confirmar a importação')
    expect(pageText()).not.toContain('Nada foi alterado')
    // Already: the user may leave without verifying.
    expect(invalidate).toHaveBeenCalledOnce()

    fireEvent.click(button('Verificar'))
    await calls[2].answer(repeated)

    expect(screen.getByText(text)).toBeTruthy()
    expect(pageText()).not.toContain('Este arquivo já foi importado')
    expect(pageText()).not.toContain('Já importada')
    expect(invalidate).toHaveBeenCalledTimes(2)
    expect(imports()).toHaveLength(1)
  })

  test('verificar diz que não foi importada quando ela não foi gravada', async () => {
    open()
    await pickAndPreview()
    fireEvent.click(button('Importar fatura'))
    await imports()[0].answerText('Internal Server Error', 500)
    fireEvent.click(button('Verificar'))
    await calls[2].answer(december)

    expect(pageText()).toContain('A fatura ainda não foi importada.')
    expect(imports()).toHaveLength(1)
    fireEvent.click(button('Importar fatura'))
    expect(imports()).toHaveLength(2)
  })

  test('se a verificação falhar, continua podendo verificar', async () => {
    open()
    await pickAndPreview()
    fireEvent.click(button('Importar fatura'))
    await imports()[0].fail()
    fireEvent.click(button('Verificar'))
    await calls[2].fail()
    fireEvent.click(button('Verificar'))
    await calls[3].answer(repeated)

    expect(screen.getByText('Fatura de dezembro de 2026 importada')).toBeTruthy()
  })
})

describe('resposta da importação perdida e arquivo em outro mês', () => {
  test.each([
    ['importação', december],
    ['substituição', imported],
  ])('%s: não diz que deu certo se o arquivo está em outro mês', async (_name, preview) => {
    open()
    await pickAndPreview(preview)
    fireEvent.click(button(/fatura$/))
    await imports()[0].fail()
    fireEvent.click(button('Verificar'))
    await calls[2].answer({ ...repeated, current_statement: { ...current, month: '2027-01' } })

    expect(screen.getByRole('alert').textContent).toBe(
      'Este arquivo já foi importadoEle é idêntico ao da fatura de janeiro de 2027.',
    )
    expect(pageText()).not.toMatch(/Fatura de .* (importada|substituída)/)
  })

  test('a importação perdida ainda conta depois de um 409', async () => {
    open()
    await pickAndPreview()
    fireEvent.click(button('Importar fatura'))
    await imports()[0].fail()
    fireEvent.click(button('Verificar'))
    // Not stored yet, but it is by the time of the second try.
    await calls[2].answer(december)
    fireEvent.click(button('Importar fatura'))
    await imports()[1].answer({ code: 'repeated_file', detail: 'x' }, 409)
    await calls[4].answer(repeated)

    expect(screen.getByText('Fatura de dezembro de 2026 importada')).toBeTruthy()
  })
})

describe('eventos que se cruzam', () => {
  /** A file whose reading ends when the test says so. */
  function slowFile(name: string, content: string) {
    const file = ofx(name)
    let finish!: () => void
    let fail!: () => void
    const reading = new Promise<ArrayBuffer>((resolve, reject) => {
      finish = () => resolve(new TextEncoder().encode(content).buffer)
      fail = () => reject(new DOMException('', 'NotReadableError'))
    })
    file.arrayBuffer = () => reading
    return { file, finish: () => act(async () => finish()), fail: () => act(async () => fail()) }
  }

  test('não importa o arquivo antigo depois que a prévia do novo começou', async () => {
    open()
    await pickAndPreview()
    const confirm = button('Importar fatura')
    const next = ofx('novo.ofx')
    next.arrayBuffer = () => Promise.resolve(new ArrayBuffer(1))

    // In one batch, so that React does not render between them.
    await act(async () => {
      fireEvent.change(fileInput(), { target: { files: [next] } })
      while (calls.length < 2) await Promise.resolve()
      confirm.click()
    })

    expect(imports()).toHaveLength(0)
    await calls[1].answer(december)
    expect(pageText()).toContain('novo.ofx')
    expect(isBlocked(button('Importar fatura'))).toBe(false)
  })

  test('não substitui por uma prévia que ainda não apareceu', async () => {
    open()
    await pickAndPreview()
    const confirm = button('Importar fatura')
    const next = ofx('novo.ofx')
    next.arrayBuffer = () => Promise.resolve(new ArrayBuffer(1))

    // In one batch, so that the warning is not on screen when the click comes.
    await act(async () => {
      fireEvent.change(fileInput(), { target: { files: [next] } })
      while (calls.length < 2) await Promise.resolve()
      await calls[1].answer(imported)
      await new Promise((resolve) => setTimeout(resolve, 10))
      expect(screen.queryByRole('alert')).toBeNull()
      confirm.click()
    })

    expect(imports()).toHaveLength(0)
    expect(screen.getByRole('alert').textContent).toContain('já tem uma fatura')
    expect(isBlocked(button('Substituir fatura'))).toBe(false)
  })

  test('não importa depois de cancelar', async () => {
    open()
    await pickAndPreview()
    const [cancel, confirm] = [button('Cancelar'), button('Importar fatura')]
    act(() => {
      cancel.click()
      confirm.click()
    })

    expect(imports()).toHaveLength(0)
    expect(button('Escolher arquivo')).toBeTruthy()
  })

  test('uma falha antiga da prévia é ignorada', async () => {
    open()
    await pickAndPreview()
    await chooseMonth('Novembro de 2026')
    await chooseMonth('Janeiro de 2027')
    await calls[2].answer({ ...december, month: '2027-01' })
    await calls[1].fail()

    expect(screen.queryByRole('alert')).toBeNull()
    expect(isBlocked(button('Importar fatura'))).toBe(false)
  })

  test('uma prévia cancelada não volta à tela', async () => {
    open()
    await pick(ofx())
    fireEvent.click(button('Cancelar'))
    await calls[0].answer(december)

    expect(button('Escolher arquivo')).toBeTruthy()
    expect(pageText()).not.toContain('12.345,67')
  })

  test('vale o último arquivo escolhido, não o último a ser lido', async () => {
    open()
    const [slow, fast] = [slowFile('a.ofx', 'a'), slowFile('b.ofx', 'b')]
    await pick(slow.file)
    await pick(fast.file)
    await fast.finish()
    await slow.finish()

    expect(calls.map(({ body }) => body)).toEqual(['b'])
    expect(pageText()).toContain('b.ofx')
  })

  test('a falha ao ler um arquivo já trocado é ignorada', async () => {
    open()
    const [slow, fast] = [slowFile('a.ofx', 'a'), slowFile('b.ofx', 'b')]
    await pick(slow.file)
    await pick(fast.file)
    await fast.finish()
    await slow.fail()

    expect(screen.queryByRole('alert')).toBeNull()
  })

  test('cancelar também descarta um arquivo ainda sendo lido', async () => {
    open()
    await pickAndPreview()
    const slow = slowFile('b.ofx', 'b')
    await pick(slow.file)
    fireEvent.click(button('Cancelar'))
    await slow.finish()

    expect(calls).toHaveLength(1)
    expect(button('Escolher arquivo')).toBeTruthy()
  })

  test('um arquivo lido durante a importação não toma o lugar dela', async () => {
    open()
    await pickAndPreview()
    const slow = slowFile('b.ofx', 'b')
    await pick(slow.file)
    fireEvent.click(button('Importar fatura'))
    await slow.finish()
    expect(button('Importando…')).toBeTruthy()
    await imports()[0].answer(stored(), 201)

    expect(calls).toHaveLength(2)
    expect(screen.getByText('Fatura de dezembro de 2026 importada')).toBeTruthy()
  })
})

test('segurar Enter não aciona o botão de novo', async () => {
  open()
  await pickAndPreview()

  // fireEvent returns false when the default action, the click, is prevented.
  expect(fireEvent.keyDown(button('Importar fatura'), { key: 'Enter' })).toBe(true)
  expect(fireEvent.keyDown(button('Importar fatura'), { key: 'Enter', repeat: true })).toBe(false)
})

describe('escolher e soltar', () => {
  test('o botão abre o seletor de arquivos', () => {
    open()
    const click = vi.spyOn(fileInput(), 'click')
    fireEvent.click(button('Escolher arquivo'))

    expect(click).toHaveBeenCalledOnce()
    expect(fileInput().accept).toBe('.ofx')
  })

  test('o seletor é esvaziado, para aceitar o mesmo arquivo de novo', async () => {
    open()
    const reset = vi.spyOn(fileInput(), 'value', 'set')
    await pickAndPreview()
    expect(reset).toHaveBeenCalledWith('')

    fireEvent.click(button('Cancelar'))
    await pick(ofx())
    expect(calls).toHaveLength(2)
  })

  test('fechar o seletor sem escolher mantém o arquivo', async () => {
    open()
    await pickAndPreview()
    await act(async () => fireEvent.change(fileInput(), { target: { files: [] } }))

    expect(calls).toHaveLength(1)
    expect(isBlocked(button('Importar fatura'))).toBe(false)
  })

  test('solta um arquivo', async () => {
    open()
    expect((await drag('dragover', [ofx()])).defaultPrevented).toBe(true)
    expect(pageText()).toContain('Solte para conferir')
    await drag('drop', [ofx('solto.ofx', 'solto')])

    expect(calls[0]).toMatchObject({ body: 'solto', month: null })
    expect(pageText()).toContain('solto.ofx')
    expect(pageText()).not.toContain('Solte para conferir')
  })

  test.each([
    ['uma pasta', [ofx('pasta')], true, 'Isso é uma pasta. Solte o arquivo OFX.'],
    [
      'uma pasta entre os arquivos',
      [ofx('a.ofx'), ofx('pasta')],
      true,
      'Há uma pasta entre os arquivos. Solte só os arquivos OFX.',
    ],
  ])('recusa %s e mantém a prévia', async (_name, files, folder, text) => {
    open()
    await pickAndPreview()
    await drag('drop', files, { folder })

    expect(screen.getByRole('alert').textContent).toBe(text)
    expect(calls).toHaveLength(1)
    fireEvent.click(button('Importar fatura'))
    expect(imports()).toHaveLength(1)
  })

  test('vários arquivos trocam a prévia pela lista, sem importar', async () => {
    open()
    await pickAndPreview()
    await drag('drop', [ofx('a.ofx', 'a'), ofx('b.ofx', 'b')])

    expect(screen.getAllByRole('rowheader')).toHaveLength(2)
    expect(calls.slice(1).map(({ path, body }) => [path, body])).toEqual([
      ['/api/statements/preview', 'a'],
      ['/api/statements/preview', 'b'],
    ])
  })

  test('durante a importação, vários arquivos não tomam o lugar dela', async () => {
    open()
    await pickAndPreview()
    fireEvent.click(button('Importar fatura'))
    await drag('drop', [ofx('a.ofx'), ofx('b.ofx')])
    expect(button('Importando…')).toBeTruthy()
    expect(calls).toHaveLength(2)
  })

  test('recusa um arquivo grande demais sem enviar', async () => {
    open()
    const file = ofx()
    Object.defineProperty(file, 'size', { value: 5 * 1024 * 1024 + 1 })
    await pick(file)

    expect(screen.getByRole('alert').textContent).toBe('O arquivo passa do limite de 5 MB.')
    expect(calls).toHaveLength(0)
  })

  test('avisa quando não consegue ler o arquivo', async () => {
    open()
    const file = ofx()
    file.arrayBuffer = () => Promise.reject(new DOMException('', 'NotReadableError'))
    await pick(file)

    expect(screen.getByRole('alert').textContent).toBe(
      'Não foi possível ler o arquivo. Escolha de novo.',
    )
  })

  test('soltar em qualquer lugar não sai da página', async () => {
    open()
    const event = await drag('drop', [ofx()], { target: document.documentElement })

    expect(event.defaultPrevented).toBe(true)
    expect(calls).toHaveLength(1)
  })
})

describe('foco e avisos', () => {
  test('cancelar limpa a tela e volta ao botão do arquivo', async () => {
    open()
    await pickAndPreview()
    button('Cancelar').focus()
    fireEvent.click(button('Cancelar'))

    expect(document.activeElement).toBe(button('Escolher arquivo'))
    expect(pageText()).not.toContain('12.345,67')
    expect(calls).toHaveLength(1)
  })

  test('o resultado recebe o foco', async () => {
    open()
    await pickAndPreview()
    button('Importar fatura').focus()
    fireEvent.click(button('Importar fatura'))
    expect(document.activeElement).toBe(button('Importando…'))
    await imports()[0].answer(stored(), 201)

    expect(document.activeElement!.textContent).toContain('Fatura de dezembro de 2026 importada')
  })

  test('se o controle em foco some, o foco vai para o aviso', async () => {
    open()
    await pickAndPreview()
    button('Importar fatura').focus()
    fireEvent.click(button('Importar fatura'))
    await imports()[0].answer({ code: 'repeated_file', detail: 'x' }, 409)
    await calls[2].answer(repeated)

    expect(document.activeElement).toBe(screen.getByRole('alert'))
  })

  test('anuncia o andamento e a prévia', async () => {
    open()
    const status = screen.getByRole('status')
    expect(status.textContent).toBe('')
    await pick(ofx())
    expect(status.textContent).toBe('Lendo a fatura…')
    await calls[0].answer(december)
    expect(status.textContent).toBe(
      'Prévia pronta: dezembro de 2026, 64 lançamentos, R$ 12.345,67.',
    )
    await chooseMonth('Novembro de 2026')
    expect(status.textContent).toBe('Conferindo o mês…')
  })
})
