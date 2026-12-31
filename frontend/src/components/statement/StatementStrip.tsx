import { StripNote } from '@/components/cedula/Cedula'
import { MonthSelect } from '@/components/MonthSelect'
import { PaymentsNote } from '@/components/PaymentsNote'
import { monthNumber, transactionsText } from '@/lib/statement-text'
import type { ListedStatement } from '@/lib/transactions-api'

/** The whole statement, whatever the filters: its month, total and count. */
export function StatementStrip({
  statement,
  statements,
  onMonthChange,
  onMenuOpenChange,
}: {
  statement: ListedStatement
  statements: ListedStatement[]
  onMonthChange: (month: string) => void
  onMenuOpenChange: (isOpen: boolean) => void
}) {
  return (
    <StripNote
      month={monthNumber(statement.month)}
      totalCents={statement.total_cents}
      before={
        <MonthSelect
          month={statement.month}
          statements={statements}
          onMonthChange={onMonthChange}
          onMenuOpenChange={onMenuOpenChange}
        />
      }
      after={
        <div className="relative font-medium">
          <p>{transactionsText(statement.transaction_count)}</p>
          <PaymentsNote count={statement.payment_count} />
        </div>
      }
    />
  )
}
