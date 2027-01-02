import { useState } from 'react'
import { Link } from 'react-router'
import { columnText } from '@/lib/analysis-text'
import type { AnalyzedPeriod, MonthSeriesPoint } from '@/lib/analytics-api'
import {
  averageMonthlyText,
  periodSlots,
  shortMonthYear,
  type PeriodSlot,
} from '@/lib/analytics-text'
import { formatAmount } from '@/lib/money'
import { statementPath } from '@/lib/statement-link'
import { monthName, transactionsText } from '@/lib/statement-text'
import { cn } from '@/lib/utils'

type Mode = 'bars' | 'line'

const chartWidth = 1240
const chartHeight = 256
const padTop = 34
const padBottom = 36
const plotBottom = chartHeight - padBottom
const plotHeight = plotBottom - padTop

export function MonthlyEvolutionChart({
  period,
  months,
  averageCents,
  highestMonth,
}: {
  period: AnalyzedPeriod
  months: MonthSeriesPoint[]
  averageCents: number | null
  highestMonth: string | null
}) {
  const [mode, setMode] = useState<Mode>('bars')
  const [selectedMonth, setSelectedMonth] = useState<string | null>(null)

  const slots = periodSlots(period.from_month, period.to_month, months)
  const importedCount = period.imported_months.length
  const values = slots
    .map((slot) => slot.total_cents)
    .filter((cents): cents is number => cents !== null)

  const maxCents = Math.max(
    1,
    averageCents !== null && averageCents > 0 ? averageCents : 0,
    ...values,
  )
  const minCents = Math.min(
    0,
    averageCents !== null && averageCents < 0 ? averageCents : 0,
    ...values,
  )
  const span = Math.max(1, maxCents - minCents)

  const yOf = (cents: number) =>
    padTop + Math.round(((maxCents - cents) / span) * plotHeight)
  const zeroY = yOf(0)

  const step = slots.length > 0 ? chartWidth / slots.length : chartWidth
  const barWidth = Math.min(72, Math.max(14, Math.floor(step * 0.44)))
  const showValueLabels = slots.length <= 14
  const labelStride = slots.length <= 14 ? 1 : Math.ceil(slots.length / 12)

  const avgY = averageCents !== null && importedCount >= 2 ? yOf(averageCents) : null

  const defaultMonth =
    highestMonth ?? period.imported_months[period.imported_months.length - 1] ?? null
  const activeMonth =
    selectedMonth && slots.some((each) => each.month === selectedMonth)
      ? selectedMonth
      : defaultMonth
  const activeSlot =
    (activeMonth ? slots.find((each) => each.month === activeMonth) : null) ?? null

  const lineSegments = buildLineSegments(slots, step, yOf)

  return (
    <section className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-baseline gap-2">
          <h2 id="evolucao-mensal" className="font-display text-2xl font-extrabold">
            Evolução mensal
          </h2>
          <span className="text-sm text-muted-foreground">em R$</span>
        </div>

        <div className="flex flex-wrap items-center gap-5">
          <div className="flex items-center gap-2">
            {avgY !== null && (
              <svg aria-hidden="true" width="20" height="2" viewBox="0 0 20 2">
                <line
                  x1="0"
                  y1="1"
                  x2="20"
                  y2="1"
                  stroke="var(--color-destructive)"
                  strokeWidth="1.5"
                  strokeDasharray="4 3"
                />
              </svg>
            )}
            <p className="text-sm font-medium text-muted-foreground">
              {averageMonthlyText(averageCents, importedCount)}
            </p>
          </div>

          <div
            role="group"
            aria-label="Modo do gráfico de evolução mensal"
            className="flex h-9 items-center rounded-sm border border-input bg-card p-0.75"
          >
            {(
              [
                ['bars', 'Barras'],
                ['line', 'Linha'],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                aria-pressed={mode === id}
                onClick={() => setMode(id)}
                className={cn(
                  'flex h-7 items-center rounded-[3px] px-3 text-[14px]/4.5 outline-offset-2 outline-ring focus-visible:outline-2',
                  mode === id
                    ? 'bg-primary font-semibold text-primary-foreground'
                    : 'font-medium text-muted-foreground hover:text-foreground',
                )}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className="flex flex-col gap-3 rounded-sm border border-border bg-card px-6 py-6 sm:px-9">
        <svg
          aria-hidden="true"
          viewBox={`0 0 ${chartWidth} ${chartHeight}`}
          className="h-auto w-full overflow-visible"
        >
          {[0, 0.33, 0.66, 1].map((fraction) => {
            const y = Math.round(plotBottom - fraction * plotHeight)
            return (
              <line
                key={fraction}
                x1="0"
                y1={y}
                x2={chartWidth}
                y2={y}
                stroke="var(--color-accent)"
                strokeWidth="1"
              />
            )
          })}

          <line
            x1="0"
            y1={zeroY}
            x2={chartWidth}
            y2={zeroY}
            stroke="var(--color-border)"
            strokeWidth="1.5"
          />

          {avgY !== null && (
            <line
              x1="0"
              y1={avgY}
              x2={chartWidth}
              y2={avgY}
              stroke="var(--color-destructive)"
              strokeWidth="1.5"
              strokeDasharray="6 4"
            />
          )}

          {slots.map((slot, index) => {
            const cx = Math.round(step * index + step / 2)
            const isMissing = slot.total_cents === null
            const isActive = slot.month === activeMonth
            const isHighest = slot.month === highestMonth && importedCount >= 2

            if (isMissing) {
              return (
                <g
                  key={slot.month}
                  onMouseEnter={() => setSelectedMonth(slot.month)}
                  onClick={() => setSelectedMonth(slot.month)}
                  className="cursor-pointer"
                >
                  <rect
                    x={step * index}
                    y={0}
                    width={step}
                    height={chartHeight}
                    fill="transparent"
                  />
                  <rect
                    x={cx - barWidth / 2}
                    y={padTop}
                    width={barWidth}
                    height={zeroY - padTop}
                    fill="var(--color-background)"
                    stroke={isActive ? 'var(--color-foreground)' : 'var(--color-input)'}
                    strokeWidth="1.5"
                    strokeDasharray="5 5"
                  />
                </g>
              )
            }

            const cents = slot.total_cents ?? 0
            const valueY = yOf(cents)
            const isNegative = cents < 0
            const barLength =
              cents === 0 ? 0 : Math.max(3, Math.abs(zeroY - valueY))
            const yEnd = isNegative ? zeroY + barLength : zeroY - barLength
            const labelY = isNegative
              ? Math.min(plotBottom - 4, yEnd + 16)
              : Math.max(18, yEnd - 10)

            return (
              <g
                key={slot.month}
                onMouseEnter={() => setSelectedMonth(slot.month)}
                onClick={() => setSelectedMonth(slot.month)}
                className="cursor-pointer"
              >
                <rect
                  x={step * index}
                  y={0}
                  width={step}
                  height={chartHeight}
                  fill="transparent"
                />
                {mode === 'bars' && barLength > 0 && (
                  <line
                    x1={cx}
                    y1={zeroY}
                    x2={cx}
                    y2={yEnd}
                    stroke={
                      isNegative
                        ? 'var(--color-chart-muted)'
                        : isActive || isHighest
                          ? 'var(--color-foreground)'
                          : 'var(--color-chart-1)'
                    }
                    strokeWidth={barWidth}
                    strokeDasharray="2.5 1.5"
                  />
                )}
                {mode === 'bars' && showValueLabels && (
                  <g>
                    <rect
                      x={cx - 32}
                      y={labelY - 14}
                      width={64}
                      height={19}
                      rx={3}
                      fill="var(--color-card)"
                      fillOpacity={0.92}
                    />
                    <text
                      x={cx}
                      y={labelY}
                      textAnchor="middle"
                      fontSize="14"
                      fontWeight={isActive || isHighest ? 700 : 500}
                      fill={
                        isActive || isHighest
                          ? 'var(--color-foreground)'
                          : 'var(--color-muted-foreground)'
                      }
                    >
                      {columnText(cents)}
                    </text>
                  </g>
                )}
              </g>
            )
          })}

          {mode === 'line' && (
            <>
              {lineSegments.map((path, index) => (
                <path
                  key={index}
                  d={path}
                  fill="none"
                  stroke="var(--color-chart-1)"
                  strokeWidth="2.5"
                />
              ))}
              {slots.map((slot, index) => {
                if (slot.total_cents === null) return null
                const cx = Math.round(step * index + step / 2)
                const cy = yOf(slot.total_cents)
                const isActive = slot.month === activeMonth
                const isNegative = slot.total_cents < 0
                const strokeColor = isNegative
                  ? 'var(--color-chart-muted)'
                  : 'var(--color-chart-1)'
                return (
                  <circle
                    key={slot.month}
                    cx={cx}
                    cy={cy}
                    r={isActive ? 6 : 4.5}
                    fill={isActive ? strokeColor : 'var(--color-card)'}
                    stroke={isActive ? 'var(--color-card)' : strokeColor}
                    strokeWidth="2.5"
                    onMouseEnter={() => setSelectedMonth(slot.month)}
                    onClick={() => setSelectedMonth(slot.month)}
                    className="cursor-pointer"
                  />
                )
              })}
            </>
          )}

          {slots.map((slot, index) => {
            if (index % labelStride !== 0 && index !== slots.length - 1) return null
            const cx = Math.round(step * index + step / 2)
            const isHighlighted = slot.month === activeMonth
            return (
              <text
                key={`label-${slot.month}`}
                x={cx}
                y={chartHeight - 8}
                textAnchor="middle"
                fontSize="14"
                fontWeight={isHighlighted ? 700 : 500}
                fill={
                  isHighlighted ? 'var(--color-foreground)' : 'var(--color-muted-foreground)'
                }
              >
                {shortMonthYear(slot.month)}
              </text>
            )
          })}
        </svg>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-3 text-sm">
          {activeSlot ? (
            <>
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                <strong className="font-semibold text-foreground">
                  {monthName(activeSlot.month)}
                </strong>
                {activeSlot.total_cents === null ? (
                  <span className="text-muted-foreground">Sem fatura importada</span>
                ) : (
                  <>
                    <span className="font-bold text-foreground">
                      R$ {formatAmount(activeSlot.total_cents)}
                    </span>
                    <span className="text-muted-foreground">
                      {transactionsText(activeSlot.transaction_count)}
                    </span>
                  </>
                )}
              </div>
              {activeSlot.total_cents !== null && (
                <div className="flex items-center gap-4">
                  <Link
                    to={`/?mes=${activeSlot.month}`}
                    className="font-semibold text-destructive underline-offset-4 hover:underline"
                  >
                    Abrir mês no Resumo →
                  </Link>
                  <Link
                    to={statementPath({ month: activeSlot.month })}
                    className="font-medium text-muted-foreground underline-offset-4 hover:text-foreground hover:underline"
                  >
                    Ver no Extrato
                  </Link>
                </div>
              )}
            </>
          ) : (
            <p className="text-muted-foreground">
              Selecione um mês para ver detalhes e abrir o Resumo.
            </p>
          )}
        </div>

        <ul aria-labelledby="evolucao-mensal" className="sr-only">
          {slots.map((slot) => (
            <li key={slot.month}>
              <button
                type="button"
                onFocus={() => setSelectedMonth(slot.month)}
                onClick={() => setSelectedMonth(slot.month)}
              >
                {monthName(slot.month)},{' '}
                {slot.total_cents === null
                  ? 'sem fatura'
                  : `R$ ${formatAmount(slot.total_cents)}`}
              </button>
            </li>
          ))}
        </ul>
      </div>
    </section>
  )
}

function buildLineSegments(
  slots: PeriodSlot[],
  step: number,
  yOf: (cents: number) => number,
): string[] {
  const segments: string[] = []
  let current: string[] = []
  slots.forEach((slot, index) => {
    if (slot.total_cents === null) {
      if (current.length >= 2) segments.push(`M ${current.join(' L ')}`)
      current = []
      return
    }
    const cx = Math.round(step * index + step / 2)
    current.push(`${cx} ${yOf(slot.total_cents)}`)
  })
  if (current.length >= 2) segments.push(`M ${current.join(' L ')}`)
  return segments
}
