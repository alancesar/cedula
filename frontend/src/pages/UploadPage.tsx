import { useEffect, useEffectEvent, useRef, useState, type ReactNode } from 'react'
import { Link, useLocation } from 'react-router'
import { InklessPreviewNote } from '@/components/cedula/Cedula'
import { PageTitle } from '@/components/PageTitle'
import { Button } from '@/components/ui/button'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import { ActionButton } from '@/components/ActionButton'
import { Notice } from '@/components/Notice'
import { StatementNote } from '@/components/upload/StatementNote'
import { peekFile, releaseFile } from '@/lib/file-handover'
import { formatAmount } from '@/lib/money'
import { statementPath } from '@/lib/statement-link'
import {
  dayText,
  monthName,
  monthOptions,
  monthTitle,
  transactionsText,
} from '@/lib/statement-text'
import type { StatementPreview } from '@/lib/statements-api'
import { useFileDrop } from '@/lib/use-file-drop'
import { useStatementUpload, type Recheck, type Upload } from '@/lib/use-statement-upload'
import { cn } from '@/lib/utils'

const recheckText: Record<Recheck, string> = {
  changed: 'A situação mudou desde a prévia. Confira de novo.',
  'not-imported': 'A fatura ainda não foi importada. Confira e tente de novo.',
}

export function UploadPage() {
  const { upload, fileProblem, selectFile, dropFiles, changeMonth, retry, confirm, cancel } =
    useStatementUpload()
  const isDragging = useFileDrop(dropFiles)
  const inputRef = useRef<HTMLInputElement>(null)
  const fileButtonRef = useRef<HTMLButtonElement>(null)
  const noticeRef = useRef<HTMLDivElement>(null)
  const lastFocused = useRef<Element>(null)

  // The file given to Análise. It is only previewed, like one chosen here. This
  // state survives StrictMode mounting twice; the file's place in memory does not.
  const { state } = useLocation()
  const [handedFile] = useState(() => peekFile(state))
  const openHandedFile = useEffectEvent(() => {
    releaseFile()
    if (handedFile) void selectFile(handedFile)
  })
  useEffect(() => openHandedFile(), [])

  const { phase } = upload
  const preview = phase === 'empty' ? null : upload.preview
  const failure = 'failure' in upload ? upload.failure : null
  const isImporting = phase === 'importing'
  const isBusy = isImporting || phase === 'checking'
  const isRepeated = phase === 'ready' && preview?.situation === 'repeated_file'
  // A repeated file may be stored in another month than the one asked about.
  const storedMonth = (isRepeated && preview?.current_statement?.month) || preview?.month
  const month = 'month' in upload ? (upload.month ?? preview?.month) : undefined

  // The result takes the focus. Otherwise it only moves when its control is gone.
  useEffect(() => {
    if (phase === 'done') {
      noticeRef.current?.focus()
    } else if (
      lastFocused.current?.isConnected === false &&
      document.activeElement === document.body
    ) {
      const target = noticeRef.current ?? fileButtonRef.current
      target?.focus()
    }
  }, [phase, upload])

  const chooseFile = () => inputRef.current?.click()

  return (
    <div
      className="flex flex-wrap justify-between gap-x-12 gap-y-10"
      onFocus={(event) => {
        // The select's menu is a child in React only, and gives the focus back.
        if (event.currentTarget.contains(event.target)) lastFocused.current = event.target
      }}
    >
      <div className="flex w-106 max-w-full flex-col gap-7">
        <div className="flex flex-col gap-2">
          <PageTitle>Enviar fatura</PageTitle>
          <p className="text-muted-foreground">{subtitle(upload)}</p>
        </div>

        <p role="status" className="sr-only">
          {statusText(upload)}
        </p>
        <input
          ref={inputRef}
          type="file"
          accept=".ofx"
          className="hidden"
          onChange={({ currentTarget }) => {
            const file = currentTarget.files?.[0]
            // Or choosing the same file again would not count as a change.
            currentTarget.value = ''
            if (file) void selectFile(file)
          }}
        />

        {phase !== 'done' && (
          <div role="group" aria-labelledby="rotulo-do-arquivo" className="flex flex-col gap-2">
            <p id="rotulo-do-arquivo" className="text-sm font-semibold">
              Arquivo
            </p>
            <div className="flex h-12 items-center justify-between gap-4 rounded-sm border border-input bg-card px-3.5">
              {phase === 'empty' ? (
                <p className="text-muted-foreground">Nenhum arquivo escolhido</p>
              ) : (
                <p className="truncate font-medium" title={upload.selection.name}>
                  {upload.selection.name}
                </p>
              )}
              <ActionButton
                ref={fileButtonRef}
                variant="link"
                isBlocked={isImporting}
                onClick={chooseFile}
                className="-mx-1.5 h-6 px-1.5 text-chart-1"
              >
                {phase === 'empty' ? (
                  'Escolher arquivo'
                ) : (
                  <span>
                    Trocar<span className="sr-only"> arquivo</span>
                  </span>
                )}
              </ActionButton>
            </div>
          </div>
        )}
        {fileProblem && (
          <p role="alert" className="-mt-5 text-sm/[22px] font-medium text-destructive">
            {fileProblem}
          </p>
        )}

        {phase !== 'empty' && phase !== 'done' && preview && month && !isRepeated && (
          <div className="flex flex-col gap-2">
            <label htmlFor="mes-da-fatura" className="text-sm font-semibold">
              Mês da fatura
            </label>
            <Select value={month} onValueChange={changeMonth} disabled={isImporting}>
              <SelectTrigger
                id="mes-da-fatura"
                aria-describedby="ajuda-do-mes"
                className="w-full"
              >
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
            <div id="ajuda-do-mes">
              {phase === 'ready' && preview.situation === 'month_imported' ? (
                <Notice
                  ref={noticeRef}
                  role="alert"
                  title={`${monthTitle(preview.month)} já tem uma fatura`}
                >
                  {upload.recheck && <p>{recheckText[upload.recheck]}</p>}
                  <p>
                    Substituir troca a fatura inteira. Lançamentos iguais mantêm suas categorias e
                    tags; os demais entram como novos.
                  </p>
                </Notice>
              ) : (
                <p className="text-sm/[22px] text-muted-foreground">
                  {phase === 'checking' ? 'Conferindo o mês…' : monthHint(preview, month)}
                </p>
              )}
            </div>
          </div>
        )}

        {phase === 'ready' && preview?.situation === 'new' && upload.recheck && (
          <Notice ref={noticeRef} role="alert" tone="default" title="Confira de novo">
            {recheckText[upload.recheck]}
          </Notice>
        )}
        {isRepeated && (
          <Notice ref={noticeRef} role="alert" title="Este arquivo já foi importado">
            Ele é idêntico ao da fatura de{' '}
            {monthName(preview.current_statement?.month ?? preview.month)}.
          </Notice>
        )}
        {phase === 'failed' && failure && (
          <Notice ref={noticeRef} role="alert" title={failure.title}>
            {failure.text}
          </Notice>
        )}
        {phase === 'done' && (
          <Notice
            ref={noticeRef}
            tone="default"
            title={`Fatura de ${monthName(upload.preview.month)} ${upload.replaced ? 'substituída' : 'importada'}`}
          >
            {pendingText(upload.preview.uncategorized_count)}
          </Notice>
        )}

        {phase !== 'empty' && (
          <div className="flex gap-3">
            {/* A key each, so that a focused button never turns into another action. */}
            {phase === 'done' ? (
              <ActionButton key="another" onClick={chooseFile}>
                Enviar outro arquivo
              </ActionButton>
            ) : isRepeated || failure?.recovery === 'choose-file' ? (
              <ActionButton key="choose" isBlocked={isBusy} onClick={chooseFile}>
                Escolher outro arquivo
              </ActionButton>
            ) : failure ? (
              <ActionButton key="retry" isBlocked={isBusy} onClick={retry}>
                {failure.recovery === 'verify' ? 'Verificar' : 'Tentar de novo'}
              </ActionButton>
            ) : preview?.situation === 'month_imported' ? (
              <ActionButton
                key="replace"
                isBlocked={isBusy}
                onClick={() => void confirm()}
                className="bg-destructive hover:bg-destructive/85"
              >
                {isImporting ? 'Substituindo…' : 'Substituir fatura'}
              </ActionButton>
            ) : (
              <ActionButton key="import" isBlocked={isBusy} onClick={() => void confirm()}>
                {isImporting ? 'Importando…' : 'Importar fatura'}
              </ActionButton>
            )}
            {phase === 'done' || isRepeated ? (
              <Button asChild variant="ghost" size="lg" className="px-5">
                <Link to={statementPath({ month: storedMonth })}>Ver fatura</Link>
              </Button>
            ) : (
              <ActionButton
                variant="ghost"
                isBlocked={isImporting}
                onClick={cancel}
                className="px-5"
              >
                Cancelar
              </ActionButton>
            )}
          </div>
        )}
      </div>

      <div
        className={cn(
          'max-w-200 min-w-125 flex-1 outline-offset-4 outline-chart-1',
          isDragging && !isImporting && 'outline-2',
        )}
      >
        {/* After a failed change of month, the old note would be the wrong one. */}
        {preview && (phase !== 'failed' || preview.month === month) ? (
          <div className={cn(phase === 'checking' && 'opacity-50')}>
            <StatementNote preview={preview} isDone={phase === 'done'} />
          </div>
        ) : (
          <InklessPreviewNote>
            {phase === 'checking' ? (
              <NoteText title="Lendo a fatura…" />
            ) : (
              <NoteText title={isDragging ? 'Solte para conferir' : 'Solte o arquivo aqui'}>
                Nada é gravado antes de você confirmar.
              </NoteText>
            )}
          </InklessPreviewNote>
        )}
      </div>
    </div>
  )
}

function NoteText({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <>
      <p className="font-display text-2xl font-extrabold">{title}</p>
      {children && <p className="text-muted-foreground">{children}</p>}
    </>
  )
}

function subtitle(upload: Upload): string {
  if (upload.phase === 'empty' || (upload.phase === 'failed' && !upload.preview)) {
    return 'Escolha a fatura fechada do Nubank, em OFX.'
  }
  if (upload.phase === 'done') return 'A fatura já está no aplicativo.'
  if (upload.phase === 'ready' && upload.preview?.situation === 'repeated_file') {
    return 'Nada foi alterado.'
  }
  return 'Confira o mês antes de importar.'
}

function monthHint(preview: StatementPreview, month: string): string {
  const end = dayText(preview.period_end)
  return month === preview.suggested_month
    ? `Sugerido pelo fim do período, em ${end}.`
    : `O fim do período, em ${end}, sugere ${monthName(preview.suggested_month)}.`
}

function pendingText(uncategorizedCount: number): string {
  if (uncategorizedCount === 0) return 'Nenhum lançamento ficou sem categoria.'
  return uncategorizedCount === 1
    ? '1 lançamento está sem categoria.'
    : `${uncategorizedCount} lançamentos estão sem categoria.`
}

/** For screen readers. The notices announce themselves. */
function statusText(upload: Upload): string {
  if (upload.phase === 'checking') return upload.preview ? 'Conferindo o mês…' : 'Lendo a fatura…'
  if (upload.phase === 'importing') return 'Importando…'
  if (upload.phase !== 'ready' || upload.preview?.situation !== 'new') return ''
  const { month, transaction_count: count, total_cents: total } = upload.preview
  return `Prévia pronta: ${monthName(month)}, ${transactionsText(count)}, R$ ${formatAmount(total)}.`
}
