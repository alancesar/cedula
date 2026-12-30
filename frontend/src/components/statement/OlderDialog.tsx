import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { categoriesText, merchantsOf, placesText } from '@/lib/edit-text'
import { transactionsText } from '@/lib/statement-text'
import { readAll } from '@/lib/transaction-edits'
import type { Group } from '@/lib/transactions-api'
import type { Question } from '@/lib/use-transaction-edits'

/** A key or click that soon was meant for what was on screen before. */
const settleMs = 400

type Others = { uncategorized: Group[]; other: Group[] }

/**
 * Asks whether the merchants' other transactions change too. It shows what is
 * stored now, and the answer has exactly the rows it shows. Give it the question's
 * id as `key`.
 */
export function OlderDialog({
  question,
  month,
  isAskedToLeave,
  onAnswer,
  onCloseAutoFocus,
}: {
  question: Question
  /** Of the statement on screen. */
  month: string
  /** The user tried to leave the page with the question open. */
  isAskedToLeave: boolean
  onAnswer: (groups: Group[]) => void
  onCloseAutoFocus: () => void
}) {
  const [others, setOthers] = useState<Others | 'loading' | 'error'>('loading')
  const [attempt, setAttempt] = useState(0)
  const [ticked, setTicked] = useState({ uncategorized: false, other: false })
  const contentRef = useRef<HTMLDivElement>(null)
  const firstRef = useRef<HTMLButtonElement>(null)
  const openedAt = useRef(Infinity)

  const { edit, refs } = question
  const { category } = edit
  const merchants = merchantsOf(edit.groups)
  const wanted = useRef({ refs, merchants, category, onAnswer })

  useEffect(() => {
    openedAt.current = performance.now()
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    const asked = wanted.current
    readAll(controller.signal).then(
      (all) => {
        if (controller.signal.aborted) return
        const found = all.filter(
          (group) =>
            asked.refs.includes(group.ref) &&
            group.category !== asked.category &&
            group.merchant !== null &&
            asked.merchants.includes(group.merchant),
        )
        // Changed by someone else since: there is nothing left to ask.
        if (found.length === 0) return asked.onAnswer([])
        setOthers({
          uncategorized: found.filter((group) => group.category === null),
          other: found.filter((group) => group.category !== null),
        })
      },
      () => {
        if (!controller.signal.aborted) setOthers('error')
      },
    )
    return () => controller.abort()
  }, [attempt])

  const isReady = typeof others === 'object'
  useEffect(() => {
    // Only from where the dialog put it: the user may be at a button already.
    if (isReady && document.activeElement === contentRef.current) firstRef.current?.focus()
  }, [isReady])

  const chosen = isReady
    ? [...(ticked.uncategorized ? others.uncategorized : []), ...(ticked.other ? others.other : [])]
    : []

  function guard(event: KeyboardEvent | MouseEvent) {
    const isHeld = 'repeat' in event && event.repeat
    if (!isHeld && performance.now() - openedAt.current >= settleMs) return
    event.preventDefault()
    event.stopPropagation()
  }

  function onKeyDown(event: KeyboardEvent) {
    // Elsewhere, Enter belongs to the button that has the focus.
    const isCheckbox = (event.target as HTMLElement).getAttribute('role') === 'checkbox'
    if (event.key === 'Enter' && isCheckbox) onAnswer(chosen)
  }

  const who = merchants.length === 1 ? `de ${merchants[0]}` : 'destes estabelecimentos'
  const goal = category === null ? 'sem categoria' : category
  const count = edit.groups.length

  return (
    <Dialog open>
      <DialogContent
        ref={contentRef}
        showCloseButton={false}
        className="max-h-[calc(100vh-2rem)] gap-5 overflow-y-auto p-6 ring-foreground sm:max-w-140"
        onKeyDownCapture={guard}
        onClickCapture={guard}
        onKeyDown={onKeyDown}
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          contentRef.current?.focus()
        }}
        onEscapeKeyDown={(event) => {
          event.preventDefault()
          if (!event.repeat && performance.now() - openedAt.current >= settleMs) onAnswer([])
        }}
        // A click outside was meant for the page.
        onInteractOutside={(event) => event.preventDefault()}
        onCloseAutoFocus={(event) => {
          event.preventDefault()
          onCloseAutoFocus()
        }}
      >
        <div className="flex flex-col gap-2">
          <DialogTitle className="text-xl/7 font-bold">{`Mudar também os outros ${who}?`}</DialogTitle>
          <DialogDescription>
            {category === null
              ? `Você removeu a categoria de ${transactionsText(count)}.`
              : `Você escolheu ${category} para ${transactionsText(count)}.`}
            {' Os outros continuam como estão, a menos que você marque abaixo.'}
          </DialogDescription>
        </div>
        {others === 'loading' && <p role="status">Procurando os outros lançamentos…</p>}
        {others === 'error' && (
          <p role="alert" className="font-medium text-destructive">
            Não foi possível ler os outros lançamentos. Nenhum deles mudou.
          </p>
        )}
        {isReady && (
          <div className="flex flex-col gap-4">
            {others.uncategorized.length > 0 && (
              <Choice
                ref={firstRef}
                title={`${others.uncategorized.length} sem categoria`}
                effect={`${others.uncategorized.length === 1 ? 'passa' : 'passam'} para ${goal}`}
                groups={others.uncategorized}
                month={month}
                areNamed={merchants.length > 1}
                isTicked={ticked.uncategorized}
                onChange={(uncategorized) => setTicked({ ...ticked, uncategorized })}
              />
            )}
            {others.other.length > 0 && (
              <Choice
                ref={others.uncategorized.length === 0 ? firstRef : undefined}
                title={`${others.other.length} com outra categoria`}
                effect={
                  category === null
                    ? others.other.length === 1 ? 'fica sem categoria' : 'ficam sem categoria'
                    : `${others.other.length === 1 ? 'troca' : 'trocam'} para ${goal}`
                }
                groups={others.other}
                month={month}
                areNamed={merchants.length > 1}
                isTicked={ticked.other}
                onChange={(other) => setTicked({ ...ticked, other })}
              />
            )}
            {[...others.uncategorized, ...others.other].some(({ iofs }) => iofs.length > 0) && (
              <p className="text-muted-foreground">O IOF dessas compras acompanha.</p>
            )}
          </div>
        )}
        {isAskedToLeave && (
          <p role="alert" className="font-medium text-destructive">
            Responda antes de sair desta fatura.
          </p>
        )}
        <div className="flex flex-col gap-3">
          <div className="flex justify-end gap-2.5">
            <Button
              variant="outline"
              className="border-foreground bg-card"
              onClick={() => onAnswer([])}
            >
              Deixar como estão
            </Button>
            {others === 'error' ? (
              <Button
                onClick={() => {
                  setOthers('loading')
                  setAttempt(attempt + 1)
                  contentRef.current?.focus()
                }}
              >
                Tentar de novo
              </Button>
            ) : (
              <Button
                aria-disabled={chosen.length === 0}
                className="aria-disabled:opacity-50"
                onClick={() => chosen.length > 0 && onAnswer(chosen)}
              >
                {chosen.length === 0 ? 'Mudar os marcados' : `Mudar ${transactionsText(chosen.length)}`}
              </Button>
            )}
          </div>
          {isReady && (
            <p className="text-right text-muted-foreground">
              {chosen.length === 0
                ? 'Espaço marca. Sem nada marcado, Enter e Esc deixam como estão.'
                : `Enter muda ${transactionsText(chosen.length)}. Esc deixa como estão.`}
            </p>
          )}
        </div>
      </DialogContent>
    </Dialog>
  )
}

function Choice({
  ref,
  title,
  effect,
  groups,
  month,
  areNamed,
  isTicked,
  onChange,
}: {
  ref?: React.Ref<HTMLButtonElement>
  title: string
  effect: string
  groups: Group[]
  month: string
  /** With several merchants in the question, each line says whose it is. */
  areNamed: boolean
  isTicked: boolean
  onChange: (isTicked: boolean) => void
}) {
  const merchants = merchantsOf(groups)
  const detail = (some: Group[]) =>
    placesText(some, month) + (some[0].category === null ? '' : `. Hoje: ${categoriesText(some)}`)

  return (
    <label className="flex cursor-pointer gap-3 text-base">
      <Checkbox
        ref={ref}
        checked={isTicked}
        onCheckedChange={(next) => onChange(next === true)}
        className="mt-0.75 size-4.5 bg-card"
      />
      <span>
        <span>
          <strong className="font-bold">{title}</strong> {effect}
        </span>
        {!areNamed ? (
          <span className="block text-sm text-muted-foreground">{detail(groups)}</span>
        ) : (
          merchants.map((merchant) => (
            <span key={merchant} className="block text-sm wrap-anywhere text-muted-foreground">
              {`${merchant}: ${detail(groups.filter((group) => group.merchant === merchant))}`}
            </span>
          ))
        )}
      </span>
    </label>
  )
}
