import { PreviewNote } from '@/components/cedula/Cedula'
import { Band } from '@/components/cedula/Guilloche'
import { formatAmount } from '@/lib/money'
import {
  monthNumber,
  paymentsText,
  periodText,
  transactionsText,
} from '@/lib/statement-text'
import type { CurrentStatement, StatementPreview } from '@/lib/statements-api'
import { cn } from '@/lib/utils'

/** What was read from the file, as a note, and what is already stored. */
export function StatementNote({ preview, isDone }: { preview: StatementPreview; isDone: boolean }) {
  const { situation, current_statement: current } = preview
  const isRepeated = !isDone && situation === 'repeated_file'
  const replaced = !isDone && situation === 'month_imported' ? current : null
  // A repeated file belongs to the month it was imported in, not the one asked.
  const month = isRepeated && current ? current.month : preview.month
  const period = periodText(preview.period_start, preview.period_end)
  const payments = paymentsText(preview.payment_count, preview.transaction_count)

  return (
    <>
      <PreviewNote
        month={monthNumber(month)}
        totalCents={preview.total_cents}
        top={
          <>
            <p className="text-base/[22px] font-semibold">
              {replaced ? `Nova fatura, de ${period}` : `Período de ${period}`}
            </p>
            {/* No height of its own, so that the total stays where Paper has it. */}
            {payments && <p className="-mb-6 pt-1 text-sm text-muted-foreground">{payments}</p>}
          </>
        }
        bottom={
          <>
            <Count value={preview.transaction_count} one="lançamento" many="lançamentos" />
            <Count
              value={preview.categorized_count}
              one="já categorizado"
              many="já categorizados"
            />
            <Count
              value={preview.uncategorized_count}
              one="sem categoria"
              many="sem categoria"
              isPending={preview.uncategorized_count > 0}
            />
          </>
        }
        stamp={isRepeated && <Stamp />}
      />
      {replaced && <CurrentStrip statement={replaced} />}
    </>
  )
}

function Count({
  value,
  one,
  many,
  isPending = false,
}: {
  value: number
  one: string
  many: string
  isPending?: boolean
}) {
  return (
    <div className="flex flex-col gap-0.5">
      <p
        className={cn(
          'font-display text-[30px]/9 font-extrabold',
          isPending && 'text-destructive',
        )}
      >
        {value}
      </p>
      <p className="text-base/[22px] font-medium">{value === 1 ? one : many}</p>
    </div>
  )
}

/** Smaller in a narrow note, where it would cover the counts. */
function Stamp() {
  return (
    <p className="absolute top-73 left-112 origin-top-left -rotate-7 border-4 border-double border-destructive bg-card px-5.5 py-2.5 font-display text-[38px]/[46px] font-black tracking-[0.01em] whitespace-nowrap text-destructive @max-[780px]/note:right-6 @max-[780px]/note:left-auto @max-[780px]/note:px-3 @max-[780px]/note:py-1.5 @max-[780px]/note:text-[22px]/7">
      Já importada
    </p>
  )
}

/** The edge of the stored note, showing from under the new one. */
function CurrentStrip({ statement }: { statement: CurrentStatement }) {
  return (
    <div className="relative h-15 w-full max-w-200 overflow-clip border border-t-0 border-chart-muted bg-accent">
      <Band inkless className="absolute bottom-1 -left-64 h-3.5" />
      <div className="absolute right-9.5 bottom-[23px] left-10 flex justify-between gap-4 whitespace-nowrap">
        <p className="font-semibold">Fatura atual, que será substituída</p>
        <p>
          {`${transactionsText(statement.transaction_count)}, R$ ${formatAmount(statement.total_cents)}`}
        </p>
      </div>
    </div>
  )
}
