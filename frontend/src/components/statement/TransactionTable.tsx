import { useEffect, useId, useRef, useState, type KeyboardEvent } from 'react'
import { flushSync } from 'react-dom'
import { CategoryPicker } from '@/components/statement/CategoryPicker'
import { PickerTrigger } from '@/components/statement/Picker'
import { SelectionBar } from '@/components/statement/SelectionBar'
import { TagPicker } from '@/components/statement/TagPicker'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { formatAmount } from '@/lib/money'
import { matchedLines } from '@/lib/result-text'
import { dayText, transactionsText } from '@/lib/statement-text'
import { sameTag } from '@/lib/tag-name'
import { lineName } from '@/lib/transaction-edits'
import type { Group, Line, TransactionList } from '@/lib/transactions-api'
import type { TransactionEdits } from '@/lib/use-transaction-edits'
import { cn } from '@/lib/utils'

/** About one more click for a usual statement. A purchase and its IOF are one row. */
const pageSize = 50

/** The bar that shows up above the table must not push what is under the pointer. */
function keepPlace(element: Element | null, change: () => void) {
  const before = element?.getBoundingClientRect().top ?? 0
  flushSync(change)
  if (element?.isConnected) window.scrollBy(0, element.getBoundingClientRect().top - before)
}

/**
 * Give it a `key` with the filters, so that each result starts on its first page
 * and with nothing selected.
 */
export function TransactionTable({
  list,
  isFiltered,
  edits,
  isBlocked,
  onMenuOpenChange,
  onRendered,
}: {
  list: TransactionList
  isFiltered: boolean
  edits: TransactionEdits
  /** While the rows on screen may not be what is stored, nothing can be edited. */
  isBlocked: boolean
  onMenuOpenChange: (isOpen: boolean) => void
  /** The bar comes and goes without the page rendering, and can take the focus. */
  onRendered: () => void
}) {
  const [limit, setLimit] = useState(pageSize)
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set())
  const [goneCount, setGoneCount] = useState(0)
  const bodyRef = useRef<HTMLTableSectionElement>(null)
  const barRef = useRef<HTMLDivElement>(null)
  const lastTicked = useRef<string>(null)
  const helpId = useId()
  useEffect(onRendered)
  const groups = list.transactions.slice(0, limit)
  const shownCount = matchedLines(groups).length

  // Only what is on screen is ever selected.
  const selected = groups.filter(({ ref }) => ticked.has(ref))
  if (selected.length < ticked.size) {
    setGoneCount(ticked.size - selected.length)
    setTicked(new Set(selected.map(({ ref }) => ref)))
  }
  const selectable = groups.filter((group) => isEditable(group) && isInside(group, isFiltered))
  const areAllTicked = selectable.length > 0 && selectable.every(({ ref }) => ticked.has(ref))

  function tick(refs: string[], isOn: boolean, anchor: Element | null) {
    const next = new Set(ticked)
    for (const ref of refs) {
      if (isOn) next.add(ref)
      else next.delete(ref)
    }
    keepPlace(anchor, () => {
      setTicked(next)
      setGoneCount(0)
    })
  }

  const checkbox = (ref: string | null) =>
    bodyRef.current
      ?.closest('table')
      ?.querySelector<HTMLElement>(
        ref === null ? 'thead [role=checkbox]' : `tr[data-ref="${CSS.escape(ref)}"] [role=checkbox]`,
      )

  /** Radix leaves Enter without use in a checkbox. */
  function reachBar(event: KeyboardEvent, ref: string | null) {
    if (event.key !== 'Enter' || event.repeat) return
    lastTicked.current = ref
    barRef.current?.querySelector('button')?.focus()
  }

  function showMore() {
    flushSync(() => setLimit(limit + pageSize))
    // The button may be gone, and the new rows are what was asked for.
    bodyRef.current?.querySelector<HTMLElement>(`[data-row="${limit}"]`)?.focus()
  }

  return (
    <>
      {selected.length > 0 && (
        <SelectionBar
          ref={barRef}
          groups={selected}
          edits={edits}
          isBlocked={isBlocked}
          onMenuOpenChange={onMenuOpenChange}
          onClear={() => tick(selected.map(({ ref }) => ref), false, bodyRef.current)}
          onLeave={() => (checkbox(lastTicked.current) ?? checkbox(null))?.focus()}
        />
      )}
      <p aria-live="polite" className="sr-only">
        {goneCount > 0 &&
          `${goneCount === 1 ? '1 lançamento saiu' : `${goneCount} lançamentos saíram`} da seleção, porque não ${goneCount === 1 ? 'está' : 'estão'} mais na tela.`}
      </p>
      <p id={helpId} className="sr-only">
        Com linhas marcadas, Enter em uma caixa leva às ações, e Esc volta.
      </p>
      <table className="w-full table-fixed border-separate border-spacing-0 text-left">
        <caption className="sr-only">Lançamentos</caption>
        <colgroup>
          <col className="w-14" />
          <col className="w-21" />
          <col />
          <col className="w-[20.58%]" />
          <col className="w-[22.56%]" />
          <col className="w-41.5" />
        </colgroup>
        <thead>
          <tr className="h-12 text-sm font-semibold text-muted-foreground *:border-b *:border-foreground *:p-0 *:font-semibold">
            <td>
              {selectable.length > 0 && (
                <RowCheckbox
                  label="Selecionar os lançamentos na tela"
                  describedBy={helpId}
                  checked={areAllTicked || (selected.length > 0 && 'indeterminate')}
                  onChange={(isOn, box) =>
                    tick((isOn ? selectable : selected).map(({ ref }) => ref), isOn, box)
                  }
                  onKeyDown={(event) => reachBar(event, null)}
                />
              )}
            </td>
            <th scope="col">Data</th>
            <th scope="col">Estabelecimento</th>
            <th scope="col">Categoria</th>
            <th scope="col">Tags</th>
            <th scope="col" className="text-right">
              <span className="pr-4">Valor em R$</span>
            </th>
          </tr>
        </thead>
        <tbody ref={bodyRef}>
          {groups.map((group, index) => (
            <GroupRows
              key={group.ref}
              group={group}
              index={index}
              isFiltered={isFiltered}
              isTicked={ticked.has(group.ref)}
              onTick={(isOn, box) => tick([group.ref], isOn, box)}
              onReachBar={(event) => reachBar(event, group.ref)}
              edits={edits}
              isBlocked={isBlocked}
              onMenuOpenChange={onMenuOpenChange}
            />
          ))}
        </tbody>
      </table>
      <div className="flex items-center justify-between px-4 pt-5 text-sm">
        <p className="text-muted-foreground">
          {`Mostrando ${shownCount} de ${transactionsText(list.matched_count)}`}
          {isFiltered && (list.matched_count === 1 ? ' filtrado' : ' filtrados')}
        </p>
        {limit < list.transactions.length && (
          <Button variant="link" onClick={showMore} className="-mx-1.5 h-5 px-1.5 text-chart-1">
            Mostrar mais
          </Button>
        )}
      </div>
    </>
  )
}

const isEditable = ({ type }: Line) => type !== 'payment'
const isInside = ({ matched }: Line, isFiltered: boolean) => !isFiltered || matched

function RowCheckbox({
  label,
  describedBy,
  checked,
  onChange,
  onKeyDown,
}: {
  label: string
  describedBy?: string
  checked: boolean | 'indeterminate'
  onChange: (isOn: boolean, box: Element | null) => void
  onKeyDown: (event: KeyboardEvent) => void
}) {
  const ref = useRef<HTMLButtonElement>(null)
  return (
    <Checkbox
      ref={ref}
      aria-label={label}
      aria-describedby={describedBy}
      data-control="select"
      checked={checked}
      onCheckedChange={(next) => onChange(next === true, ref.current)}
      onKeyDown={onKeyDown}
      className="ml-4 size-4.5 scroll-mt-20 bg-card"
    />
  )
}

/** Looks like the text of the cell, as in Paper, and takes its whole width. */
const cellButton =
  '-ml-2 max-w-full scroll-mt-20 cursor-pointer rounded-sm px-2 text-left outline-none hover:bg-card focus-visible:ring-3 focus-visible:ring-ring aria-disabled:cursor-default'

function GroupRows({
  group,
  index,
  isFiltered,
  isTicked,
  onTick,
  onReachBar,
  edits,
  isBlocked,
  onMenuOpenChange,
}: {
  group: Group
  index: number
  isFiltered: boolean
  isTicked: boolean
  onTick: (isOn: boolean, box: Element | null) => void
  onReachBar: (event: KeyboardEvent) => void
  edits: TransactionEdits
  isBlocked: boolean
  onMenuOpenChange: (isOpen: boolean) => void
}) {
  const { iofs, installment, category, tags } = group
  const isPayment = group.type === 'payment'
  const isOutside = !isInside(group, isFiltered)
  const name = lineName(group)
  // A payment and a line outside the filters are not in the sum above.
  const isMuted = isPayment || isOutside
  const isSaving = edits.saving.has(group.ref)
  const isLocked = isBlocked || isSaving
  const onlyInIof = iofs
    .flatMap((iof) => iof.tags)
    .filter(
      (tag, position, all) =>
        !tags.some((each) => sameTag(each, tag)) &&
        all.findIndex((each) => sameTag(each, tag)) === position,
    )

  return (
    <>
      <tr
        data-row={index}
        data-ref={group.ref}
        tabIndex={-1}
        className={cn(
          'h-12.5 scroll-mt-20 -outline-offset-2 outline-ring *:border-b *:p-0 focus-visible:outline-2',
          iofs.length > 0 && '*:border-transparent',
          isTicked && 'bg-accent',
        )}
      >
        <td>
          {!isPayment && (
            <RowCheckbox
              label={`Selecionar ${name}, ${dayText(group.posted_on)}, R$ ${formatAmount(group.amount_cents)}`}
              checked={isTicked}
              onChange={onTick}
              onKeyDown={onReachBar}
            />
          )}
        </td>
        <td className="text-muted-foreground">{dayText(group.posted_on)}</td>
        <th scope="row" className="font-normal">
          <div className="flex flex-wrap items-center gap-x-3 pr-4">
            <span
              className={cn(
                'min-w-0 wrap-anywhere',
                isMuted ? 'text-muted-foreground' : 'font-semibold',
              )}
            >
              {name}
            </span>
            {installment && (
              <span className="text-sm text-muted-foreground">
                {`Parcela ${installment.number} de ${installment.count}`}
              </span>
            )}
            {isOutside && <OutsideMark />}
          </div>
        </th>
        <td className={cn('pr-4', isMuted && 'text-muted-foreground')}>
          {isPayment ? (
            'Fora do total'
          ) : (
            <CategoryPicker
              current={category}
              hasDifferentIof={iofs.some((iof) => iof.category !== category)}
              canRemove={category !== null}
              isLocked={isLocked}
              isSaving={isSaving}
              onMenuOpenChange={onMenuOpenChange}
              onChoose={(next) => edits.submit({ kind: 'category', groups: [group], category: next })}
            >
              <PickerTrigger>
                <button
                  type="button"
                  data-control="category"
                  aria-disabled={isLocked}
                  aria-label={
                    isSaving
                      ? `Salvando… ${name}`
                      : category === null
                        ? `Escolher categoria de ${name}`
                        : `${category}, categoria de ${name}`
                  }
                  className={cn(
                    cellButton,
                    'min-h-8 wrap-anywhere',
                    !isSaving &&
                      category === null &&
                      'ml-0 border border-dashed border-destructive bg-card px-3 text-sm font-semibold text-destructive hover:bg-accent',
                    isSaving && 'text-muted-foreground',
                  )}
                >
                  {isSaving ? 'Salvando…' : (category ?? 'Escolher categoria')}
                </button>
              </PickerTrigger>
            </CategoryPicker>
          )}
        </td>
        <td className="pr-4">
          {!isPayment && (
            <TagPicker
              current={tags}
              onlyInIof={onlyInIof}
              isLocked={isLocked}
              isSaving={isSaving}
              onMenuOpenChange={onMenuOpenChange}
              onChange={(change, onRefusal) =>
                edits.submit({ kind: 'tags', groups: [group], ...change }, onRefusal)
              }
            >
              <PickerTrigger>
                <button
                  type="button"
                  data-control="tags"
                  aria-disabled={isLocked}
                  aria-label={
                    tags.length === 0 ? `Adicionar tag a ${name}` : `${tags.join(', ')}: tags de ${name}`
                  }
                  className={cn(
                    cellButton,
                    'flex min-h-8 flex-wrap items-center gap-x-2 gap-y-1 py-0.75 text-sm',
                  )}
                >
                  {tags.length === 0 ? (
                    <span className="text-muted-foreground">Adicionar</span>
                  ) : (
                    tags.map((tag) => (
                      <span key={tag} className={cn(chip, isTicked && 'bg-card')}>
                        {tag}
                      </span>
                    ))
                  )}
                </button>
              </PickerTrigger>
            </TagPicker>
          )}
        </td>
        <td
          className={cn(
            'text-right whitespace-nowrap',
            isMuted ? 'text-muted-foreground' : 'font-bold',
          )}
        >
          <span className="pr-4">{formatAmount(group.amount_cents)}</span>
        </td>
      </tr>
      {iofs.map((iof, position) => (
        <IofRow
          key={iof.ref}
          iof={iof}
          purchase={name}
          purchaseCategory={category}
          isLast={position === iofs.length - 1}
          isOutside={!isInside(iof, isFiltered)}
          isTicked={isTicked}
        />
      ))}
    </>
  )
}

function IofRow({
  iof,
  purchase,
  purchaseCategory,
  isLast,
  isOutside,
  isTicked,
}: {
  iof: Line
  purchase: string
  purchaseCategory: string | null
  isLast: boolean
  isOutside: boolean
  isTicked: boolean
}) {
  return (
    <tr
      className={cn(
        isTicked && 'bg-accent',
        'text-sm text-muted-foreground *:border-b *:p-0',
        isLast ? 'h-10' : 'h-8 *:border-transparent',
      )}
    >
      <td colSpan={2} />
      <th scope="row" className="relative font-normal">
        <Connector isLast={isLast} />
        <div className="flex flex-wrap items-center gap-x-3 pl-8">
          <span>
            {iof.type === 'iof_refund' ? 'Devolução do IOF' : 'IOF da compra'}
            <span className="sr-only">
              {iof.type === 'iof_refund' ? ` da compra de ${purchase}` : ` de ${purchase}`}
            </span>
          </span>
          {isOutside && <OutsideMark />}
        </div>
      </th>
      <td className="wrap-anywhere">
        {iof.category === null ? (
          <NoCategory />
        ) : iof.category === purchaseCategory ? (
          'Mesma categoria da compra'
        ) : (
          iof.category
        )}
        {iof.category !== purchaseCategory && ', diferente da compra'}
      </td>
      <td>
        <Tags names={iof.tags} isTicked={isTicked} />
      </td>
      <td className="text-right whitespace-nowrap">
        <span className="pr-4">{formatAmount(iof.amount_cents)}</span>
      </td>
    </tr>
  )
}

/** Only for the eyes: each IOF row also says in words which purchase it is from. */
function Connector({ isLast }: { isLast: boolean }) {
  return (
    <svg
      aria-hidden="true"
      viewBox={isLast ? '0 0 20 40' : '0 0 20 32'}
      className={cn('absolute top-0 left-0 w-5 fill-none stroke-chart-1', isLast ? 'h-10' : 'h-8')}
      strokeWidth="1.5"
    >
      <path d={isLast ? 'M6 0V20H20' : 'M6 0V32M6 16H20'} />
    </svg>
  )
}

const OutsideMark = () => <span className="text-sm text-muted-foreground">fora do filtro</span>

const NoCategory = () => <span className="font-semibold text-destructive">Sem categoria</span>

const chip =
  'rounded-sm bg-accent px-2.5 py-0.75 text-sm font-medium wrap-anywhere text-foreground'

/** Of an IOF line, which cannot be edited. */
function Tags({ names, isTicked }: { names: string[]; isTicked: boolean }) {
  if (names.length === 0) return null
  return (
    <ul className="flex flex-wrap gap-x-2 gap-y-1 py-1 pr-4">
      {names.map((name) => (
        <li key={name} className={cn(chip, isTicked && 'bg-card')}>
          {name}
        </li>
      ))}
    </ul>
  )
}
