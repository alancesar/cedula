import type { ComponentProps, ReactNode } from 'react'
import { Button } from '@/components/ui/button'

/** What takes the place of a list that has nothing to show, and the way out. */
export function Message({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="flex flex-col items-start gap-5 border-t border-foreground px-4 py-10">
      <p className="font-display text-2xl font-extrabold">{title}</p>
      {children}
    </div>
  )
}

export function ClearButton({
  children = 'Limpar filtros',
  ...props
}: ComponentProps<typeof Button>) {
  return (
    <Button
      variant="outline"
      size="sm"
      data-empty-action
      className="border-foreground bg-card"
      {...props}
    >
      {children}
    </Button>
  )
}
