import { QueryClientProvider } from '@tanstack/react-query'
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest'
import type { AnalysisOptions } from '@/lib/analysis-api'
import type { PeriodAnalytics } from '@/lib/analytics-api'
import { createQueryClient } from '@/lib/query-client'
import { routes } from '@/routes'

const sampleStatements = [
  {
    month: '2027-06',
    period_start: '2027-05-20',
    period_end: '2027-06-20',
    transaction_count: 20,
    total_cents: 676000,
    uncategorized_count: 0,
    pending_count: 0,
  },
  {
    month: '2027-05',
    period_start: '2027-04-20',
    period_end: '2027-05-20',
    transaction_count: 18,
    total_cents: 602000,
    uncategorized_count: 1,
    pending_count: 1,
  },
  {
    month: '2027-03',
    period_start: '2027-02-20',
    period_end: '2027-03-20',
    transaction_count: 15,
    total_cents: 614000,
    uncategorized_count: 0,
    pending_count: 0,
  },
  {
    month: '2027-01',
    period_start: '2026-12-20',
    period_end: '2027-01-20',
    transaction_count: 14,
    total_cents: 542000,
    uncategorized_count: 1,
    pending_count: 1,
  },
]

const sampleOptions: AnalysisOptions = {
  merchants: ['Mercado Alvorada', 'Padaria Aurora', 'Clínica Horizonte'],
  categories: ['Alimentação', 'Mercado', 'Saúde e beleza'],
  tags: ['viagem-serra', 'reforma'],
}

function makeAnalytics(overrides: Partial<PeriodAnalytics> = {}): PeriodAnalytics {
  return {
    period: {
      from_month: '2027-01',
      to_month: '2027-06',
      imported_months: ['2027-01', '2027-03', '2027-05', '2027-06'],
      missing_months: ['2027-02', '2027-04'],
    },
    total_cents: 2434000,
    average_cents: 608500,
    matched_count: 67,
    payment_count: 0,
    highest_month: { month: '2027-06', total_cents: 676000 },
    lowest_month: { month: '2027-01', total_cents: 542000 },
    months: [
      { month: '2027-01', total_cents: 542000, transaction_count: 14 },
      { month: '2027-03', total_cents: 614000, transaction_count: 15 },
      { month: '2027-05', total_cents: 602000, transaction_count: 18 },
      { month: '2027-06', total_cents: 676000, transaction_count: 20 },
    ],
    categories: [
      {
        name: 'Mercado',
        total_cents: 1200000,
        average_cents: 300000,
        percent: 49,
        transaction_count: 30,
      },
      {
        name: 'Alimentação',
        total_cents: 800000,
        average_cents: 200000,
        percent: 33,
        transaction_count: 25,
      },
      {
        name: 'Saúde e beleza',
        total_cents: 450000,
        average_cents: 112500,
        percent: 18,
        transaction_count: 10,
      },
    ],
    uncategorized: {
      total_cents: 16000,
      average_cents: 4000,
      percent: 1,
      transaction_count: 2,
      pending_count: 2,
    },
    adjustments: {
      name: 'Ajustes',
      total_cents: -32000,
      average_cents: -8000,
      percent: -1,
      transaction_count: 1,
    },
    category_evolution: {
      months: ['2027-01', '2027-03', '2027-05', '2027-06'],
      series: [
        {
          key: '=Mercado',
          name: 'Mercado',
          kind: 'category',
          total_cents: 1200000,
          points: [280000, 300000, 300000, 320000],
          category_count: 1,
        },
        {
          key: '=Alimentação',
          name: 'Alimentação',
          kind: 'category',
          total_cents: 800000,
          points: [180000, 210000, 200000, 210000],
          category_count: 1,
        },
      ],
      negative_total_cents: -32000,
    },
    tags: [
      {
        name: 'viagem-serra',
        total_cents: 384000,
        percent: 16,
        transaction_count: 10,
        month_count: 2,
      },
      {
        name: 'reforma',
        total_cents: 291000,
        percent: 12,
        transaction_count: 8,
        month_count: 3,
      },
    ],
    untagged: {
      total_cents: 1800000,
      percent: 74,
      transaction_count: 50,
    },
    merchants: [
      {
        name: 'Mercado Alvorada',
        total_cents: 900000,
        purchase_count: 12,
        average_ticket_cents: 75000,
        month_count: 4,
        percent: 37,
      },
      {
        name: 'Clínica Horizonte',
        total_cents: 450000,
        purchase_count: 3,
        average_ticket_cents: 150000,
        month_count: 2,
        percent: 18,
      },
      {
        name: 'Padaria Aurora',
        total_cents: 240000,
        purchase_count: 28,
        average_ticket_cents: 8571,
        month_count: 4,
        percent: 10,
      },
    ],
    top10_percent: 65,
    ...overrides,
  }
}

beforeEach(() => {
  vi.stubGlobal('scrollTo', vi.fn())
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
  document.title = ''
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function openAnalytics(
  path: string,
  handler: (url: URL) => Response,
) {
  vi.stubGlobal('fetch', (input: string) =>
    Promise.resolve(handler(new URL(input, 'http://localhost'))),
  )
  const router = createMemoryRouter(routes, { initialEntries: [path] })
  render(
    <QueryClientProvider client={createQueryClient()}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
  return router
}

describe('Análise por período (/analise)', () => {
  test('sem faturas importadas, mostra estado vazio e esconde Enviar fatura do cabeçalho', async () => {
    openAnalytics('/analise', (url) => {
      if (url.pathname === '/api/statements') return Response.json([])
      return Response.json({})
    })

    expect((await screen.findAllByText('Nenhuma fatura para analisar')).length).toBeGreaterThan(0)
    const header = screen.getByRole('banner')
    expect(within(header).queryByRole('link', { name: 'Enviar fatura' })).toBeNull()
  })

  test('renderiza os quatro blocos analíticos, lacunas, aviso de tags e nota de ajustes negativos', async () => {
    openAnalytics('/analise?de=2027-01&ate=2027-06', (url) => {
      if (url.pathname === '/api/statements') return Response.json(sampleStatements)
      if (url.pathname === '/api/analytics/filters') return Response.json(sampleOptions)
      if (url.pathname === '/api/analytics') return Response.json(makeAnalytics())
      return Response.json({})
    })

    expect(await screen.findByRole('heading', { name: 'Evolução mensal' })).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Evolução por categoria' })).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Por categoria' })).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Por tag' })).toBeTruthy()
    expect(screen.getByRole('heading', { name: 'Estabelecimentos no período' })).toBeTruthy()

    expect(screen.getByText('2 meses sem fatura')).toBeTruthy()
    expect(
      screen.getByText(
        'Um lançamento pode ter mais de uma tag; os valores não se somam ao total.',
      ),
    ).toBeTruthy()
    expect(
      screen.getByText(/Ajustes e estornos líquidos negativos .* não entram na pilha positiva/),
    ).toBeTruthy()
    expect(screen.getByText('Média mensal')).toBeTruthy()
    expect(screen.getByText('Maior mês')).toBeTruthy()
    expect(screen.getByText('Menor mês')).toBeTruthy()
  })

  test('alterna modos Barras/Linha, Empilhado/Linhas e ordenação de estabelecimentos', async () => {
    openAnalytics('/analise?de=2027-01&ate=2027-06', (url) => {
      if (url.pathname === '/api/statements') return Response.json(sampleStatements)
      if (url.pathname === '/api/analytics/filters') return Response.json(sampleOptions)
      if (url.pathname === '/api/analytics') return Response.json(makeAnalytics())
      return Response.json({})
    })

    // In Barras mode, clicking a non-highest month highlights ONLY that single bar.
    const monthlyHeading = await screen.findByRole('heading', { name: 'Evolução mensal' })
    const monthlySectionInitial = monthlyHeading.closest('section')!
    expect(
      monthlySectionInitial.querySelectorAll('svg line[stroke="var(--color-foreground)"]'),
    ).toHaveLength(1)
    fireEvent.click(monthlySectionInitial.querySelector('svg g[data-month="2027-01"]')!)
    expect(
      monthlySectionInitial.querySelectorAll('svg line[stroke="var(--color-foreground)"]'),
    ).toHaveLength(1)
    // Reset to 2027-06 before subsequent assertions.
    fireEvent.click(monthlySectionInitial.querySelector('svg g[data-month="2027-06"]')!)

    const lineBtn = await screen.findByRole('button', { name: 'Linha' })
    fireEvent.click(lineBtn)
    expect(lineBtn.getAttribute('aria-pressed')).toBe('true')
    // 2027-01, [2027-02 missing], 2027-03, [2027-04 missing], 2027-05, 2027-06:
    // Only 2027-05 -> 2027-06 forms a contiguous line segment (never bridging missing months).
    const monthlySection = screen.getByRole('heading', { name: 'Evolução mensal' }).closest('section')!
    expect(monthlySection.querySelectorAll('svg path')).toHaveLength(1)

    const linesBtn = screen.getByRole('button', { name: 'Linhas' })
    fireEvent.click(linesBtn)
    expect(linesBtn.getAttribute('aria-pressed')).toBe('true')
    // Two category series, each with 1 contiguous segment (2027-05 -> 2027-06).
    const categorySection = screen
      .getByRole('heading', { name: 'Evolução por categoria' })
      .closest('section')!
    expect(categorySection.querySelectorAll('svg path')).toHaveLength(2)

    // Both charts expose accessible month lists with clickable links to Resumo.
    const monthlyList = screen.getByRole('list', { name: 'Evolução mensal' })
    expect(within(monthlyList).getAllByRole('listitem')).toHaveLength(6)
    const categoryList = screen.getByRole('list', { name: 'Evolução por categoria' })
    expect(within(categoryList).getAllByRole('listitem')).toHaveLength(6)
    // Detail link stays mounted and reachable without holding hover.
    expect(within(monthlySection).getByRole('link', { name: /Abrir mês no Resumo/ })).toBeTruthy()
    expect(within(categorySection).getByRole('link', { name: /Abrir mês no Resumo/ })).toBeTruthy()

    // Hovering another month must NOT change the selected month; clicking MUST (in both charts).
    for (const section of [monthlySection, categorySection]) {
      const link = () => within(section).getByRole('link', { name: /Abrir mês no Resumo/ })
      expect(link().getAttribute('href')).toBe('/?mes=2027-06')
      const janSlot = section.querySelector('svg g[data-month="2027-01"]')!
      fireEvent.mouseEnter(janSlot)
      expect(link().getAttribute('href')).toBe('/?mes=2027-06')
      fireEvent.click(janSlot)
      expect(link().getAttribute('href')).toBe('/?mes=2027-01')
    }

    // Sort merchants by "Mais compras": Padaria Aurora (28 compras) moves to row 1!
    const table = screen.getByRole('table', { name: 'Estabelecimentos no período' })
    const firstRowBefore = within(table).getAllByRole('row')[1]
    expect(firstRowBefore.textContent).toContain('Mercado Alvorada')

    fireEvent.click(screen.getByRole('button', { name: 'Mais compras' }))
    const firstRowAfter = within(table).getAllByRole('row')[1]
    expect(firstRowAfter.textContent).toContain('Padaria Aurora')
  })

  test('clique em categoria ou tag atualiza filtros na URL e exibe chips removíveis', async () => {
    const router = openAnalytics('/analise?de=2027-01&ate=2027-06', (url) => {
      if (url.pathname === '/api/statements') return Response.json(sampleStatements)
      if (url.pathname === '/api/analytics/filters') return Response.json(sampleOptions)
      if (url.pathname === '/api/analytics') return Response.json(makeAnalytics())
      return Response.json({})
    })

    const catList = await screen.findByRole('list', { name: 'Por categoria' })
    fireEvent.click(within(catList).getByRole('button', { name: /Mercado/ }))
    expect(router.state.location.search).toContain('categoria=Mercado')

    const chips = await screen.findByRole('list', { name: 'Filtros ativos' })
    expect(chips.textContent).toContain('Categoria: Mercado')

    fireEvent.click(screen.getByRole('button', { name: 'Remover filtro Categoria: Mercado' }))
    expect(router.state.location.search).not.toContain('categoria=Mercado')
  })

  test('mostra recuperação clara quando o período na URL é inválido', async () => {
    const router = openAnalytics('/analise?de=2027-06&ate=2027-01', (url) => {
      if (url.pathname === '/api/statements') return Response.json(sampleStatements)
      if (url.pathname === '/api/analytics/filters') return Response.json(sampleOptions)
      if (url.pathname === '/api/analytics') {
        return Response.json(
          {
            code: 'invalid_period',
            detail: 'O mês inicial não pode vir depois do final.',
          },
          { status: 422 },
        )
      }
      return Response.json({})
    })

    expect(await screen.findByText('Período inválido')).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Usar últimos 6 meses' }))
    expect(router.state.location.search).toBe('')
  })

  test('atalho de período atualiza de/ate na URL e Só sem categoria limpa categorias ativas', async () => {
    const router = openAnalytics('/analise?de=2027-01&ate=2027-06&categoria=Mercado', (url) => {
      if (url.pathname === '/api/statements') return Response.json(sampleStatements)
      if (url.pathname === '/api/analytics/filters') return Response.json(sampleOptions)
      if (url.pathname === '/api/analytics') {
        const from = url.searchParams.get('from_month') ?? '2027-01'
        const to = url.searchParams.get('to_month') ?? '2027-06'
        const imported = sampleStatements
          .map((s) => s.month)
          .filter((m) => m >= from && m <= to)
          .reverse()
        return Response.json(
          makeAnalytics({
            period: { from_month: from, to_month: to, imported_months: imported, missing_months: [] },
          }),
        )
      }
      return Response.json({})
    })

    const btn3m = await screen.findByRole('button', { name: '3M' })
    fireEvent.click(btn3m)
    expect(router.state.location.search).toContain('de=2027-04&ate=2027-06')

    const btnYear = screen.getByRole('button', { name: 'Ano' })
    fireEvent.click(btnYear)
    expect(router.state.location.search).toContain('de=2027-01&ate=2027-12')
    expect(btnYear.getAttribute('aria-pressed')).toBe('true')

    fireEvent.click(screen.getByRole('button', { name: /Só .*sem categoria/ }))
    expect(router.state.location.search).toContain('sem-categoria=1')
    expect(router.state.location.search).not.toContain('categoria=Mercado')
  })

  test('recupera de filtro inexistente na URL com botão específico', async () => {
    const router = openAnalytics('/analise?de=2027-01&ate=2027-06&tag=antiga', (url) => {
      if (url.pathname === '/api/statements') return Response.json(sampleStatements)
      if (url.pathname === '/api/analytics/filters') return Response.json(sampleOptions)
      if (url.pathname === '/api/analytics') {
        return Response.json(
          { code: 'unknown_tag', detail: 'Esta tag não existe.' },
          { status: 404 },
        )
      }
      return Response.json({})
    })

    const clearTag = await screen.findByRole('button', { name: 'Ver todas as tags' })
    fireEvent.click(clearTag)
    expect(router.state.location.search).not.toContain('tag=antiga')
  })

  test('MultiPicker filtra opções e seleciona múltiplas categorias na URL', async () => {
    const router = openAnalytics('/analise?de=2027-01&ate=2027-06', (url) => {
      if (url.pathname === '/api/statements') return Response.json(sampleStatements)
      if (url.pathname === '/api/analytics/filters') return Response.json(sampleOptions)
      if (url.pathname === '/api/analytics') return Response.json(makeAnalytics())
      return Response.json({})
    })

    const catButton = await screen.findByRole('button', { name: 'Categorias' })
    fireEvent.click(catButton)
    const optionMercado = await screen.findByRole('option', { name: 'Mercado' })
    fireEvent.click(optionMercado)
    expect(router.state.location.search).toContain('categoria=Mercado')
  })

  test('mostra estado vazio filtrado com botão Limpar filtros e erro de rede com Tentar de novo', async () => {
    const router = openAnalytics('/analise?de=2027-01&ate=2027-06&tag=reforma', (url) => {
      if (url.pathname === '/api/statements') return Response.json(sampleStatements)
      if (url.pathname === '/api/analytics/filters') return Response.json(sampleOptions)
      if (url.pathname === '/api/analytics') {
        return Response.json(
          makeAnalytics({
            total_cents: 0,
            matched_count: 0,
            categories: [],
            tags: [],
            merchants: [],
            category_evolution: { months: [], series: [], negative_total_cents: 0 },
          }),
        )
      }
      return Response.json({})
    })

    expect(await screen.findByText('Nenhum lançamento com estes filtros')).toBeTruthy()
    fireEvent.click(screen.getAllByRole('button', { name: 'Limpar filtros' })[0])
    expect(router.state.location.search).not.toContain('tag=reforma')

    cleanup()
    let calls = 0
    openAnalytics('/analise', () => {
      calls += 1
      return new Response('erro', { status: 500 })
    })
    expect(await screen.findByRole('alert', {}, { timeout: 3000 })).toBeTruthy()
    const before = calls
    fireEvent.click(screen.getByRole('button', { name: 'Tentar de novo' }))
    expect(calls).toBeGreaterThan(before)
  })
})
