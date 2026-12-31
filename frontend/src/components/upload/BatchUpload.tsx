import { useEffect, useEffectEvent, useRef, useState, type ComponentProps } from 'react'
import { Link } from 'react-router'
import { ActionButton } from '@/components/ActionButton'
import { Notice } from '@/components/Notice'
import { PageTitle } from '@/components/PageTitle'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import {
  canImport,
  canRemove,
  importLabel,
  importQueue,
  needsVerifying,
  rowStatus,
  statementsText,
  type BatchRow,
  type RowStatus,
} from '@/lib/batch-rules'
import { formatAmount } from '@/lib/money'
import { statementPath } from '@/lib/statement-link'
import {
  monthName,
  monthOptions,
  monthTitle,
  pendingText,
  periodText,
  transactionsText,
} from '@/lib/statement-text'
import { recheckText } from '@/lib/upload-rules'
import { useBatchUpload } from '@/lib/use-batch-upload'
import { droppedFiles, useFileDrop } from '@/lib/use-file-drop'
import { cn } from '@/lib/utils'

const replaceHelpId = 'ajuda-da-substituicao'

/** Sends several statements, checked in a list and imported by one click. */
export function BatchUpload({
  files,
  takesFocus,
  onChoose,
  onCancel,
}: {
  files: File[]
  takesFocus: boolean
  /** Another selection, which takes the place of this one. */
  onChoose: (files: File[]) => void
  onCancel: () => void
}) {
  const { batch, changeMonth, setReplace, retry, remove, confirm } = useBatchUpload(files)
  const { rows, startedIds } = batch
  const [fileProblem, setFileProblem] = useState<string | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const fileButtonRef = useRef<HTMLButtonElement>(null)
  const noticeRef = useRef<HTMLDivElement>(null)

  const queue = importQueue(rows)
  const isImporting = rows.some(({ phase }) => phase === 'importing')
  const isChecking = rows.some(({ phase }) => phase === 'checking')
  const started = rows.filter(({ id }) => startedIds.includes(id))
  const done = started.filter(({ phase }) => phase === 'done')
  const hasStopped = started.length > 0 && !isImporting
  const isOver = done.length > 0 && queue.length === 0 && !isChecking && !isImporting &&
    !rows.some(needsVerifying)

  function choose(next: File[]) {
    if (!isImporting && next.length > 0) onChoose(next)
  }
  const isDragging = useFileDrop((dropped) => {
    if (isImporting) return
    const result = droppedFiles(dropped)
    if ('problem' in result) setFileProblem(result.problem)
    else choose(result.files)
  })

  const takeFocus = useEffectEvent(() => {
    if (takesFocus) fileButtonRef.current?.focus()
  })
  useEffect(() => takeFocus(), [])
  // The result takes the focus, whether everything was imported or not.
  useEffect(() => {
    if (hasStopped) noticeRef.current?.focus()
  }, [hasStopped])

  const chooseFiles = () => inputRef.current?.click()

  return (
    <div
      className={cn(
        'flex flex-col gap-7 outline-offset-4 outline-chart-1',
        isDragging && !isImporting && 'outline-2',
      )}
    >
      <div className="flex items-end justify-between gap-6">
        <div className="flex flex-col gap-2">
          <PageTitle>Enviar faturas</PageTitle>
          <p className="text-muted-foreground">
            {done.length > 0
              ? 'As faturas importadas já estão no aplicativo.'
              : 'Confira o mês de cada uma. Nada é gravado antes de você confirmar.'}
          </p>
        </div>
        <ActionButton
          ref={fileButtonRef}
          variant="link"
          isBlocked={isImporting}
          onClick={chooseFiles}
          className="-mx-1.5 h-8 px-1.5 text-chart-1"
        >
          Trocar arquivos
        </ActionButton>
      </div>

      <p role="status" className="sr-only">
        {statusText(rows, queue.length, done.length, started.length)}
      </p>
      <input
        ref={inputRef}
        type="file"
        accept=".ofx"
        multiple
        className="hidden"
        onChange={({ currentTarget }) => {
          const next = [...(currentTarget.files ?? [])]
          // Or choosing the same files again would not count as a change.
          currentTarget.value = ''
          choose(next)
        }}
      />
      {fileProblem && (
        <p role="alert" className="-mt-4 text-sm/[22px] font-medium text-destructive">
          {fileProblem}
        </p>
      )}

      {hasStopped &&
        (done.length === started.length ? (
          <Notice
            ref={noticeRef}
            tone="default"
            title={`${statementsText(done.length)} ${done.length === 1 ? 'importada' : 'importadas'}`}
          >
            {pendingText(
              done.reduce((sum, row) => sum + (row.preview?.uncategorized_count ?? 0), 0),
            )}
          </Notice>
        ) : (
          <Notice
            ref={noticeRef}
            role="alert"
            title={`A importação parou: ${done.length} de ${statementsText(started.length)} ${started.length === 1 ? 'importada' : 'importadas'}`}
          >
            Confira na lista a fatura em que ela parou. Depois, importe as que faltam.
          </Notice>
        ))}

      <table className="w-full table-fixed border-separate border-spacing-0 text-left">
        <caption className="sr-only">Faturas escolhidas</caption>
        <colgroup>
          <col />
          <col className="w-58" />
          <col className="w-28" />
          <col className="w-32" />
          <col className="w-[30%]" />
          <col className="w-24" />
        </colgroup>
        <thead>
          <tr className="h-12 text-sm text-muted-foreground *:border-b *:border-foreground *:p-0 *:font-semibold">
            <th scope="col">
              <span className="pl-4">Arquivo</span>
            </th>
            <th scope="col">Mês da fatura</th>
            <th scope="col" className="text-right">
              Lançamentos
            </th>
            <th scope="col" className="text-right">
              Total em R$
            </th>
            <th scope="col">
              <span className="pl-8">Situação</span>
            </th>
            <th scope="col">
              <span className="sr-only">Ações</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <Row
              key={row.id}
              row={row}
              status={rowStatus(row, rows)}
              isLocked={isImporting}
              onMonth={(month) => changeMonth(row.id, month)}
              onReplace={(replace) => setReplace(row.id, replace)}
              onRetry={() => {
                // The button goes away while it is checked.
                fileButtonRef.current?.focus()
                retry(row.id)
              }}
              onRemove={() => {
                if (rows.length === 1) return onCancel()
                fileButtonRef.current?.focus()
                remove(row.id)
              }}
            />
          ))}
        </tbody>
      </table>

      {rows.some((row) => offersReplacing(row, rowStatus(row, rows))) && (
        <p id={replaceHelpId} className="-mt-3 pl-4 text-sm/[22px] text-muted-foreground">
          Substituir troca a fatura inteira. Lançamentos iguais mantêm suas categorias e tags; os
          demais entram como novos.
        </p>
      )}

      <div className="flex gap-3">
        {/* A key each, so that a focused button never turns into another action. */}
        {isOver ? (
          <ActionButton key="another" onClick={chooseFiles}>
            Enviar outros arquivos
          </ActionButton>
        ) : (
          <ActionButton
            key="import"
            isBlocked={!canImport(rows)}
            onClick={() => void confirm()}
            className={cn(
              queue.some(({ replace }) => replace) && 'bg-destructive hover:bg-destructive/85',
            )}
          >
            {isImporting
              ? `Importando ${done.length + 1} de ${started.length}…`
              : importLabel(queue)}
          </ActionButton>
        )}
        {/* What was imported cannot be cancelled. */}
        {done.length === 0 && (
          <ActionButton
            variant="ghost"
            isBlocked={isImporting}
            onClick={onCancel}
            className="px-5"
          >
            Cancelar
          </ActionButton>
        )}
      </div>
    </div>
  )
}

/** Also when it disputes the month with another file, so that it can be unticked. */
function offersReplacing(row: BatchRow, { kind }: RowStatus): boolean {
  return (
    kind === 'month-imported' ||
    (kind === 'same-month' && row.preview?.situation === 'month_imported')
  )
}

function Row({
  row,
  status,
  isLocked,
  onMonth,
  onReplace,
  onRetry,
  onRemove,
}: {
  row: BatchRow
  status: RowStatus
  isLocked: boolean
  onMonth: (month: string) => void
  onReplace: (replace: boolean) => void
  onRetry: () => void
  onRemove: () => void
}) {
  const { name, preview, failure } = row
  const { kind } = status
  // A repeated file belongs to the month it was imported in, not the one asked.
  const month =
    kind === 'repeated'
      ? preview?.current_statement?.month
      : kind === 'done'
        ? preview?.month
        : (row.month ?? preview?.month)
  const isMonthFixed =
    kind === 'repeated' || kind === 'done' || kind === 'copy' || needsVerifying(row)
  return (
    <tr className="*:border-b *:p-0 *:py-3 *:align-top">
      <th scope="row" className="font-medium">
        <p className="truncate pt-1.5 pr-6 pl-4" title={name}>
          {name}
        </p>
      </th>
      <td>
        {preview && month ? (
          <div className="flex flex-col gap-1">
            {isMonthFixed ? (
              <p className="pt-1.5">{monthTitle(month)}</p>
            ) : (
              <Select value={month} onValueChange={onMonth} disabled={isLocked}>
                <SelectTrigger aria-label={`Mês da fatura de ${name}`} className="w-full">
                  <SelectValue>{monthTitle(month)}</SelectValue>
                </SelectTrigger>
                <SelectContent position="popper">
                  {monthOptions(preview.period_start, preview.period_end).map((option) => (
                    <SelectItem key={option} value={option}>
                      {monthTitle(option)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
            <p className="text-sm text-muted-foreground">
              {periodText(preview.period_start, preview.period_end)}
            </p>
          </div>
        ) : (
          <p className="pt-1.5 text-muted-foreground">—</p>
        )}
      </td>
      <td className="text-right">
        <p className="pt-1.5">{preview ? preview.transaction_count : '—'}</p>
      </td>
      <td className="text-right font-bold">
        <p className="pt-1.5">{preview ? formatAmount(preview.total_cents) : '—'}</p>
      </td>
      <td>
        <div className="flex flex-col items-start gap-1 pt-1.5 pl-8 wrap-anywhere">
          <Situation row={row} status={status} />
          {row.phase === 'ready' && row.recheck && (
            <p className="text-sm/[22px] font-medium text-destructive">
              {recheckText[row.recheck]}
            </p>
          )}
          {offersReplacing(row, status) && (
            <label className="flex items-center gap-2.5 font-semibold">
              <Checkbox
                checked={row.replace}
                disabled={isLocked}
                onCheckedChange={(checked) => onReplace(checked === true)}
                aria-describedby={replaceHelpId}
                className="bg-card"
              />
              <span>
                {'Substituir '}
                <span className="sr-only">{`a fatura de ${monthName(preview!.month)}, com o arquivo ${name}`}</span>
              </span>
            </label>
          )}
          {kind === 'failed' && failure && failure.recovery !== 'choose-file' && (
            <RowButton isBlocked={isLocked} onClick={onRetry} className="text-chart-1">
              <span>
                {failure.recovery === 'verify' ? 'Verificar ' : 'Tentar de novo '}
                <span className="sr-only">{name}</span>
              </span>
            </RowButton>
          )}
        </div>
      </td>
      <td>
        <div className="flex justify-end pt-0.5 pr-4">
          {(kind === 'done' || kind === 'repeated') && month ? (
            <Button asChild variant="link" size="sm" className="-mx-1.5 h-8 px-1.5 text-chart-1">
              <Link to={statementPath({ month })}>
                <span>
                  {'Ver fatura '}
                  <span className="sr-only">{`de ${monthName(month)}`}</span>
                </span>
              </Link>
            </Button>
          ) : (
            canRemove(row) && (
              <RowButton
                isBlocked={isLocked}
                onClick={onRemove}
                className="text-muted-foreground"
              >
                <span>
                  {'Remover '}
                  <span className="sr-only">{name}</span>
                </span>
              </RowButton>
            )
          )}
        </div>
      </td>
    </tr>
  )
}

function RowButton({ className, ...props }: ComponentProps<typeof ActionButton>) {
  return (
    <ActionButton
      variant="link"
      size="sm"
      className={cn('-mx-1.5 h-8 px-1.5', className)}
      {...props}
    />
  )
}

function Situation({ row, status }: { row: BatchRow; status: RowStatus }) {
  const { preview, failure } = row
  const current = preview?.current_statement
  switch (status.kind) {
    case 'checking':
      return <p className="text-muted-foreground">Conferindo…</p>
    case 'importing':
      return <p className="font-semibold">{row.replace ? 'Substituindo…' : 'Importando…'}</p>
    case 'done':
      return <p className="font-semibold">{row.replace ? 'Substituída' : 'Importada'}</p>
    case 'new':
      return <p>Nova</p>
    case 'repeated':
      return (
        <p className="text-muted-foreground">
          {`Já importado na fatura de ${monthName(current?.month ?? preview!.month)}`}
        </p>
      )
    case 'copy':
      return <p className="text-muted-foreground">{`Idêntico a ${status.of}`}</p>
    case 'same-month':
      return (
        <p className="font-medium text-destructive">
          Outro arquivo da lista é do mesmo mês. Troque o mês de um deles ou remova um.
        </p>
      )
    case 'month-imported':
      return (
        <p>
          {'Este mês já tem uma fatura'}
          {current &&
            `, com ${transactionsText(current.transaction_count)}, R$ ${formatAmount(current.total_cents)}`}
        </p>
      )
    case 'failed':
      return (
        failure && (
          <div>
            <p className="font-semibold text-destructive">{failure.title}</p>
            <p className="text-sm/[22px]">{failure.text}</p>
          </div>
        )
      )
  }
}

/** For screen readers. The notices announce themselves. */
function statusText(rows: BatchRow[], ready: number, done: number, started: number): string {
  if (rows.some(({ phase }) => phase === 'importing')) return `Importando ${done + 1} de ${started}…`
  if (rows.some(({ phase }) => phase === 'checking')) {
    return rows.some(({ preview }) => preview) ? 'Conferindo as faturas…' : 'Lendo as faturas…'
  }
  if (started > 0) return ''
  return `${ready} de ${statementsText(rows.length)} ${rows.length === 1 ? 'pronta' : 'prontas'} para importar.`
}
