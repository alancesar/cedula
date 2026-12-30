import { useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { Button } from '@/components/ui/button'
import { formatAmount } from '@/lib/money'
import { matchedLines } from '@/lib/result-text'
import { dayText, transactionsText } from '@/lib/statement-text'
import type { Group, Line, TransactionList } from '@/lib/transactions-api'
import { cn } from '@/lib/utils'

/** About one more click for a usual statement. A purchase and its IOF are one row. */
const pageSize = 50

/** Give it a `key` with the filters, so that each result starts on its first page. */
export function TransactionTable({
  list,
  isFiltered,
}: {
  list: TransactionList
  isFiltered: boolean
}) {
  const [limit, setLimit] = useState(pageSize)
  const bodyRef = useRef<HTMLTableSectionElement>(null)
  const groups = list.transactions.slice(0, limit)
  const shownCount = matchedLines(groups).length

  function showMore() {
    flushSync(() => setLimit(limit + pageSize))
    // The button may be gone, and the new rows are what was asked for.
    bodyRef.current?.querySelector<HTMLElement>(`[data-row="${limit}"]`)?.focus()
  }

  return (
    <>
      {/* The first 40 px of the date are where item 11 puts the checkboxes. */}
      <table className="w-full table-fixed border-separate border-spacing-0 text-left">
        <caption className="sr-only">Lançamentos</caption>
        <colgroup>
          <col className="w-35" />
          <col />
          <col className="w-[20.58%]" />
          <col className="w-[22.56%]" />
          <col className="w-41.5" />
        </colgroup>
        <thead>
          <tr className="h-12 text-sm font-semibold text-muted-foreground *:border-b *:border-foreground *:p-0 *:font-semibold">
            <th scope="col">
              <span className="pl-14">Data</span>
            </th>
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
            <GroupRows key={group.ref} group={group} index={index} isFiltered={isFiltered} />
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

function GroupRows({
  group,
  index,
  isFiltered,
}: {
  group: Group
  index: number
  isFiltered: boolean
}) {
  const { iofs, installment } = group
  const isPayment = group.type === 'payment'
  const isOutside = isFiltered && !group.matched
  const name = group.merchant ?? group.description
  // A payment and a line outside the filters are not in the sum above.
  const isMuted = isPayment || isOutside

  return (
    <>
      <tr
        data-row={index}
        tabIndex={-1}
        className={cn(
          'h-12.5 -outline-offset-2 outline-ring *:border-b *:p-0 focus-visible:outline-2',
          iofs.length > 0 && '*:border-transparent',
        )}
      >
        <td className="text-muted-foreground">
          <span className="pl-14">{dayText(group.posted_on)}</span>
        </td>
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
        <td className={cn('wrap-anywhere', isMuted && 'text-muted-foreground')}>
          {isPayment ? 'Fora do total' : (group.category ?? <NoCategory />)}
        </td>
        <td>
          <Tags names={group.tags} />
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
          purchaseCategory={group.category}
          isLast={position === iofs.length - 1}
          isOutside={isFiltered && !iof.matched}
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
}: {
  iof: Line
  purchase: string
  purchaseCategory: string | null
  isLast: boolean
  isOutside: boolean
}) {
  return (
    <tr
      className={cn(
        'text-sm text-muted-foreground *:border-b *:p-0',
        isLast ? 'h-10' : 'h-8 *:border-transparent',
      )}
    >
      <td />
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
      </td>
      <td>
        <Tags names={iof.tags} />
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

function Tags({ names }: { names: string[] }) {
  if (names.length === 0) return null
  return (
    <ul className="flex flex-wrap gap-x-2 gap-y-1 py-1 pr-4">
      {names.map((name) => (
        <li
          key={name}
          className="rounded-sm bg-accent px-2.5 py-0.75 text-sm font-medium wrap-anywhere text-foreground"
        >
          {name}
        </li>
      ))}
    </ul>
  )
}
