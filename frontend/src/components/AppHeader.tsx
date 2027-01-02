import { useQuery } from '@tanstack/react-query'
import { Link, useMatch } from 'react-router'
import { ActionButton } from '@/components/ActionButton'
import { Button } from '@/components/ui/button'
import { sessionQuery, useSignOut } from '@/lib/session-api'
import { cn } from '@/lib/utils'

const links = [
  { to: '/', label: 'Resumo' },
  { to: '/analise', label: 'Análise' },
  { to: '/extrato', label: 'Extrato' },
  { to: '/categorias', label: 'Categorias' },
]

export function AppHeader({ showUploadLink }: { showUploadLink: boolean }) {
  // If it cannot be read, only this link is missing.
  const { data: session } = useQuery(sessionQuery)
  return (
    <header className={bar}>
      <div className="flex items-center gap-12">
        <Brand />
        <nav aria-label="Principal" className="flex gap-7">
          {links.map(({ to, label }) => (
            <PageLink key={to} to={to}>
              {label}
            </PageLink>
          ))}
        </nav>
      </div>
      <div className="flex min-w-0 items-center gap-7 pl-7">
        {session?.mode === 'local' && (
          <PageLink to="/identificacao">{session.name ?? 'Identificação'}</PageLink>
        )}
        {session?.mode === 'oidc' && <Account name={session.name ?? session.username} />}
        {showUploadLink && (
          <Button asChild>
            <Link to="/enviar-fatura">
              <UploadIcon />
              Enviar fatura
            </Link>
          </Button>
        )}
      </div>
    </header>
  )
}

/** Before the login, every other address would only ask for it again. */
export function LoginHeader() {
  return (
    <header className={bar}>
      <Brand />
    </header>
  )
}

const bar = 'flex h-22 shrink-0 items-center justify-between'

const Brand = () => (
  <p className="font-display text-[26px]/8 font-extrabold tracking-[-0.01em]">Cédula</p>
)

function Account({ name }: { name: string | null }) {
  const signOut = useSignOut()
  return (
    <>
      {signOut.isError && (
        <p role="alert" className="text-sm font-medium text-destructive">
          Não foi possível sair. Tente de novo.
        </p>
      )}
      {name !== null && (
        <p className="truncate text-sm font-medium text-muted-foreground">{name}</p>
      )}
      <ActionButton
        variant="outline"
        size="default"
        isBlocked={signOut.isPending}
        onClick={signOut.mutate}
        className="border-foreground bg-card"
      >
        Sair
      </ActionButton>
    </>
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
        'flex h-9 min-w-0 items-center border-b-2 text-sm outline-offset-4 outline-ring focus-visible:outline-2',
        isCurrent
          ? 'border-destructive font-semibold text-foreground'
          : 'border-transparent font-medium text-muted-foreground hover:text-foreground',
      )}
    >
      <span className="truncate">{children}</span>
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
