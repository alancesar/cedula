import { useRef } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link, Navigate, useSearchParams } from 'react-router'
import { AnalysisFilterBar } from '@/components/analysis/AnalysisFilterBar'
import { AnalysisNote } from '@/components/analysis/AnalysisNote'
import { CategoryBars } from '@/components/analysis/CategoryBars'
import { EmptyAnalysis } from '@/components/analysis/EmptyAnalysis'
import { MonthColumns } from '@/components/analysis/MonthColumns'
import { TopMerchants } from '@/components/analysis/TopMerchants'
import { ClearButton, Message } from '@/components/Message'
import { Notice } from '@/components/Notice'
import { PageTitle } from '@/components/PageTitle'
import { Button } from '@/components/ui/button'
import { analysisViewQuery, type AnalysisView } from '@/lib/analysis-api'
import {
  isAnalysisFiltered,
  readAnalysisFilters,
  writeAnalysisFilters,
  type AnalysisFilters,
} from '@/lib/analysis-link'
import { chartSlots, countText, evolutionText, pendingText } from '@/lib/analysis-text'
import { errorText } from '@/lib/error-text'
import { useReportStatements } from '@/lib/has-statements'
import { formatAmount } from '@/lib/money'
import { sessionQuery } from '@/lib/session-api'
import { statementPath } from '@/lib/statement-link'
import { monthName } from '@/lib/statement-text'
import type { UnknownFilter } from '@/lib/transactions-api'
import { unknownFilterText } from '@/lib/unknown-filter-text'
import { useRowFocus } from '@/lib/use-row-focus'
import { cn } from '@/lib/utils'

const seeAll: Record<UnknownFilter, string> = {
  merchant: 'Ver todos os estabelecimentos',
  category: 'Ver todas as categorias',
  tag: 'Ver todas as tags',
}

const heading = 'font-display text-2xl font-extrabold'

/** A title whose amounts are written without the symbol: the unit goes beside it. */
const AmountsTitle = ({
  id,
  hasAmounts = true,
  children,
}: {
  id: string
  hasAmounts?: boolean
  children: string
}) => (
  <div className="flex items-baseline gap-2">
    <h2 id={id} className={heading}>
      {children}
    </h2>
    {hasAmounts && <span className="text-sm text-muted-foreground">em R$</span>}
  </div>
)

export function AnalysisPage() {
  const [params, setParams] = useSearchParams()
  const filters = readAnalysisFilters(params)
  const { data, error, refetch, isFetching, isPlaceholderData } = useQuery({
    ...analysisViewQuery(filters),
    // The old numbers stay, dimmed and all together, until the new ones come.
    placeholderData: (previous: AnalysisView | undefined) =>
      previous?.analysis ? previous : undefined,
  })
  useReportStatements(data && data.statements.length > 0)
  const session = useQuery(sessionQuery)

  const merchantRef = useRef<HTMLButtonElement>(null)
  const categoryRef = useRef<HTMLButtonElement>(null)
  const tagRef = useRef<HTMLButtonElement>(null)
  const refs = { merchant: merchantRef, category: categoryRef, tag: tagRef }
  // Without rows here: when a button goes away with the focus, the result takes it.
  const { pageRef, resultRef, onFocus } = useRowFocus()

  /** Every change is a history entry. */
  function change(changes: Partial<AnalysisFilters>) {
    setParams(writeAnalysisFilters({ ...filters, ...changes }), { preventScrollReset: true })
  }
  function clear() {
    change({ merchant: null, category: null, tag: null })
    merchantRef.current?.focus()
  }

  const analysis = data?.analysis
  const unknownFilter = data?.unknownFilter
  const isEmpty = data?.statements.length === 0
  const isNew = isEmpty && session.data?.is_onboarded === false
  // "Empty" can be from before an import: only a reading that just came leads to the
  // welcome. If the session cannot be read, the empty page still leads to Upload.
  const isWaiting = isEmpty && (session.isPending || (isNew && isFetching))
  const isUnknownMonth = data !== undefined && !isEmpty && !analysis && !unknownFilter
  // Of the numbers on screen, which can still be the previous ones.
  const isFiltered = data !== undefined && isAnalysisFiltered(data.filters)
  const hasSpending = analysis != null && analysis.matched_count > analysis.payment_count
  const message = isWaiting
    ? ''
    : isEmpty
      ? 'Nenhuma fatura por aqui'
      : isUnknownMonth
        ? 'Não há fatura importada neste mês'
        : unknownFilter
          ? unknownFilterText[unknownFilter]
          : !analysis || hasSpending
            ? ''
            : analysis.matched_count > 0
              ? 'Só há pagamentos, que não entram no total'
              : isFiltered
                ? 'Nenhum lançamento com estes filtros'
                : 'Esta fatura não tem lançamentos'
  const chosenMonth = filters.month ?? data?.statements[0]?.month
  const status = !isPlaceholderData
    ? analysis && hasSpending
      ? `Fatura de ${monthName(analysis.statement.month)}: ${countText(analysis, isFiltered)}, somando R$ ${formatAmount(analysis.total_cents)}`
      : message
    : chosenMonth !== undefined &&
        chosenMonth !== analysis?.statement.month &&
        data?.statements.some(({ month }) => month === chosenMonth)
      ? `Carregando a fatura de ${monthName(chosenMonth)}…`
      : 'Atualizando…'
  const failure = error && errorText(error, 'Não foi possível mostrar a análise')
  const dimmed = isPlaceholderData ? 'opacity-50' : undefined
  const retry = (
    <Button aria-disabled={isFetching} onClick={() => void refetch()} className="mt-3">
      Tentar de novo
    </Button>
  )

  if (isNew && !isFetching && !error) {
    return <Navigate to="/boas-vindas" replace />
  }

  return (
    // Paper has the note right under the header, without the layout's space.
    <div className="-mt-10" ref={pageRef} onFocus={onFocus}>
      <PageTitle isHidden>Análise</PageTitle>
      <p role="status" className="sr-only">
        {status}
      </p>

      <div
        ref={resultRef}
        tabIndex={-1}
        role="group"
        aria-label="Resultado"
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

        {isWaiting ? (
          <Loading />
        ) : isEmpty ? (
          <EmptyAnalysis title={message} />
        ) : isUnknownMonth ? (
          <Message title={message}>
            <Button onClick={() => change({ month: null })}>Ver a fatura mais recente</Button>
          </Message>
        ) : (
          <>
            {analysis && data ? (
              <div className={dimmed}>
                <AnalysisNote
                  analysis={analysis}
                  view={data}
                  month={chosenMonth ?? analysis.statement.month}
                  onMonthChange={(month) => change({ month })}
                />
              </div>
            ) : (
              !data && !failure && <Loading />
            )}

            <AnalysisFilterBar
              filters={filters}
              options={data?.options ?? undefined}
              isError={data ? data.options === null : error !== null}
              onChange={change}
              refs={refs}
            >
              {analysis && analysis.uncategorized.pending_count > 0 && (
                <p className={cn('flex items-center gap-3.5 text-sm font-medium', dimmed)}>
                  <span>{pendingText(analysis.uncategorized)}</span>
                  <Link
                    // What these numbers were asked with: the Extrato lists the same.
                    to={statementPath({
                      month: analysis.statement.month,
                      merchant: data?.filters.merchant,
                      tag: data?.filters.tag,
                      uncategorized: true,
                    })}
                    className="border-b border-destructive font-bold text-destructive outline-offset-4 outline-ring focus-visible:outline-2"
                  >
                    Categorizar
                  </Link>
                </p>
              )}
            </AnalysisFilterBar>

            {unknownFilter && (
              <div className="pt-6">
                <Message title={message}>
                  <Button
                    onClick={() => {
                      change({ [unknownFilter]: null })
                      refs[unknownFilter].current?.focus()
                    }}
                  >
                    {seeAll[unknownFilter]}
                  </Button>
                </Message>
              </div>
            )}
            {!data && failure && (
              <div className="pt-6">
                <Notice role="alert" title={failure.title}>
                  <p>{failure.text}</p>
                  {retry}
                </Notice>
              </div>
            )}

            {analysis && data && (
              // The left column gives way first; the right one goes below it only when
              // the bars would be too short to compare.
              <div className={cn('flex flex-wrap justify-between gap-x-12 gap-y-11 pt-12', dimmed)}>
                <section className="flex max-w-190 min-w-0 flex-[1_1_35rem] flex-col gap-4.5">
                  <AmountsTitle id="para-onde-foi" hasAmounts={hasSpending}>
                    Para onde foi
                  </AmountsTitle>
                  {hasSpending ? (
                    <CategoryBars analysis={analysis} labelledBy="para-onde-foi" />
                  ) : (
                    <Message title={message}>
                      {isFiltered && <ClearButton onClick={clear} />}
                    </Message>
                  )}
                </section>

                <div className="flex w-114 shrink-0 flex-col gap-11">
                  <section className="flex flex-col gap-4.5">
                    <div className="flex items-baseline justify-between gap-4">
                      <AmountsTitle id="mes-a-mes">Mês a mês</AmountsTitle>
                      <p className="text-sm text-muted-foreground">
                        {evolutionText(analysis, data.statements.length)}
                      </p>
                    </div>
                    <MonthColumns
                      slots={chartSlots(analysis.months, data.statements[0].month)}
                      chosen={analysis.statement.month}
                      labelledBy="mes-a-mes"
                    />
                  </section>
                  {analysis.merchants.length > 0 && (
                    <section className="flex flex-col gap-2.5">
                      <AmountsTitle id="onde-mais-gastei">Onde mais gastei</AmountsTitle>
                      <TopMerchants merchants={analysis.merchants} labelledBy="onde-mais-gastei" />
                    </section>
                  )}
                </div>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  )
}

const Loading = () => (
  <div className="flex h-99 items-center border-[1.5px] border-dashed border-chart-muted bg-card px-12">
    <p className="text-muted-foreground">Carregando a análise…</p>
  </div>
)
