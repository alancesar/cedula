import { useEffect, useRef, type ComponentProps, type KeyboardEvent, type MouseEvent } from 'react'
import { ActionButton } from '@/components/ActionButton'
import { NameField } from '@/components/categories/NameField'
import type { CategoriesSummary, CategorySummary } from '@/lib/categories-api'
import { removalText } from '@/lib/category-changes'
import { formatAmount } from '@/lib/money'
import { monthName } from '@/lib/statement-text'
import type { CategoryChanges, OpenRow } from '@/lib/use-category-changes'
import { cn } from '@/lib/utils'

/** A key or click that soon was meant for what was on screen before. */
const settleMs = 400

export function CategoryTable({
  summary,
  changes,
}: {
  summary: CategoriesSummary
  changes: CategoryChanges
}) {
  const { month, categories } = summary
  const { open } = changes
  return (
    <table className="mt-3 w-full table-fixed border-separate border-spacing-0 text-left">
      <caption className="sr-only">Categorias</caption>
      <colgroup>
        <col />
        <col className="w-[16%]" />
        <col className="w-[16%]" />
        <col className="w-[14.5%]" />
        <col className="w-66.5" />
      </colgroup>
      <thead>
        <tr className="h-12 text-sm text-muted-foreground *:border-b *:border-foreground *:p-0 *:font-semibold">
          <th scope="col">
            <span className="pl-4">Categoria</span>
          </th>
          <th scope="col" className="text-right">
            Estabelecimentos
          </th>
          <MonthHeader title="Lançamentos" month={month} />
          <MonthHeader title="Total" month={month} detail=", em reais" />
          <th scope="col">
            <span className="sr-only">Ações</span>
          </th>
        </tr>
      </thead>
      <tbody>
        {categories.map((category) => {
          if (open?.category.name !== category.name) {
            return (
              <Row key={category.name} category={category} month={month} changes={changes}>
                <Action
                  data-control="rename"
                  isBlocked={changes.isBlocked}
                  onClick={() => changes.openRow('rename', category)}
                  className="text-chart-1"
                >
                  <ActionName verb="Renomear" category={category.name} />
                </Action>
                {!category.is_system && (
                  <Action
                    data-control="remove"
                    isBlocked={changes.isBlocked}
                    onClick={() => changes.openRow('remove', category)}
                    className="text-muted-foreground"
                  >
                    <ActionName verb="Remover" category={category.name} />
                  </Action>
                )}
              </Row>
            )
          }
          return open.kind === 'rename' ? (
            <RenameRow
              key={category.name}
              open={open}
              category={category}
              month={month}
              changes={changes}
            />
          ) : (
            // Another question gets another element, and its own time to be read.
            <QuestionRow key={`${category.name}/${open.id}`} open={open} changes={changes} />
          )
        })}
      </tbody>
    </table>
  )
}

/** "Lançamentos em dez", read whole. Without statements, there is no month to name. */
function MonthHeader({
  title,
  month,
  detail = '',
}: {
  title: string
  month: string | null
  detail?: string
}) {
  return (
    <th scope="col" className="text-right">
      {month === null ? (
        title
      ) : (
        <>
          <span aria-hidden="true">{`${title} em ${monthName(month).slice(0, 3)}`}</span>
          <span className="sr-only">{`${title} em ${monthName(month)}${detail}`}</span>
        </>
      )}
    </th>
  )
}

const ActionName = ({ verb, category }: { verb: string; category: string }) => (
  <span>
    {`${verb} `}
    <span className="sr-only">{category}</span>
  </span>
)

/** Looks like text, as in Paper, with room for the pointer around it. */
function Action({ className, ...props }: ComponentProps<typeof ActionButton>) {
  return (
    <ActionButton
      variant="link"
      size="sm"
      className={cn('-mx-1.5 h-8 px-1.5', className)}
      {...props}
    />
  )
}

function Row({
  category,
  month,
  open,
  changes,
  children,
}: {
  category: CategorySummary
  month: string | null
  /** While it is being renamed. */
  open?: OpenRow
  changes: CategoryChanges
  children: React.ReactNode
}) {
  const { name, merchant_count, month_count, month_total_cents } = category
  return (
    <tr
      data-ref={name}
      onKeyDown={(event) => {
        if (open && event.key === 'Escape') changes.closeRow()
      }}
      className={cn('*:border-b *:p-0', open ? 'h-15 bg-accent' : 'h-12.5')}
    >
      <th scope="row" className="font-semibold">
        <div className="px-4 py-2 wrap-anywhere">
          {open ? (
            <div className="w-75">
              <NameField
                label={`Novo nome de ${name}`}
                data-control="rename"
                autoFocus
                onFocus={(event) => event.target.select()}
                value={open.text}
                error={open.error}
                isLocked={changes.busy !== null && changes.busy.kind !== 'create'}
                onChange={changes.typeName}
                onConfirm={changes.rename}
                // Paper's 2 px border, also while the focus is on the buttons.
                className="border-ring px-3.25 font-semibold ring-1 ring-ring focus-visible:ring-1"
              />
            </div>
          ) : (
            name
          )}
        </div>
      </th>
      <td className="text-right">{merchant_count}</td>
      <td className="text-right">{month === null ? '—' : month_count}</td>
      <td className="text-right font-bold">
        {month === null ? '—' : formatAmount(month_total_cents)}
      </td>
      <td>
        <div className="flex items-center justify-end gap-5 pr-4">{children}</div>
      </td>
    </tr>
  )
}

function RenameRow({
  open,
  category,
  month,
  changes,
}: {
  open: OpenRow
  category: CategorySummary
  month: string | null
  changes: CategoryChanges
}) {
  const isBusy = changes.busy !== null
  return (
    <Row category={category} month={month} open={open} changes={changes}>
      <Action
        data-control="rename"
        isBlocked={isBusy}
        onClick={changes.closeRow}
        className="text-foreground"
      >
        Cancelar
      </Action>
      <Action
        data-control="rename"
        isBlocked={isBusy}
        onClick={changes.rename}
        className="text-chart-1"
      >
        {changes.busy?.kind === 'rename' ? 'Salvando…' : 'Salvar'}
      </Action>
    </Row>
  )
}

function QuestionRow({ open, changes }: { open: OpenRow; changes: CategoryChanges }) {
  const { name, transaction_count, merchant_count } = open.category
  const isBusy = changes.busy !== null
  const isUnread = open.numbers === 'unread'
  const rowRef = useRef<HTMLTableRowElement>(null)
  const keepRef = useRef<HTMLButtonElement>(null)
  const openedAt = useRef(Infinity)
  useEffect(() => {
    openedAt.current = performance.now()
    // When the question comes back, the user may be typing somewhere else. With the
    // row's old control gone, the focus is in something that has the row inside.
    // Not on the button that removes, so that Enter loses nothing.
    if (document.activeElement?.contains(rowRef.current)) keepRef.current?.focus()
  }, [])

  function guard(event: KeyboardEvent | MouseEvent) {
    if ('key' in event && event.key === 'Tab') return
    const isHeld = 'repeat' in event && event.repeat
    if (!isHeld && performance.now() - openedAt.current >= settleMs) return
    event.preventDefault()
    event.stopPropagation()
  }

  return (
    <tr
      ref={rowRef}
      data-ref={name}
      onKeyDownCapture={guard}
      onClickCapture={guard}
      onKeyDown={(event) => {
        if (event.key === 'Escape') changes.closeRow()
      }}
      className="h-16 bg-card *:border-b *:p-0"
    >
      <td colSpan={5}>
        <div
          role="group"
          aria-labelledby={`pergunta-${open.id}`}
          className="flex items-center justify-between gap-8 px-4 py-3"
        >
          <div>
            {open.numbers !== 'shown' && (
              <p role="alert" className="font-semibold text-destructive">
                {`Os números mudaram, e nada foi removido. ${isUnread ? 'Não foi possível ler os novos.' : 'Confira de novo.'}`}
              </p>
            )}
            <p id={`pergunta-${open.id}`} className="wrap-anywhere">
              <strong className="font-bold">{`Remover ${name}?`}</strong>
              {!isUnread && ` ${removalText(transaction_count, merchant_count)}`}
              {' Não dá para desfazer.'}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-5">
            <Action
              ref={keepRef}
              data-control="remove"
              isBlocked={isBusy}
              onClick={changes.closeRow}
              className="text-foreground"
            >
              Manter
            </Action>
            <ActionButton
              size="sm"
              data-control="remove"
              isBlocked={changes.isBlocked || isUnread}
              onClick={changes.remove}
              className="bg-destructive px-4 hover:bg-destructive/90"
            >
              {isBusy && changes.busy?.kind === 'remove' ? 'Removendo…' : 'Remover'}
            </ActionButton>
          </div>
        </div>
      </td>
    </tr>
  )
}
