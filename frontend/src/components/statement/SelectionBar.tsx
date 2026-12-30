import type { KeyboardEvent, Ref } from 'react'
import { CategoryPicker } from '@/components/statement/CategoryPicker'
import { PickerTrigger } from '@/components/statement/Picker'
import { TagPicker } from '@/components/statement/TagPicker'
import { Button } from '@/components/ui/button'
import { formatAmount } from '@/lib/money'
import { sameTag } from '@/lib/tag-name'
import type { Group } from '@/lib/transactions-api'
import type { TransactionEdits } from '@/lib/use-transaction-edits'

const outlined =
  'border-[#8E99C2] bg-transparent text-primary-foreground hover:bg-primary-foreground/15 hover:text-primary-foreground aria-expanded:bg-primary-foreground/15 aria-expanded:text-primary-foreground focus-visible:border-primary-foreground focus-visible:ring-primary-foreground'

/** What to do with the rows that are ticked and on screen, and only with those. */
export function SelectionBar({
  ref,
  groups,
  edits,
  isBlocked,
  onMenuOpenChange,
  onClear,
  onLeave,
}: {
  ref: Ref<HTMLDivElement>
  groups: Group[]
  edits: TransactionEdits
  isBlocked: boolean
  onMenuOpenChange: (isOpen: boolean) => void
  onClear: () => void
  /** Esc: back to the checkbox. */
  onLeave: () => void
}) {
  const isSaving = groups.some((group) => edits.saving.has(group.ref))
  const isLocked = isBlocked || isSaving
  const [first] = groups
  const isSame = groups.every(({ category }) => category === first.category)
  const common = first.tags.filter((name) =>
    groups.every(({ tags }) => tags.some((tag) => sameTag(tag, name))),
  )

  function leave(event: KeyboardEvent<HTMLDivElement>) {
    // The menus are children only in React, and use Esc for themselves.
    const isInside = event.currentTarget.contains(event.target as Node)
    if (event.key === 'Escape' && isInside && !event.defaultPrevented) onLeave()
  }

  return (
    <div
      ref={ref}
      role="group"
      aria-label="Ações para os selecionados"
      // Where the focus goes if the bar goes away with it.
      data-ref={first.ref}
      data-control="select"
      onKeyDown={leave}
      className="sticky top-0 z-10 flex h-14 items-center justify-between rounded-sm bg-primary px-4 text-primary-foreground"
    >
      <p aria-live="polite" className="text-base/5 font-semibold">
        {selectionText(groups)}
      </p>
      <div className="flex gap-2.5">
        <CategoryPicker
          current={isSame ? first.category : null}
          canRemove={groups.some(({ category }) => category !== null)}
          isLocked={isLocked}
          isSaving={isSaving}
          onMenuOpenChange={onMenuOpenChange}
          onChoose={(category) => edits.submit({ kind: 'category', groups, category })}
        >
          <PickerTrigger>
            <Button variant="outline" size="sm" aria-disabled={isLocked} className={outlined}>
              {isSaving ? 'Salvando…' : 'Definir categoria'}
            </Button>
          </PickerTrigger>
        </CategoryPicker>
        <TagPicker
          current={common}
          canRemove={false}
          isLocked={isLocked}
          isSaving={isSaving}
          onMenuOpenChange={onMenuOpenChange}
          onChange={(change, onRefusal) => edits.submit({ kind: 'tags', groups, ...change }, onRefusal)}
        >
          <PickerTrigger>
            <Button variant="outline" size="sm" aria-disabled={isLocked} className={outlined}>
              Adicionar tag
            </Button>
          </PickerTrigger>
        </TagPicker>
        <Button
          variant="outline"
          size="sm"
          onClick={onClear}
          className={`${outlined} border-transparent`}
        >
          Limpar seleção
        </Button>
      </div>
    </div>
  )
}

/** The IOF apart: it follows the category, but not the tags. */
function selectionText(groups: Group[]): string {
  const sum = (lines: { amount_cents: number }[]) =>
    lines.reduce((total, { amount_cents }) => total + amount_cents, 0)
  const iofs = groups.flatMap((group) => group.iofs)
  const chosen = `${groups.length} ${groups.length === 1 ? 'selecionado' : 'selecionados'}`
  const iof = iofs.length > 0 ? ` e R$ ${formatAmount(sum(iofs))} de IOF` : ''
  return `${chosen}, R$ ${formatAmount(sum(groups))}${iof}`
}
