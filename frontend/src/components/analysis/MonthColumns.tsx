import { EngravedBar } from '@/components/cedula/EngravedBar'
import { columnText, type Slot } from '@/lib/analysis-text'
import { formatAmount } from '@/lib/money'
import { monthName, shortMonth } from '@/lib/statement-text'
import { cn } from '@/lib/utils'

const [width, height] = [64, 200]

/** Columns start at zero: a month at or below it has only its amount. */
export function MonthColumns({
  slots,
  chosen,
  labelledBy,
}: {
  slots: Slot[]
  chosen: string
  labelledBy: string
}) {
  const maxCents = Math.max(...slots.map((slot) => slot.total_cents ?? 0))

  return (
    <ul aria-labelledby={labelledBy} className="flex h-64 items-end justify-between">
      {slots.map(({ month, total_cents: cents }) => {
        const isChosen = month === chosen
        return (
          <li
            key={month}
            className={cn(
              'flex w-16 flex-col items-center gap-1.5 text-sm',
              isChosen ? 'font-bold' : 'font-medium text-muted-foreground',
            )}
          >
            <span className="sr-only">
              {monthName(month)},{' '}
              {cents === null ? 'sem fatura' : `R$ ${formatAmount(cents)}`}
              {isChosen && ', mês escolhido'}
            </span>
            {cents === null ? (
              <EmptyColumn />
            ) : (
              <>
                <span aria-hidden="true" className="whitespace-nowrap">
                  {columnText(cents)}
                </span>
                <EngravedBar
                  cents={Math.max(0, cents)}
                  maxCents={maxCents}
                  length={height}
                  thickness={width}
                  direction="column"
                  tone={isChosen ? 'default' : 'muted'}
                />
              </>
            )}
            <span aria-hidden="true">{shortMonth(month)}</span>
          </li>
        )
      })}
    </ul>
  )
}

/** A month without a statement. CSS does not let one choose the dashes. */
function EmptyColumn() {
  return (
    <svg aria-hidden="true" focusable="false" width={width} height={height} fill="none">
      <rect
        x="0.75"
        y="0.75"
        width={width - 1.5}
        height={height - 1.5}
        stroke="var(--color-input)"
        strokeWidth="1.5"
        strokeDasharray="5 5"
      />
    </svg>
  )
}
