import { useState } from 'react'
import { EngravedBar } from '@/components/cedula/EngravedBar'
import { Button } from '@/components/ui/button'
import { percentText } from '@/lib/analysis-text'
import type { PeriodMerchantTotal } from '@/lib/analytics-api'
import {
  concentrationText,
  purchasesCountText,
  recurrenceText,
} from '@/lib/analytics-text'
import { formatAmount } from '@/lib/money'
import { cn } from '@/lib/utils'

type SortMode = 'total' | 'purchases' | 'recurrence'

const initialLimit = 10

export function PeriodMerchants({
  merchants,
  top10Percent,
  importedMonthsCount,
  selectedMerchants,
  onToggleMerchant,
}: {
  merchants: PeriodMerchantTotal[]
  top10Percent: number | null
  importedMonthsCount: number
  selectedMerchants: string[]
  onToggleMerchant: (name: string) => void
}) {
  const [sort, setSort] = useState<SortMode>('total')
  const [showAll, setShowAll] = useState(false)

  if (merchants.length === 0) return null

  const sorted = [...merchants].sort((a, b) => {
    if (sort === 'purchases') {
      return b.purchase_count - a.purchase_count || b.total_cents - a.total_cents
    }
    if (sort === 'recurrence') {
      return b.month_count - a.month_count || b.total_cents - a.total_cents
    }
    return b.total_cents - a.total_cents
  })

  const visible = showAll ? sorted : sorted.slice(0, initialLimit)
  const maxCents = Math.max(1, ...merchants.map((each) => each.total_cents))

  return (
    <section className="flex flex-col gap-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
          <div className="flex items-baseline gap-2">
            <h2 id="estabelecimentos-periodo" className="font-display text-2xl font-extrabold">
              Estabelecimentos no período
            </h2>
            <span className="text-sm text-muted-foreground">em R$</span>
          </div>
          <p className="text-sm font-medium text-muted-foreground">
            {concentrationText(top10Percent, merchants.length)}
          </p>
        </div>

        <div
          role="group"
          aria-label="Ordenação de estabelecimentos"
          className="flex h-9 items-center rounded-sm border border-input bg-card p-0.75"
        >
          {(
            [
              ['total', 'Maior total'],
              ['purchases', 'Mais compras'],
              ['recurrence', 'Mais recorrente'],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              aria-pressed={sort === id}
              onClick={() => setSort(id)}
              className={cn(
                'flex h-7 cursor-pointer items-center rounded-[3px] px-3 text-[14px]/4.5 outline-offset-2 outline-ring focus-visible:outline-2',
                sort === id
                  ? 'bg-primary font-semibold text-primary-foreground'
                  : 'font-medium text-muted-foreground hover:text-foreground',
              )}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="overflow-x-auto rounded-sm border border-border bg-card px-6">
        <table
          aria-labelledby="estabelecimentos-periodo"
          className="w-full min-w-180 border-collapse text-left"
        >
          <thead>
            <tr className="border-b border-border text-[14px]/4.5 font-semibold text-muted-foreground">
              <th scope="col" className="py-3 pr-4">
                Estabelecimento
              </th>
              <th scope="col" className="w-80 py-3 pr-4">
                Participação
              </th>
              <th scope="col" className="py-3 pr-4 text-right whitespace-nowrap">
                Meses
              </th>
              <th scope="col" className="py-3 pr-4 text-right whitespace-nowrap">
                Compras
              </th>
              <th scope="col" className="py-3 pr-4 text-right whitespace-nowrap">
                Ticket médio
              </th>
              <th scope="col" className="py-3 text-right whitespace-nowrap">
                Total
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {visible.map((merchant) => {
              const share = percentText(merchant.percent, merchant.total_cents)
              const isSelected = selectedMerchants.includes(merchant.name)
              return (
                <tr key={merchant.name} className={cn(isSelected && 'bg-accent/60')}>
                  <td className="py-3 pr-4 font-medium">
                    <button
                      type="button"
                      onClick={() => onToggleMerchant(merchant.name)}
                      className="cursor-pointer text-left outline-offset-2 outline-ring hover:underline focus-visible:outline-2"
                    >
                      {merchant.name}
                    </button>
                  </td>
                  <td className="py-3 pr-4">
                    <div className="flex items-center gap-3">
                      <div className="flex max-w-65 flex-1">
                        <EngravedBar
                          cents={merchant.total_cents}
                          maxCents={maxCents}
                          length="fluid"
                          thickness={14}
                          direction="row"
                        />
                      </div>
                      <span className="w-10 text-right text-[14px]/4.5 text-muted-foreground">
                        {share.shown}
                      </span>
                    </div>
                  </td>
                  <td className="py-3 pr-4 text-right text-sm whitespace-nowrap text-muted-foreground">
                    {recurrenceText(merchant.month_count, importedMonthsCount)}
                  </td>
                  <td className="py-3 pr-4 text-right text-sm whitespace-nowrap text-muted-foreground">
                    {purchasesCountText(merchant.purchase_count)}
                  </td>
                  <td className="py-3 pr-4 text-right text-sm whitespace-nowrap text-muted-foreground">
                    {merchant.average_ticket_cents === null
                      ? '—'
                      : formatAmount(merchant.average_ticket_cents)}
                  </td>
                  <td className="py-3 text-right font-bold whitespace-nowrap">
                    {formatAmount(merchant.total_cents)}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      {merchants.length > initialLimit && (
        <div className="flex justify-center">
          <Button variant="outline" onClick={() => setShowAll((current) => !current)}>
            {showAll
              ? `Mostrar apenas os ${initialLimit} maiores`
              : `Mostrar todos os ${merchants.length} estabelecimentos`}
          </Button>
        </div>
      )}
    </section>
  )
}
