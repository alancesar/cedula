import { FullNote } from '@/components/cedula/Cedula'
import { MonthSelect } from '@/components/MonthSelect'
import { PaymentsNote } from '@/components/PaymentsNote'
import type { AnalysisView } from '@/lib/analysis-api'
import { isAnalysisFiltered } from '@/lib/analysis-link'
import { comparisonText, countText, serialNumber } from '@/lib/analysis-text'
import { monthNumber } from '@/lib/statement-text'

/** The month as a note: what the filters found, and the whole statement's number. */
export function AnalysisNote({
  analysis,
  view: { filters, statements },
  month,
  onMonthChange,
}: {
  analysis: NonNullable<AnalysisView['analysis']>
  view: AnalysisView
  /** The one chosen, which may still be loading. */
  month: string
  onMonthChange: (month: string) => void
}) {
  const { statement } = analysis
  const { strong, rest } = comparisonText(analysis, statements.length)

  return (
    <FullNote
      month={monthNumber(statement.month)}
      totalCents={analysis.total_cents}
      top={
        <>
          <MonthSelect
            month={month}
            shownMonth={statement.month}
            statements={statements}
            onMonthChange={onMonthChange}
          />
          <div className="relative text-sm font-medium text-muted-foreground">
            <p>{countText(analysis, isAnalysisFiltered(filters))}</p>
            <PaymentsNote count={analysis.payment_count} />
          </div>
        </>
      }
      bottom={
        <>
          <p className="text-[17px]/6 font-medium">
            {strong && <strong className="font-bold">{strong}</strong>}
            {rest}
          </p>
          <p className="font-display text-[18px]/6 font-bold tracking-[0.08em] text-destructive">
            {serialNumber(statement)}
          </p>
        </>
      }
    />
  )
}
