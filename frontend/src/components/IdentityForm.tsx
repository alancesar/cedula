import { useId, useRef, useState, type ReactNode, type Ref } from 'react'
import { ActionButton } from '@/components/ActionButton'
import { Input } from '@/components/ui/input'
import { ApiError } from '@/lib/api'
import { errorText } from '@/lib/error-text'
import { useSaveSession, type Session } from '@/lib/session-api'

/** Who uses the app without a login. Both answers are optional. */
export function IdentityForm({
  session,
  submitLabel,
  onSaved,
  children,
}: {
  /** What the fields start with. Later readings do not replace what is being typed. */
  session: Session
  submitLabel: string
  onSaved: () => void
  /** Beside the button. */
  children?: ReactNode
}) {
  const [name, setName] = useState(session.name ?? '')
  const [username, setUsername] = useState(session.username ?? '')
  const nameRef = useRef<HTMLInputElement>(null)
  const usernameRef = useRef<HTMLInputElement>(null)
  const { mutate, isPending, error, reset } = useSaveSession()
  const code = error instanceof ApiError ? error.code : null
  const nameError = code === 'invalid_name' ? error!.message : null
  const usernameError = code === 'invalid_username' ? error!.message : null
  const failure =
    error && !nameError && !usernameError && errorText(error, 'Não foi possível salvar')

  function save() {
    if (isPending) return
    mutate(
      { name, username },
      {
        onSuccess: onSaved,
        onError: (cause) => {
          if (!(cause instanceof ApiError)) return
          if (cause.code === 'invalid_name') nameRef.current?.focus()
          if (cause.code === 'invalid_username') usernameRef.current?.focus()
        },
      },
    )
  }

  return (
    <form
      className="flex w-full flex-col gap-6"
      onSubmit={(event) => {
        event.preventDefault()
        save()
      }}
    >
      <div className="flex flex-wrap gap-x-6 gap-y-5">
        <Field
          ref={nameRef}
          label="Nome"
          hint="Aparece no alto da página."
          value={name}
          error={nameError}
          isLocked={isPending}
          onChange={(value) => {
            setName(value)
            reset()
          }}
        />
        <Field
          ref={usernameRef}
          label="Usuário do Pocket ID"
          hint="Se um dia você ligar o login, é assim que a Cédula reconhece que estes dados são seus."
          value={username}
          error={usernameError}
          isLocked={isPending}
          onChange={(value) => {
            setUsername(value)
            reset()
          }}
        />
      </div>
      {failure && (
        <p role="alert" className="text-sm/[22px] font-medium text-destructive">
          {`${failure.title}. ${failure.text}`}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
        <ActionButton isBlocked={isPending} onClick={save}>
          {isPending ? 'Salvando…' : submitLabel}
        </ActionButton>
        {children}
      </div>
    </form>
  )
}

function Field({
  ref,
  label,
  hint,
  value,
  error,
  isLocked,
  onChange,
}: {
  ref: Ref<HTMLInputElement>
  label: string
  hint: string
  value: string
  error: string | null
  isLocked: boolean
  onChange: (value: string) => void
}) {
  const id = useId()
  return (
    <div className="flex min-w-60 flex-1 flex-col gap-1.5">
      <label htmlFor={id} className="font-semibold">
        {label} <span className="font-normal text-muted-foreground">(opcional)</span>
      </label>
      <Input
        ref={ref}
        id={id}
        aria-invalid={error !== null || undefined}
        aria-describedby={`${id}-ajuda`}
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
        value={value}
        readOnly={isLocked}
        onChange={(event) => onChange(event.target.value)}
        className="h-10 bg-card px-3.5 text-base md:text-base"
      />
      <p id={`${id}-ajuda`} aria-live="polite" className="text-sm/5 text-muted-foreground">
        {error ? <span className="font-medium text-destructive">{error}</span> : hint}
      </p>
    </div>
  )
}
