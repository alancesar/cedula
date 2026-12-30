import { Link, useMatch } from 'react-router'
import { Button } from '@/components/ui/button'
import { cn } from '@/lib/utils'

const links = [
  { to: '/', label: 'Análise' },
  { to: '/extrato', label: 'Extrato' },
  { to: '/categorias', label: 'Categorias' },
]

export function AppHeader({ showUploadLink }: { showUploadLink: boolean }) {
  return (
    <header className="flex h-22 shrink-0 items-center justify-between">
      <div className="flex items-center gap-12">
        <p className="font-display text-[26px]/8 font-extrabold tracking-[-0.01em]">
          Finance
        </p>
        <nav aria-label="Principal" className="flex gap-7">
          {links.map(({ to, label }) => (
            <PageLink key={to} to={to}>
              {label}
            </PageLink>
          ))}
        </nav>
      </div>
      {showUploadLink && (
        <Button asChild>
          <Link to="/enviar-fatura">
            <UploadIcon />
            Enviar fatura
          </Link>
        </Button>
      )}
    </header>
  )
}

// Not NavLink: with `end` it ignores /extrato/, which does open Extrato, and
// without it an unknown address under /extrato would count as Extrato.
function PageLink({ to, children }: { to: string; children: string }) {
  const isCurrent = useMatch(to) !== null

  return (
    <Link
      to={to}
      aria-current={isCurrent ? 'page' : undefined}
      className={cn(
        'flex h-9 items-center border-b-2 text-sm outline-offset-4 outline-ring focus-visible:outline-2',
        isCurrent
          ? 'border-destructive font-semibold text-foreground'
          : 'border-transparent font-medium text-muted-foreground hover:text-foreground',
      )}
    >
      {children}
    </Link>
  )
}

// Drawn in Paper; lucide's upload icon has another shape.
function UploadIcon() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
    >
      <path d="M8 10.5V2.5M4.8 5.5 8 2.3l3.2 3.2M2.5 10.5v3h11v-3" />
    </svg>
  )
}
