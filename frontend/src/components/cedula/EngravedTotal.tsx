import type { CSSProperties } from 'react'
import { engravedWidth } from '@/lib/engraved-width'
import { formatAmount } from '@/lib/money'
import { cn } from '@/lib/utils'

const uses = {
  full: {
    size: 132,
    letterSpacing: -0.035,
    row: 'gap-3.5',
    currency: 'text-[36px]/[56px]',
    amount: 'leading-[132px]',
  },
  preview: {
    size: 84,
    letterSpacing: -0.035,
    row: 'gap-2.5',
    currency: 'text-[24px]/[40px]',
    amount: 'leading-[96px]',
  },
  strip: {
    size: 56,
    letterSpacing: -0.03,
    row: '',
    currency: null,
    // At this size the hairlines need the smaller optical size to show.
    amount: "leading-[56px] [font-variation-settings:'opsz'_11]",
  },
}

/**
 * The month's total. It has its design size while it fits the width its parent
 * leaves, and shrinks when it does not: an amount is never cut or rounded. The
 * notes keep that width large enough for the total to stay readable.
 *
 * Screen readers get "R$ 12.345,67" from a hidden copy, because they would read
 * the two styled parts as separate texts.
 */
export function EngravedTotal({ cents, use }: { cents: number; use: keyof typeof uses }) {
  const { size, letterSpacing, row, currency, amount } = uses[use]
  const text = formatAmount(cents)
  const width = engravedWidth(text, letterSpacing)
  // A container ignores its content's size, so without this the box is 0 wide.
  const box: CSSProperties = { width: `${Math.ceil(width * size)}px` }
  const type: CSSProperties = {
    fontSize: `min(${size}px, ${100 / width}cqw)`,
    letterSpacing: `${letterSpacing}em`,
  }

  return (
    <p className={cn('relative flex min-w-0 font-display whitespace-nowrap', row)}>
      <span className="sr-only select-none">{`R$ ${text}`}</span>
      {currency && (
        <span aria-hidden="true" className={cn('shrink-0 font-bold', currency)}>
          R$
        </span>
      )}
      <span aria-hidden="true" className="@container min-w-0" style={box}>
        <span className={cn('block w-max font-black text-engraved', amount)} style={type}>
          {text}
        </span>
      </span>
    </p>
  )
}
