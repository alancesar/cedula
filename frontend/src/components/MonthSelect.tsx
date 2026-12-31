import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { monthName } from '@/lib/statement-text'

/** Chooses the statement. */
export function MonthSelect({
  month,
  shownMonth = month,
  statements,
  onMonthChange,
  onMenuOpenChange,
}: {
  /** The one chosen. */
  month: string
  /** The one whose numbers are on screen, while the chosen one loads. */
  shownMonth?: string
  statements: { month: string }[]
  onMonthChange: (month: string) => void
  onMenuOpenChange?: (isOpen: boolean) => void
}) {
  return (
    <Select value={month} onValueChange={onMonthChange} onOpenChange={onMenuOpenChange}>
      <SelectTrigger
        aria-label="Fatura"
        className="gap-2.5 border-foreground font-semibold data-[size=default]:h-10"
      >
        <SelectValue>{statementName(shownMonth)}</SelectValue>
      </SelectTrigger>
      <SelectContent position="popper" align="start">
        {statements.map((each) => (
          <SelectItem key={each.month} value={each.month}>
            {statementName(each.month)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

const statementName = (month: string) => `Fatura de ${monthName(month)}`
