import { useRef } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link, useSearchParams } from 'react-router'
import { AnalyticsFilterBar } from '@/components/analytics/AnalyticsFilterBar'
import { CategoryEvolutionChart } from '@/components/analytics/CategoryEvolutionChart'
import { MonthlyEvolutionChart } from '@/components/analytics/MonthlyEvolutionChart'
import { PeriodDistribution } from '@/components/analytics/PeriodDistribution'
import { PeriodMerchants } from '@/components/analytics/PeriodMerchants'
import { PeriodNote } from '@/components/analytics/PeriodNote'
import { InklessNote } from '@/components/cedula/Cedula'
import { ClearButton, Message } from '@/components/Message'
import { Notice } from '@/components/Notice'
import { PageTitle } from '@/components/PageTitle'
import { Button } from '@/components/ui/button'
import { analyticsViewQuery, type AnalyticsView } from '@/lib/analytics-api'
import {
  isAnalyticsFiltered,
  readAnalyticsFilters,
  resolveRange,
  toggleFilterValue,
  writeAnalyticsFilters,
  type AnalyticsFilters,
} from '@/lib/analytics-link'
import { errorText } from '@/lib/error-text'
import { useReportStatements } from '@/lib/has-statements'
import { formatAmount } from '@/lib/money'
import { sameTag } from '@/lib/tag-name'
import type { UnknownFilter } from '@/lib/transactions-api'
import { unknownFilterText } from '@/lib/unknown-filter-text'
import { useRowFocus } from '@/lib/use-row-focus'
import { cn } from '@/lib/utils'

const seeAll: Record<UnknownFilter, string> = {
  merchant: 'Ver todos os estabelecimentos',
  category: 'Ver todas as categorias',
  tag: 'Ver todas as tags',
}

export function AnalyticsPage() {
  const [params, setParams] = useSearchParams()
  const filters = readAnalyticsFilters(params)
  const { data, error, refetch, isFetching, isPlaceholderData } = useQuery({
    ...analyticsViewQuery(filters),
    placeholderData: (previous: AnalyticsView | undefined) =>
      previous?.analytics ? previous : undefined,
  })
  useReportStatements(data && data.statements.length > 0)

  const merchantRef = useRef<HTMLButtonElement>(null)
  const categoryRef = useRef<HTMLButtonElement>(null)
  const tagRef = useRef<HTMLButtonElement>(null)
  const refs = { merchant: merchantRef, category: categoryRef, tag: tagRef }
  const { pageRef, resultRef, onFocus } = useRowFocus()

  function change(changes: Partial<AnalyticsFilters>) {
    setParams(writeAnalyticsFilters({ ...filters, ...changes }), { preventScrollReset: true })
  }

  function clearFilters() {
    change({ merchants: [], categories: [], tags: [], uncategorized: false })
    merchantRef.current?.focus()
  }

  const analytics = data?.analytics
  const range = data?.range
  const isEmpty = data?.statements.length === 0
  const isFiltered = data !== undefined && isAnalyticsFiltered(data.filters)
  const hasSpending =
    analytics !== null &&
    analytics !== undefined &&
    analytics.matched_count > analytics.payment_count
  const failure = error && errorText(error, 'Não foi possível mostrar a análise')
  const dimmed = isPlaceholderData ? 'opacity-50' : undefined
  const retry = (
    <Button aria-disabled={isFetching} onClick={() => void refetch()} className="mt-3">
      Tentar de novo
    </Button>
  )

  const status = !isPlaceholderData
    ? analytics?.period && hasSpending
      ? `Período de ${analytics.period.from_month} a ${analytics.period.to_month}, somando R$ ${formatAmount(analytics.total_cents)}`
      : isEmpty
        ? 'Nenhuma fatura para analisar'
        : ''
    : 'Atualizando análise…'

  return (
    <div className="-mt-10" ref={pageRef} onFocus={onFocus}>
      <PageTitle isHidden>Análise</PageTitle>
      <p role="status" className="sr-only">
        {status}
      </p>

      <div
        ref={resultRef}
        tabIndex={-1}
        role="group"
        aria-label="Análise do período"
        aria-busy={isPlaceholderData}
        className="flex flex-col outline-none"
      >
        {data && error && (
          <div className="pb-5">
            <Notice role="alert" title="Não foi possível atualizar">
              <p>Os dados podem estar desatualizados.</p>
              {retry}
            </Notice>
          </div>
        )}

        {isEmpty ? (
          <InklessNote>
            <p className="font-display text-[52px]/[58px] font-extrabold tracking-[-0.02em]">
              Nenhuma fatura para analisar
            </p>
            <p className="text-[17px]/6.5 text-muted-foreground">
              Envie as faturas fechadas do cartão para acompanhar a evolução mensal, categorias,
              tags e estabelecimentos ao longo do tempo.
            </p>
            <div className="pt-2">
              <Button asChild size="lg">
                <Link to="/enviar-fatura">Enviar fatura</Link>
              </Button>
            </div>
          </InklessNote>
        ) : !data && !failure ? (
          <Loading />
        ) : !data && failure ? (
          <Notice role="alert" title={failure.title}>
            <p>{failure.text}</p>
            {retry}
          </Notice>
        ) : (
          <>
            {analytics && range && data && (
              <div className={dimmed}>
                <PeriodNote
                  analytics={analytics}
                  range={resolveRange(filters, data.statements) ?? range}
                  statements={data.statements}
                  onRangeChange={({ from, to }) => change({ from, to })}
                />
              </div>
            )}

            <AnalyticsFilterBar
              filters={filters}
              options={data?.options ?? undefined}
              isError={data ? data.options === null : error !== null}
              uncategorized={analytics?.uncategorized}
              onChange={change}
              onClear={clearFilters}
              refs={refs}
              dimmed={dimmed}
            />

            {data?.invalidPeriod && (
              <div className="pt-6">
                <Message title="Período inválido">
                  <p className="text-muted-foreground">{data.invalidPeriod}</p>
                  <Button onClick={() => change({ from: null, to: null })}>
                    Usar últimos 6 meses
                  </Button>
                </Message>
              </div>
            )}

            {data?.unknownFilter && (
              <div className="pt-6">
                <Message title={unknownFilterText[data.unknownFilter]}>
                  <Button
                    onClick={() => {
                      const key =
                        data.unknownFilter === 'merchant'
                          ? 'merchants'
                          : data.unknownFilter === 'category'
                            ? 'categories'
                            : 'tags'
                      change({ [key]: [] })
                      refs[data.unknownFilter!].current?.focus()
                    }}
                  >
                    {seeAll[data.unknownFilter]}
                  </Button>
                </Message>
              </div>
            )}

            {analytics?.period && (
              <div className={cn('flex flex-col gap-14 pt-12', dimmed)}>
                {hasSpending ? (
                  <>
                    <MonthlyEvolutionChart
                      period={analytics.period}
                      months={analytics.months}
                      averageCents={analytics.average_cents}
                      highestMonth={analytics.highest_month?.month ?? null}
                    />

                    <CategoryEvolutionChart
                      period={analytics.period}
                      evolution={analytics.category_evolution}
                      onToggleCategory={(name) =>
                        change({
                          categories: toggleFilterValue(filters.categories, name),
                          uncategorized: false,
                        })
                      }
                    />

                    <PeriodDistribution
                      analytics={analytics}
                      selectedCategories={filters.categories}
                      selectedTags={filters.tags}
                      uncategorizedOnly={filters.uncategorized}
                      onToggleCategory={(name) =>
                        change({
                          categories: toggleFilterValue(filters.categories, name),
                          uncategorized: false,
                        })
                      }
                      onToggleTag={(name) =>
                        change({ tags: toggleFilterValue(filters.tags, name, sameTag) })
                      }
                      onToggleUncategorized={() =>
                        change({
                          uncategorized: !filters.uncategorized,
                          categories: !filters.uncategorized ? [] : filters.categories,
                        })
                      }
                    />

                    <PeriodMerchants
                      merchants={analytics.merchants}
                      top10Percent={analytics.top10_percent}
                      importedMonthsCount={analytics.period.imported_months.length}
                      selectedMerchants={filters.merchants}
                      onToggleMerchant={(name) =>
                        change({ merchants: toggleFilterValue(filters.merchants, name) })
                      }
                    />
                  </>
                ) : (
                  <Message
                    title={
                      analytics.period.imported_months.length === 0
                        ? 'Nenhuma fatura importada neste período'
                        : analytics.matched_count > 0
                          ? 'Só há pagamentos neste período, que não entram no total'
                          : 'Nenhum lançamento com estes filtros'
                    }
                  >
                    {isFiltered ? (
                      <ClearButton onClick={clearFilters} />
                    ) : (
                      <Button onClick={() => change({ from: null, to: null })}>
                        Ver período mais recente
                      </Button>
                    )}
                  </Message>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  )
}

const Loading = () => (
  <div className="flex h-72 items-center border-[1.5px] border-dashed border-chart-muted bg-card px-12">
    <p className="text-muted-foreground">Carregando a análise…</p>
  </div>
)
