import { useState } from 'react'
import { Link } from 'react-router'
import { colorOfSeries } from '@/components/analytics/chart-palette'
import type { AnalyzedPeriod, CategoryEvolution, CategorySeries } from '@/lib/analytics-api'
import { periodSlots, shortMonthYear } from '@/lib/analytics-text'
import { formatAmount } from '@/lib/money'
import { monthName } from '@/lib/statement-text'
import { cn } from '@/lib/utils'

type Mode = 'stacked' | 'lines'

const chartWidth = 1240
const chartHeight = 248
const padTop = 20
const padBottom = 34
const baselineY = chartHeight - padBottom
const plotHeight = baselineY - padTop
const segmentGap = 1.5

export function CategoryEvolutionChart({
  period,
  evolution,
  onToggleCategory,
}: {
  period: AnalyzedPeriod
  evolution: CategoryEvolution
  onToggleCategory: (category: string) => void
}) {
  const [mode, setMode] = useState<Mode>('stacked')
  const [hoveredSeries, setHoveredSeries] = useState<string | null>(null)
  const [selectedMonth, setSelectedMonth] = useState<string | null>(null)

  const slots = periodSlots(
    period.from_month,
    period.to_month,
    evolution.months.map((month) => ({ month, total_cents: 0, transaction_count: 0 })),
  )
  const importedIndex = new Map(evolution.months.map((month, idx) => [month, idx]))

  const colored = evolution.series.map((series, idx) => {
    const categoryIdx = evolution.series
      .slice(0, idx)
      .filter((each) => each.kind === 'category').length
    return { series, color: colorOfSeries(series, categoryIdx) }
  })

  const maxStacked = Math.max(
    1,
    ...evolution.months.map((_, idx) =>
      evolution.series.reduce((sum, each) => sum + each.points[idx], 0),
    ),
  )
  const maxSingle = Math.max(1, ...evolution.series.flatMap((each) => each.points))
  const maxValue = mode === 'stacked' ? maxStacked : maxSingle

  const step = slots.length > 0 ? chartWidth / slots.length : chartWidth
  const barWidth = Math.min(72, Math.max(14, Math.floor(step * 0.44)))
  const labelStride = slots.length <= 14 ? 1 : Math.ceil(slots.length / 12)
  const yOf = (cents: number) =>
    baselineY - Math.round((Math.max(0, cents) / maxValue) * plotHeight)

  const defaultMonth = evolution.months[evolution.months.length - 1] ?? null
  const activeMonth =
    selectedMonth && slots.some((each) => each.month === selectedMonth)
      ? selectedMonth
      : defaultMonth
  const activeIdx = activeMonth !== null ? importedIndex.get(activeMonth) : undefined
  const hasMissing = period.missing_months.length > 0

  return (
    <section className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-baseline gap-2">
          <h2 id="evolucao-por-categoria" className="font-display text-2xl font-extrabold">
            Evolução por categoria
          </h2>
          <span className="text-sm text-muted-foreground">em R$</span>
        </div>

        <div
          role="group"
          aria-label="Modo do gráfico por categoria"
          className="flex h-9 items-center rounded-sm border border-input bg-card p-0.75"
        >
          {(
            [
              ['stacked', 'Empilhado'],
              ['lines', 'Linhas'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              aria-pressed={mode === id}
              onClick={() => setMode(id)}
              className={cn(
                'flex h-7 cursor-pointer items-center rounded-[3px] px-3 text-[14px]/4.5 outline-offset-2 outline-ring focus-visible:outline-2',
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

      <div className="flex flex-col gap-5 rounded-sm border border-border bg-card px-6 py-6 sm:px-9">
        {colored.length > 0 ? (
          <>
            <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
              {colored.map(({ series, color }) => {
                const label =
                  series.kind === 'other'
                    ? `${series.name} (${series.category_count})`
                    : series.name
                const isDimmed = hoveredSeries !== null && hoveredSeries !== series.key
                const clickable = series.kind === 'category'
                return (
                  <button
                    key={series.key}
                    type="button"
                    disabled={!clickable}
                    onMouseEnter={() => setHoveredSeries(series.key)}
                    onMouseLeave={() => setHoveredSeries(null)}
                    onClick={() => clickable && onToggleCategory(series.name)}
                    className={cn(
                      'flex items-center gap-2 text-[14px]/4.5 font-medium outline-offset-4 outline-ring focus-visible:outline-2',
                      clickable ? 'cursor-pointer hover:underline' : 'cursor-default',
                      series.kind === 'other' ? 'text-muted-foreground' : 'text-foreground',
                      isDimmed && 'opacity-30',
                    )}
                  >
                    <span
                      aria-hidden="true"
                      className="size-3 shrink-0 rounded-[2px]"
                      style={{ backgroundColor: color }}
                    />
                    <span>{label}</span>
                  </button>
                )
              })}
              {hasMissing && (
                <span className="flex items-center gap-2 text-[14px]/4.5 font-medium text-muted-foreground">
                  <svg aria-hidden="true" width="16" height="12" viewBox="0 0 16 12">
                    <rect
                      x="1"
                      y="1"
                      width="14"
                      height="10"
                      fill="none"
                      stroke="var(--color-input)"
                      strokeWidth="1.5"
                      strokeDasharray="3 2"
                    />
                  </svg>
                  Mês sem fatura (não interpolado)
                </span>
              )}
            </div>

            <svg
              aria-hidden="true"
              viewBox={`0 0 ${chartWidth} ${chartHeight}`}
              className="h-auto w-full overflow-visible"
            >
              {[0, 0.33, 0.66, 1].map((fraction) => {
                const y = Math.round(baselineY - fraction * plotHeight)
                return (
                  <line
                    key={fraction}
                    x1="0"
                    y1={y}
                    x2={chartWidth}
                    y2={y}
                    stroke={fraction === 0 ? 'var(--color-border)' : 'var(--color-accent)'}
                    strokeWidth="1"
                  />
                )
              })}

              {slots.map((slot, slotIdx) => {
                const cx = Math.round(step * slotIdx + step / 2)
                const dataIdx = importedIndex.get(slot.month)
                const isActive = slot.month === activeMonth

                if (dataIdx === undefined) {
                  return (
                    <g
                      key={slot.month}
                      data-month={slot.month}
                      onClick={() => setSelectedMonth(slot.month)}
                      className="cursor-pointer transition-opacity hover:opacity-80"
                    >
                      <rect
                        x={step * slotIdx}
                        y={0}
                        width={step}
                        height={chartHeight}
                        fill="transparent"
                      />
                      <rect
                        x={cx - barWidth / 2}
                        y={padTop}
                        width={barWidth}
                        height={plotHeight}
                        fill="var(--color-background)"
                        stroke={isActive ? 'var(--color-foreground)' : 'var(--color-input)'}
                        strokeWidth="1.5"
                        strokeDasharray="5 5"
                      />
                    </g>
                  )
                }

                if (mode !== 'stacked') {
                  return (
                    <g
                      key={slot.month}
                      data-month={slot.month}
                      onClick={() => setSelectedMonth(slot.month)}
                      className="cursor-pointer"
                    >
                      <rect
                        x={step * slotIdx}
                        y={0}
                        width={step}
                        height={chartHeight}
                        fill="transparent"
                      />
                    </g>
                  )
                }

                const positiveSlices = colored.filter(
                  ({ series }) => series.points[dataIdx] > 0,
                )
                const totalGap = Math.max(0, positiveSlices.length - 1) * segmentGap
                const usableHeight = Math.max(0, plotHeight - totalGap)
                let cursorY = baselineY

                return (
                  <g
                    key={slot.month}
                    data-month={slot.month}
                    onClick={() => setSelectedMonth(slot.month)}
                    className="cursor-pointer transition-opacity hover:opacity-80"
                  >
                    <rect
                      x={step * slotIdx}
                      y={0}
                      width={step}
                      height={chartHeight}
                      fill="transparent"
                    />
                    {positiveSlices.map(({ series, color }) => {
                      const cents = series.points[dataIdx]
                      const rawH = (cents / maxValue) * usableHeight
                      const h = Math.max(1.5, rawH)
                      const y1 = cursorY
                      const y2 = Math.max(padTop, cursorY - h)
                      if (y1 <= y2) return null
                      cursorY = y2 - segmentGap
                      const isDimmed = hoveredSeries !== null && hoveredSeries !== series.key
                      return (
                        <line
                          key={series.key}
                          x1={cx}
                          y1={y1}
                          x2={cx}
                          y2={y2}
                          stroke={color}
                          strokeWidth={barWidth}
                          strokeDasharray="2.5 1.5"
                          opacity={isDimmed ? 0.2 : 1}
                        />
                      )
                    })}
                  </g>
                )
              })}

              {mode === 'lines' &&
                colored.map(({ series, color }) => {
                  const isDimmed = hoveredSeries !== null && hoveredSeries !== series.key
                  const segments = buildSeriesSegments(slots, importedIndex, series, step, yOf)
                  return (
                    <g key={series.key} opacity={isDimmed ? 0.2 : 1}>
                      {segments.map((d, idx) => (
                        <path
                          key={idx}
                          d={d}
                          fill="none"
                          stroke={color}
                          strokeWidth="2.5"
                        />
                      ))}
                      {slots.map((slot, slotIdx) => {
                        const dataIdx = importedIndex.get(slot.month)
                        if (dataIdx === undefined) return null
                        const cx = Math.round(step * slotIdx + step / 2)
                        const cy = yOf(series.points[dataIdx])
                        const isActive = slot.month === activeMonth
                        return (
                          <circle
                            key={slot.month}
                            cx={cx}
                            cy={cy}
                            r={isActive ? 5.5 : 4}
                            fill={isActive ? color : 'var(--color-card)'}
                            stroke={isActive ? 'var(--color-card)' : color}
                            strokeWidth="2.5"
                            onClick={() => setSelectedMonth(slot.month)}
                            className="cursor-pointer"
                          />
                        )
                      })}
                    </g>
                  )
                })}

              {slots.map((slot, index) => {
                if (index % labelStride !== 0 && index !== slots.length - 1) return null
                const cx = Math.round(step * index + step / 2)
                const isActive = slot.month === activeMonth
                return (
                  <text
                    key={`cat-label-${slot.month}`}
                    x={cx}
                    y={chartHeight - 8}
                    textAnchor="middle"
                    fontSize="14"
                    fontWeight={isActive ? 700 : 500}
                    fill={isActive ? 'var(--color-foreground)' : 'var(--color-muted-foreground)'}
                  >
                    {shortMonthYear(slot.month)}
                  </text>
                )
              })}
            </svg>

            {activeMonth && (
              <div className="flex flex-wrap items-center justify-between gap-4 border-t border-border pt-3 text-sm">
                {activeIdx !== undefined ? (
                  <>
                    <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5">
                      <strong className="font-semibold text-foreground">
                        {monthName(activeMonth)}
                      </strong>
                      {colored
                        .filter(({ series }) => series.points[activeIdx] > 0)
                        .map(({ series, color }) => (
                          <span key={series.key} className="inline-flex items-center gap-1.5">
                            <span
                              aria-hidden="true"
                              className="size-2.5 rounded-[2px]"
                              style={{ backgroundColor: color }}
                            />
                            <span className="text-muted-foreground">{series.name}:</span>
                            <strong className="font-semibold text-foreground">
                              R$ {formatAmount(series.points[activeIdx])}
                            </strong>
                          </span>
                        ))}
                    </div>
                    <Link
                      to={`/?mes=${activeMonth}`}
                      className="font-semibold text-destructive underline-offset-4 hover:underline"
                    >
                      Abrir mês no Resumo →
                    </Link>
                  </>
                ) : (
                  <div className="flex items-center gap-4">
                    <strong className="font-semibold text-foreground">
                      {monthName(activeMonth)}
                    </strong>
                    <span className="text-muted-foreground">Sem fatura importada</span>
                  </div>
                )}
              </div>
            )}

            <ul aria-labelledby="evolucao-por-categoria" className="sr-only">
              {slots.map((slot) => {
                const idx = importedIndex.get(slot.month)
                const summary =
                  idx === undefined
                    ? 'sem fatura'
                    : colored
                        .filter(({ series }) => series.points[idx] > 0)
                        .map(
                          ({ series }) =>
                            `${series.name} R$ ${formatAmount(series.points[idx])}`,
                        )
                        .join(', ') || 'R$ 0,00'
                return (
                  <li key={slot.month}>
                    <button
                      type="button"
                      onFocus={() => setSelectedMonth(slot.month)}
                      onClick={() => setSelectedMonth(slot.month)}
                    >
                      {monthName(slot.month)}, {summary}
                    </button>
                  </li>
                )
              })}
            </ul>
          </>
        ) : (
          <p className="text-sm text-muted-foreground">
            Nenhum gasto positivo por categoria neste período.
          </p>
        )}

        {evolution.negative_total_cents < 0 && (
          <p className="text-[14px]/5 text-muted-foreground">
            Ajustes e estornos líquidos negativos (R${' '}
            {formatAmount(evolution.negative_total_cents)} no período) não entram na pilha
            positiva, mas entram no total líquido acima.
          </p>
        )}
      </div>
    </section>
  )
}

function buildSeriesSegments(
  slots: { month: string }[],
  importedIndex: Map<string, number>,
  series: CategorySeries,
  step: number,
  yOf: (cents: number) => number,
): string[] {
  const segments: string[] = []
  let current: string[] = []
  slots.forEach((slot, slotIdx) => {
    const dataIdx = importedIndex.get(slot.month)
    if (dataIdx === undefined) {
      if (current.length >= 2) segments.push(`M ${current.join(' L ')}`)
      current = []
      return
    }
    const cx = Math.round(step * slotIdx + step / 2)
    current.push(`${cx} ${yOf(series.points[dataIdx])}`)
  })
  if (current.length >= 2) segments.push(`M ${current.join(' L ')}`)
  return segments
}
