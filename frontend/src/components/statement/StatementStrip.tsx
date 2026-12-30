import { StripNote } from '@/components/cedula/Cedula'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { monthName, monthNumber, transactionsText } from '@/lib/statement-text'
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
  const payments = statement.payment_count

  return (
    <StripNote
      month={monthNumber(statement.month)}
      totalCents={statement.total_cents}
      before={
        <Select value={statement.month} onValueChange={onMonthChange} onOpenChange={onMenuOpenChange}>
          <SelectTrigger
            aria-label="Fatura"
            className="gap-2.5 border-foreground font-semibold data-[size=default]:h-10"
          >
            <SelectValue>{statementName(statement.month)}</SelectValue>
          </SelectTrigger>
          <SelectContent position="popper" align="start">
            {statements.map(({ month }) => (
              <SelectItem key={month} value={month}>
                {statementName(month)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      }
      after={
        <div className="relative font-medium">
          <p>{transactionsText(statement.transaction_count)}</p>
          {/* Outside the flow, so that the count stays where Paper has it. */}
          {payments > 0 && (
            <p className="absolute top-full left-0 text-sm font-normal text-muted-foreground">
              <span aria-hidden="true">{payments} fora do total</span>
              <span className="sr-only">
                {payments === 1 ? '1 pagamento, fora do total' : `${payments} pagamentos, fora do total`}
              </span>
            </p>
          )}
        </div>
      }
    />
  )
}

export const statementName = (month: string) => `Fatura de ${monthName(month)}`
