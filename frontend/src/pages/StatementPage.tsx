import { useEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Link, useBlocker } from 'react-router'
import { InklessNote } from '@/components/cedula/Cedula'
import { Notice } from '@/components/Notice'
import { PageTitle } from '@/components/PageTitle'
import { FilterBar } from '@/components/statement/FilterBar'
import { LeaveDialog } from '@/components/statement/LeaveDialog'
import { OlderDialog } from '@/components/statement/OlderDialog'
import { StatementStrip } from '@/components/statement/StatementStrip'
import { TransactionTable } from '@/components/statement/TransactionTable'
import { Button } from '@/components/ui/button'
import { ApiError } from '@/lib/api'
import { remainingText } from '@/lib/edit-text'
import { resultText } from '@/lib/result-text'
import { isFiltered, readFilters, writeFilters } from '@/lib/statement-link'
import { transactionsText } from '@/lib/statement-text'
import {
  findStatement,
  statementViewQuery,
  type ListedStatement,
  type StatementView,
} from '@/lib/transactions-api'
import { useRowFocus } from '@/lib/use-row-focus'
import { useDelayedSearch, useStatementFilters } from '@/lib/use-statement-filters'
import { useTransactionEdits } from '@/lib/use-transaction-edits'

/** The saved message is for the eyes; screen readers hear it once. */
const savedMs = 8000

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
  const { pageRef, resultRef, onFocus, restore, restoreIfLost } = useRowFocus()

  const edits = useTransactionEdits(filters.month)
  const { saved, dismissSaved } = edits
  const [isMenuOpen, setIsMenuOpen] = useState(false)
  const [isTyping, setIsTyping] = useState(false)
  // It waits while the user is doing something else, or another edit is on its way.
  const question =
    edits.pending === 0 && !isMenuOpen && !isTyping ? edits.questions[0] : undefined

  // Leaving with something unsaved or unanswered: the user is told before.
  const isBusy = edits.pending > 0 || edits.questions.length > 0
  const lastProblem = edits.problems.at(-1)?.id ?? 0
  /** The last notice when the user tried to leave. */
  const problemBefore = useRef<number | null>(null)
  const blocker = useBlocker(({ currentLocation, nextLocation }) => {
    const isBlocked =
      isBusy &&
      (currentLocation.pathname !== nextLocation.pathname ||
        monthOf(currentLocation.search) !== monthOf(nextLocation.search))
    // Pressing Back again does not make what came up meanwhile an old notice.
    if (isBlocked) problemBefore.current ??= lastProblem
    return isBlocked
  })
  const isLeaving = blocker.state === 'blocked'
  useDelayedSearch(control.search, blocker.state !== 'unblocked')
  useEffect(() => {
    if (blocker.state === 'unblocked') problemBefore.current = null
    if (blocker.state !== 'blocked') return
    // Only for what went wrong since: an older notice was there to be read.
    if (edits.pending === 0 && lastProblem > (problemBefore.current ?? 0)) blocker.reset()
    else if (!isBusy) blocker.proceed()
  }, [blocker, edits.pending, lastProblem, isBusy])

  useEffect(() => {
    if (!isBusy) return
    const warn = (event: BeforeUnloadEvent) => event.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  }, [isBusy])

  useEffect(() => {
    if (!saved) return
    const timer = setTimeout(() => dismissSaved(saved.id), savedMs)
    return () => clearTimeout(timer)
  }, [saved, dismissSaved])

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
  const isDone = filters.uncategorized && statement?.pending_count === 0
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
      ref={pageRef}
      onFocus={(event) => {
        onFocus(event)
        if (event.target === searchRef.current) setIsTyping(true)
      }}
      onBlur={(event) => {
        if (event.target === searchRef.current) setIsTyping(false)
      }}
    >
      <PageTitle isHidden>Extrato</PageTitle>

      {statement ? (
        <StatementStrip
          statement={statement}
          statements={statements}
          onMonthChange={(month) => change({ month })}
          onMenuOpenChange={setIsMenuOpen}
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
          onMenuOpenChange={setIsMenuOpen}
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

        {edits.problems.map((problem) => (
          <div key={problem.id} className="pb-5">
            <Notice role="alert" title={problem.title}>
              <p>{problem.text}</p>
              <div className="mt-3 flex gap-2.5">
                {problem.unverified && (
                  <Button onClick={() => void edits.verifyAgain(problem)}>Verificar</Button>
                )}
                <Button
                  variant="outline"
                  className="border-foreground bg-card"
                  onClick={() => edits.dismiss(problem.id)}
                >
                  Fechar aviso
                </Button>
              </div>
            </Notice>
          </div>
        ))}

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
              edits={edits}
              isBlocked={isPlaceholderData || error !== null}
              onMenuOpenChange={setIsMenuOpen}
              onRendered={restoreIfLost}
            />
          </div>
        ) : isDone ? (
          <Message title="Tudo categorizado nesta fatura">
            <ClearButton onClick={clearAll}>Ver a fatura inteira</ClearButton>
          </Message>
        ) : data?.isFiltered ? (
          <Message title="Nenhum lançamento com estes filtros">
            <ClearButton onClick={clearAll} />
          </Message>
        ) : (
          <Message title="Esta fatura não tem lançamentos" />
        )}
      </div>

      {/* Over the page, so that the rows do not move under the pointer. */}
      <div
        aria-live="polite"
        className="pointer-events-none fixed inset-x-0 bottom-6 z-20 flex justify-center px-6"
      >
        {saved && (
          <p className="max-w-200 rounded-sm border border-foreground bg-card px-4.5 py-3 text-sm font-medium shadow-md">
            {saved.text}
            {saved.isCategory && statement && !error && ` ${remainingText(statement.pending_count)}`}
          </p>
        )}
      </div>

      {question && statement && (
        <OlderDialog
          key={question.id}
          question={question}
          month={statement.month}
          isAskedToLeave={isLeaving}
          onAnswer={(groups) => edits.answer(question, groups)}
          onCloseAutoFocus={restore}
        />
      )}
      {isLeaving && !question && isBusy && (
        <LeaveDialog
          onStay={() => blocker.reset()}
          // With nothing left to wait for, the effect above goes on.
          onLeave={edits.reset}
        />
      )}
    </div>
  )

  function clearAll() {
    clear()
    searchRef.current?.focus()
  }
}

const monthOf = (search: string) => readFilters(new URLSearchParams(search)).month

function ClearButton({ children = 'Limpar filtros', ...props }: ComponentProps<typeof Button>) {
  return (
    <Button
      variant="outline"
      size="sm"
      data-empty-action
      className="border-foreground bg-card"
      {...props}
    >
      {children}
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
