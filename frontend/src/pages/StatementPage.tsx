import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link } from 'react-router'
import { InklessNote } from '@/components/cedula/Cedula'
import { Notice } from '@/components/Notice'
import { PageTitle } from '@/components/PageTitle'
import { FilterBar } from '@/components/statement/FilterBar'
import { StatementStrip } from '@/components/statement/StatementStrip'
import { TransactionTable } from '@/components/statement/TransactionTable'
import { Button } from '@/components/ui/button'
import { ApiError } from '@/lib/api'
import { resultText } from '@/lib/result-text'
import { isFiltered, writeFilters } from '@/lib/statement-link'
import { transactionsText } from '@/lib/statement-text'
import {
  findStatement,
  statementViewQuery,
  type ListedStatement,
  type StatementView,
} from '@/lib/transactions-api'
import { useStatementFilters } from '@/lib/use-statement-filters'

export function StatementPage() {
  const control = useStatementFilters()
  const { filters, change, clear } = control
  const { data, error, refetch, isPlaceholderData, isFetching } = useQuery({
    ...statementViewQuery(filters),
    // Other filters of the same month: its rows stay, dimmed, until the answer.
    placeholderData: (previous: StatementView | undefined, query) =>
      previous?.list && query?.queryKey[1].month === filters.month ? previous : undefined,
  })
  // So that the select stays on screen, and focused, while another month loads.
  const [known, setKnown] = useState<ListedStatement[]>([])
  if (data && data.statements !== known) setKnown(data.statements)

  const statements = data?.statements ?? known
  const statement = data ? data.statement : findStatement(known, filters.month)
  const list = data?.list
  const hasFilters = isFiltered(filters)

  const searchRef = useRef<HTMLInputElement>(null)
  const categoryRef = useRef<HTMLButtonElement>(null)
  const tagRef = useRef<HTMLButtonElement>(null)
  const resultRef = useRef<HTMLDivElement>(null)
  const lastFocused = useRef<Element>(null)

  // Focus only moves when the control that had it is gone.
  useEffect(() => {
    if (lastFocused.current?.isConnected === false && document.activeElement === document.body) {
      resultRef.current?.focus({ preventScroll: true })
    }
  })

  const retry = (
    <Button aria-disabled={isFetching} onClick={() => void refetch()} className="mt-3">
      Tentar de novo
    </Button>
  )
  const isEmpty = data?.statements.length === 0
  const isUnknownMonth = data !== undefined && !isEmpty && data.statement === null
  const message = isEmpty
    ? 'Nenhuma fatura importada'
    : isUnknownMonth
      ? 'Não há fatura importada neste mês'
      : data?.unknownFilter === 'category'
        ? 'Esta categoria não existe mais'
        : data?.unknownFilter === 'tag'
          ? 'Esta tag não existe mais'
          : ''
  const status = isPlaceholderData
    ? 'Filtrando…'
    : !list || !statement
      ? message
      : hasFilters
        ? resultText(list, statement.transaction_count)
        : transactionsText(statement.transaction_count)
  const showsResultBar =
    hasFilters && list != null && (isPlaceholderData || list.matched_count > 0)

  return (
    <div
      // Paper has the strip right under the header, without the layout's space.
      className="-mt-10 flex flex-col"
      onFocus={(event) => {
        // A select's menu is a child in React only, and gives the focus back.
        if (event.currentTarget.contains(event.target)) lastFocused.current = event.target
      }}
    >
      <PageTitle isHidden>Extrato</PageTitle>

      {statement ? (
        <StatementStrip
          statement={statement}
          statements={statements}
          onMonthChange={(month) => change({ month })}
        />
      ) : (
        !data &&
        !error && (
          <div className="flex h-34 items-center border-[1.5px] border-dashed border-chart-muted bg-card px-10">
            <p className="text-muted-foreground">Carregando a fatura…</p>
          </div>
        )
      )}

      {!isEmpty && !isUnknownMonth && (
        <FilterBar
          control={control}
          pendingCount={statement?.pending_count}
          refs={{ search: searchRef, category: categoryRef, tag: tagRef }}
        />
      )}

      <div ref={resultRef} tabIndex={-1} role="group" aria-label="Resultado" className="outline-none">
        {data && error && (
          <div className="pb-5">
            <Notice role="alert" title="Não foi possível atualizar">
              <p>Os dados podem estar desatualizados.</p>
              {retry}
            </Notice>
          </div>
        )}

        <div
          className={
            showsResultBar ? 'flex h-14 items-center justify-between gap-4 px-4' : 'sr-only'
          }
        >
          <p role="status" className="font-semibold">
            {status}
          </p>
          {showsResultBar && <ClearButton onClick={clearAll} />}
        </div>

        {isEmpty ? (
          <InklessNote>
            <p className="font-display text-4xl font-extrabold">{message}</p>
            <p className="text-muted-foreground">Envie a primeira para ver os lançamentos.</p>
            <Button asChild size="lg">
              <Link to="/enviar-fatura">Enviar fatura</Link>
            </Button>
          </InklessNote>
        ) : isUnknownMonth ? (
          <Message title={message}>
            <Button onClick={() => change({ month: null })}>Ver a fatura mais recente</Button>
          </Message>
        ) : data?.unknownFilter === 'category' ? (
          <Message title={message}>
            <Button
              onClick={() => {
                change({ category: null })
                categoryRef.current?.focus()
              }}
            >
              Ver todas as categorias
            </Button>
          </Message>
        ) : data?.unknownFilter === 'tag' ? (
          <Message title={message}>
            <Button
              onClick={() => {
                change({ tag: null })
                tagRef.current?.focus()
              }}
            >
              Ver todas as tags
            </Button>
          </Message>
        ) : !data && error ? (
          <Notice role="alert" title={errorText(error).title}>
            <p>{errorText(error).text}</p>
            {retry}
          </Notice>
        ) : !list ? (
          statement && <p className="px-4 text-muted-foreground">Carregando os lançamentos…</p>
        ) : list.transactions.length > 0 ? (
          <div className={isPlaceholderData ? 'opacity-50' : undefined} aria-busy={isPlaceholderData}>
            <TransactionTable
              key={writeFilters(filters).toString()}
              list={list}
              // Of the rows on screen, which can still be the previous ones.
              isFiltered={data?.isFiltered ?? false}
            />
          </div>
        ) : data?.isFiltered ? (
          <Message title="Nenhum lançamento com estes filtros">
            <ClearButton onClick={clearAll} />
          </Message>
        ) : (
          <Message title="Esta fatura não tem lançamentos" />
        )}
      </div>
    </div>
  )

  function clearAll() {
    clear()
    searchRef.current?.focus()
  }
}

function ClearButton({ onClick }: { onClick: () => void }) {
  return (
    <Button variant="outline" size="sm" onClick={onClick} className="border-foreground bg-card">
      Limpar filtros
    </Button>
  )
}

function Message({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-start gap-5 border-t border-foreground px-4 py-10">
      <p className="font-display text-2xl font-extrabold">{title}</p>
      {children}
    </div>
  )
}

function errorText(error: Error): { title: string; text: string } {
  return error instanceof ApiError
    ? { title: 'Não foi possível mostrar a fatura', text: error.message }
    : {
        title: 'Não foi possível falar com o aplicativo',
        text: 'Confira se ele está rodando e tente de novo.',
      }
}
