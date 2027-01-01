import { useEffect, useRef, type ReactNode, type Ref } from 'react'
import { useQuery } from '@tanstack/react-query'
import { Navigate, useNavigate, useSearchParams } from 'react-router'
import { ActionButton } from '@/components/ActionButton'
import { CategoryManager } from '@/components/categories/CategoryManager'
import { InklessNote } from '@/components/cedula/Cedula'
import { FirstStatement } from '@/components/FirstStatement'
import { IdentityForm } from '@/components/IdentityForm'
import { PageTitle } from '@/components/PageTitle'
import { SessionState } from '@/components/SessionState'
import { errorText } from '@/lib/error-text'
import { sessionQuery, useSaveSession } from '@/lib/session-api'
import { cn } from '@/lib/utils'

/** In the address, as `passo`, so that Back and reloading work. */
const steps = ['identificacao', 'categorias', 'fatura'] as const
type Step = (typeof steps)[number]

/** For who has not used the app yet. Each step stores its own answers. */
export function WelcomePage() {
  const query = useQuery(sessionQuery)
  const skip = useSaveSession()
  const { reset: forgetFailure } = skip
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const step = steps.find((each) => each === params.get('passo')) ?? steps[0]
  const position = steps.indexOf(step)

  // The button just used went away with its step.
  const headingRef = useRef<HTMLHeadingElement>(null)
  const focusedStep = useRef<Step>(step)
  useEffect(() => {
    if (focusedStep.current === step) return
    focusedStep.current = step
    headingRef.current?.focus()
    forgetFailure()
  }, [step, forgetFailure])

  // Also right after skipping: the page does not come back.
  if (query.data?.is_onboarded) return <Navigate to="/" replace />

  const goTo = (next: Step) => void navigate(`/boas-vindas?passo=${next}`)
  const failure = skip.error && errorText(skip.error, 'Não foi possível pular')
  const secondary = (label: string, onClick: () => void) => (
    <ActionButton
      variant="outline"
      isBlocked={skip.isPending}
      onClick={onClick}
      className="border-foreground bg-card"
    >
      {label}
    </ActionButton>
  )
  const skipButton = secondary(step === 'fatura' ? 'Enviar depois' : 'Pular boas-vindas', () =>
    skip.mutate({ is_onboarded: true }),
  )

  return (
    <div className="flex flex-col gap-7">
      <div className="flex flex-col gap-2">
        <PageTitle>Boas-vindas</PageTitle>
        <p className="text-muted-foreground">
          A Cédula mostra para onde foi o dinheiro do cartão. Tudo fica guardado onde ela roda.
        </p>
        {query.data && (
          <p className="pt-2 text-sm font-semibold text-muted-foreground">
            {`Passo ${position + 1} de ${steps.length}`}
          </p>
        )}
      </div>
      {failure && (
        <p role="alert" className="text-sm/[22px] font-medium text-destructive">
          {`${failure.title}. ${failure.text}`}
        </p>
      )}

      {!query.data ? (
        <SessionState query={query} />
      ) : step === 'identificacao' ? (
        <InklessNote>
          <StepTitle ref={headingRef}>Como podemos chamar você?</StepTitle>
          <IdentityForm
            session={query.data}
            submitLabel="Continuar"
            onSaved={() => goTo('categorias')}
          >
            {skipButton}
          </IdentityForm>
        </InklessNote>
      ) : step === 'categorias' ? (
        <>
          <CategoryManager
            heading={
              <>
                <StepTitle ref={headingRef} className="text-2xl">
                  Suas categorias
                </StepTitle>
                <p className="text-muted-foreground">
                  Comece com estas ou deixe do seu jeito. Dá para mudar depois, em Categorias.
                </p>
              </>
            }
          />
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
            <ActionButton onClick={() => goTo('fatura')}>Continuar</ActionButton>
            {secondary('Voltar', () => goTo('identificacao'))}
            {skipButton}
          </div>
        </>
      ) : (
        <FirstStatement
          heading={
            <>
              <StepTitle ref={headingRef}>Sua primeira fatura</StepTitle>
              <p className="text-[18px]/7">
                Exporte do Nubank a fatura já fechada, em OFX, e salve o arquivo neste computador.
                Você confere tudo antes de importar.
              </p>
            </>
          }
          // Upload goes on without the answer: at worst, the welcome shows again.
          onChosen={() => skip.mutate({ is_onboarded: true })}
        >
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
            {secondary('Voltar', () => goTo('categorias'))}
            {skipButton}
          </div>
        </FirstStatement>
      )}
    </div>
  )
}

function StepTitle({
  ref,
  className = 'text-4xl tracking-[-0.02em]',
  children,
}: {
  ref: Ref<HTMLHeadingElement>
  /** The size. Smaller where the page's title is right above. */
  className?: string
  children: ReactNode
}) {
  return (
    <h2
      ref={ref}
      tabIndex={-1}
      className={cn('font-display font-extrabold outline-none', className)}
    >
      {children}
    </h2>
  )
}
