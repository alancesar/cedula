import type { ReactNode, Ref } from 'react'
import { cn } from '@/lib/utils'

/** A message about the statement. It can receive focus when a control goes away. */
export function Notice({
  title,
  children,
  tone = 'destructive',
  role,
  ref,
}: {
  title: string
  children: ReactNode
  tone?: 'destructive' | 'default'
  role?: 'alert'
  ref?: Ref<HTMLDivElement>
}) {
  return (
    <div
      ref={ref}
      role={role}
      tabIndex={-1}
      className={cn(
        'flex flex-col gap-1 rounded-sm border bg-card px-4.5 py-4 outline-offset-2 focus-visible:outline-2',
        tone === 'destructive' ? 'border-destructive' : 'border-foreground',
      )}
    >
      <p className={cn('font-bold', tone === 'destructive' && 'text-destructive')}>{title}</p>
      <div className="text-sm/[22px]">{children}</div>
    </div>
  )
}
