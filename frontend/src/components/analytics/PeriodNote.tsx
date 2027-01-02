import { useState } from 'react'
import { EngravedTotal } from '@/components/cedula/EngravedTotal'
import { Background, Band } from '@/components/cedula/Guilloche'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import type { PeriodAnalytics } from '@/lib/analytics-api'
import {
  activePreset,
  presetRange,
  type MonthRange,
  type PeriodPreset,
} from '@/lib/analytics-link'
import { missingMonthsText, periodHeaderCount } from '@/lib/analytics-text'
import { formatAmount } from '@/lib/money'
import { monthName } from '@/lib/statement-text'
import type { ListedStatement } from '@/lib/transactions-api'
import { cn } from '@/lib/utils'

const presetButtons: { id: PeriodPreset; label: string }[] = [
  { id: '3M', label: '3M' },
  { id: '6M', label: '6M' },
  { id: '12M', label: '12M' },
  { id: 'year', label: 'Ano' },
  { id: 'all', label: 'Tudo' },
]

/** Consolidated period strip in the Cédula banknote language, drawn in Paper ("6 Análise"). */
export function PeriodNote({
  analytics,
  range,
  statements,
  onRangeChange,
}: {
  analytics: PeriodAnalytics
  range: MonthRange
  statements: ListedStatement[]
  onRangeChange: (next: MonthRange) => void
}) {
  const [preferredPreset, setPreferredPreset] = useState<PeriodPreset | null>(null)
  const currentPreset = activePreset(range.from, range.to, statements, preferredPreset)
  const monthOptions = buildMonthOptions(statements, range)
  const period = analytics.period
  const importedCount = period?.imported_months.length ?? 0
  const missingCount = period?.missing_months.length ?? 0

  return (
    <section
      aria-label="Resumo do período"
      className="@container/note relative w-full shrink-0 overflow-clip border border-foreground bg-card px-12 py-11"
    >
      <Background className="absolute -top-15 left-0" />
      <Band className="absolute top-2 left-0" />
      <Band className="absolute bottom-2 left-0" />

      <div className="relative flex flex-col gap-9">
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
          <div className="flex flex-wrap items-center gap-4">
            <div
              role="group"
              aria-label="Atalhos de período"
              className="flex h-10 items-center rounded-sm border border-input bg-background p-0.75"
            >
              {presetButtons.map(({ id, label }) => {
                const isActive = currentPreset === id
                return (
                  <button
                    key={id}
                    type="button"
                    aria-pressed={isActive}
                    onClick={() => {
                      const next = presetRange(id, statements)
                      if (next) {
                        setPreferredPreset(id)
                        onRangeChange(next)
                      }
                    }}
                    className={cn(
                      'flex h-8 cursor-pointer items-center rounded-[3px] px-3 text-sm outline-offset-2 outline-ring focus-visible:outline-2',
                      isActive
                        ? 'bg-primary font-semibold text-primary-foreground'
                        : 'font-medium text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {label}
                  </button>
                )
              })}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <Select
                value={range.from}
                onValueChange={(from) => {
                  setPreferredPreset(null)
                  onRangeChange({ from, to: from > range.to ? from : range.to })
                }}
              >
                <SelectTrigger
                  aria-label="Mês inicial"
                  className="cursor-pointer gap-2.5 border-input bg-card font-medium data-[size=default]:h-10"
                >
                  <SelectValue>{monthName(range.from)}</SelectValue>
                </SelectTrigger>
                <SelectContent position="popper" align="start">
                  {monthOptions.map((month) => (
                    <SelectItem key={month} value={month}>
                      {monthName(month)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <span className="text-sm font-medium text-muted-foreground">até</span>
              <Select
                value={range.to}
                onValueChange={(to) => {
                  setPreferredPreset(null)
                  onRangeChange({ from: to < range.from ? to : range.from, to })
                }}
              >
                <SelectTrigger
                  aria-label="Mês final"
                  className="cursor-pointer gap-2.5 border-input bg-card font-medium data-[size=default]:h-10"
                >
                  <SelectValue>{monthName(range.to)}</SelectValue>
                </SelectTrigger>
                <SelectContent position="popper" align="start">
                  {monthOptions.map((month) => (
                    <SelectItem key={month} value={month}>
                      {monthName(month)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          {period && (
            <div className="flex flex-wrap items-center gap-3">
              <p className="text-sm font-medium text-muted-foreground">
                {periodHeaderCount(period, analytics.matched_count, analytics.payment_count)}
              </p>
              {missingCount > 0 && (
                <span className="rounded-sm bg-accent px-2.5 py-1 text-[14px]/4.5 font-semibold text-destructive">
                  {missingMonthsText(missingCount)}
                </span>
              )}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-end justify-between gap-x-10 gap-y-6">
          <div className="min-w-0">
            <EngravedTotal cents={analytics.total_cents} use="preview" />
          </div>

          <div className="flex flex-wrap items-stretch gap-x-7 gap-y-4 pb-1">
            {analytics.average_cents !== null && (
              <Kpi
                label="Média mensal"
                value={`R$ ${formatAmount(analytics.average_cents)}`}
                sub={`em ${importedCount} ${importedCount === 1 ? 'mês' : 'meses'} com fatura`}
              />
            )}
            {analytics.highest_month && (
              <Kpi
                label="Maior mês"
                value={`R$ ${formatAmount(analytics.highest_month.total_cents)}`}
                sub={monthName(analytics.highest_month.month)}
              />
            )}
            {analytics.lowest_month && (
              <Kpi
                label="Menor mês"
                value={`R$ ${formatAmount(analytics.lowest_month.total_cents)}`}
                sub={monthName(analytics.lowest_month.month)}
              />
            )}
          </div>
        </div>
      </div>
    </section>
  )
}

function Kpi({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <div className="flex flex-col gap-1 border-l border-border pl-6">
      <p className="text-sm font-medium text-muted-foreground">{label}</p>
      <p className="font-display text-2xl/[34px] font-extrabold whitespace-nowrap">{value}</p>
      <p className="text-[14px]/4.5 text-muted-foreground">{sub}</p>
    </div>
  )
}

function buildMonthOptions(statements: ListedStatement[], range: MonthRange): string[] {
  const seen = new Set<string>(statements.map((each) => each.month))
  seen.add(range.from)
  seen.add(range.to)
  return [...seen].sort().reverse()
}
