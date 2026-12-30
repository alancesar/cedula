import { useEffect, useEffectEvent, useRef } from 'react'
import { ActionButton } from '@/components/ActionButton'
import { CategoryTable } from '@/components/categories/CategoryTable'
import { NameField } from '@/components/categories/NameField'
import { Band } from '@/components/cedula/Guilloche'
import { Notice } from '@/components/Notice'
import { PageTitle } from '@/components/PageTitle'
import { SavedMessage } from '@/components/SavedMessage'
import { Button } from '@/components/ui/button'
import { ApiError } from '@/lib/api'
import { useCategoryChanges, type FocusTarget } from '@/lib/use-category-changes'
import { useRowFocus } from '@/lib/use-row-focus'

export function CategoriesPage() {
  const changes = useCategoryChanges()
  const { summary, error, created, problems, saved, focus } = changes
  const isBusy = changes.busy !== null

  // Before useRowFocus, which only acts when the focus is still lost.
  const newNameRef = useRef<HTMLInputElement>(null)
  const moveFocus = useEffectEvent((focus: FocusTarget) => {
    const target = focus.kind === 'new-name' ? newNameRef.current : findControl(focus)
    const now = document.activeElement
    // The user may be somewhere else by now: only the row or form of the change,
    // or a place that lost its control, gives the focus up.
    if (target && (now === null || now.contains(target) || zoneOf(target)?.contains(now))) {
      target.focus()
    }
  })
  useEffect(() => {
    if (focus) moveFocus(focus)
  }, [focus])
  const { pageRef, resultRef, onFocus } = useRowFocus()

  const retry = (
    <Button
      aria-disabled={changes.isFetching}
      onClick={() => void changes.refetch()}
      className="mt-3"
    >
      Tentar de novo
    </Button>
  )

  return (
    <div ref={pageRef} onFocus={onFocus} className="flex flex-col">
      <div className="flex justify-between gap-8">
        <div className="flex flex-col gap-2">
          <PageTitle>Categorias</PageTitle>
          <p className="text-muted-foreground">
            Um estabelecimento já categorizado recebe a mesma categoria nas próximas faturas.
          </p>
        </div>
        {/* Level with the text beside it. A message below the field does not move it. */}
        <div
          role="group"
          aria-label="Nova categoria"
          data-zone
          className="mt-11 flex shrink-0 items-start gap-3"
        >
          <div className="w-70">
            <NameField
              ref={newNameRef}
              label="Nome da nova categoria"
              placeholder="Nome da nova categoria"
              value={created.text}
              error={created.error}
              isLocked={changes.busy?.kind === 'create'}
              onChange={changes.typeNewName}
              onConfirm={changes.create}
            />
          </div>
          <ActionButton
            variant="outline"
            size="default"
            isBlocked={isBusy}
            onClick={changes.create}
            className="border-foreground bg-card text-base"
          >
            Criar
          </ActionButton>
        </div>
      </div>

      <div className="overflow-hidden pt-7">
        <Band />
      </div>

      <div
        ref={resultRef}
        tabIndex={-1}
        role="group"
        aria-label="Lista de categorias"
        className="outline-none"
      >
        {summary && error && (
          <div className="pt-5">
            <Notice role="alert" title="Não foi possível atualizar">
              <p>Os dados podem estar desatualizados.</p>
              {retry}
            </Notice>
          </div>
        )}
        {problems.map((problem) => (
          <div key={problem.id} className="pt-5">
            <Notice role="alert" title={problem.title}>
              <p className="wrap-anywhere">{problem.text}</p>
              <div className="mt-3 flex gap-2.5">
                {problem.unverified && (
                  <ActionButton
                    size="default"
                    isBlocked={isBusy}
                    onClick={() => void changes.verifyAgain(problem)}
                  >
                    Verificar
                  </ActionButton>
                )}
                <Button
                  variant="outline"
                  className="border-foreground bg-card"
                  onClick={() => changes.dismiss(problem.id)}
                >
                  Fechar aviso
                </Button>
              </div>
            </Notice>
          </div>
        ))}

        {summary ? (
          <>
            {summary.month === null && (
              <p className="px-4 pt-5 text-muted-foreground">
                Nenhuma fatura importada ainda. Os lançamentos e os totais do mês aparecem depois da
                primeira.
              </p>
            )}
            <CategoryTable summary={summary} changes={changes} />
          </>
        ) : error ? (
          <div className="pt-5">
            <Notice
              role="alert"
              title={
                error instanceof ApiError
                  ? 'Não foi possível mostrar as categorias'
                  : 'Não foi possível falar com o aplicativo'
              }
            >
              <p>
                {error instanceof ApiError
                  ? error.message
                  : 'Confira se ele está rodando e tente de novo.'}
              </p>
              {retry}
            </Notice>
          </div>
        ) : (
          <p className="px-4 pt-5 text-muted-foreground">Carregando as categorias…</p>
        )}
      </div>

      <SavedMessage>{saved?.text}</SavedMessage>
    </div>
  )

  function findControl(target: Exclude<FocusTarget, { kind: 'new-name' }>): HTMLElement | null {
    const name = target.kind === 'row' ? target.name : changes.open?.category.name
    if (name === undefined) return null
    // The first one is the field, when the row is being renamed.
    return (
      resultRef.current?.querySelector<HTMLElement>(
        `tr[data-ref="${CSS.escape(name)}"] [data-control]`,
      ) ?? null
    )
  }
}

const zoneOf = (element: Element) => element.closest('tr, [data-zone]')
