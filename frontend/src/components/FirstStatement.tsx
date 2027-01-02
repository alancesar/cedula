import { useRef, useState, type ReactNode } from 'react'
import { useNavigate } from 'react-router'
import { InklessNote } from '@/components/cedula/Cedula'
import { Button } from '@/components/ui/button'
import { handOver } from '@/lib/file-handover'
import { droppedFiles, useFileDrop } from '@/lib/use-file-drop'
import { cn } from '@/lib/utils'

/**
 * Before the first statement. The files go on to Upload, which previews them: nothing
 * is imported from here.
 */
export function FirstStatement({
  heading,
  onChosen,
  isBranded,
  children,
}: {
  heading: ReactNode
  /** Before the page changes to Upload. */
  onChosen?: () => void
  /** The app's logo on the note, as at the entrance. */
  isBranded?: boolean
  /** Below the button. */
  children?: ReactNode
}) {
  const navigate = useNavigate()
  const inputRef = useRef<HTMLInputElement>(null)
  const [problem, setProblem] = useState<string | null>(null)
  function open(files: File[]) {
    if (files.length === 0) return
    onChosen?.()
    void navigate('/enviar-fatura', { state: handOver(files) })
  }
  const isDragging = useFileDrop((dropped) => {
    const result = droppedFiles(dropped)
    if ('problem' in result) setProblem(result.problem)
    else open(result.files)
  })

  return (
    <div className={cn('outline-offset-4 outline-chart-1', isDragging && 'outline-2')}>
      <InklessNote isBranded={isBranded}>
        {heading}
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 pt-3">
          <input
            ref={inputRef}
            type="file"
            accept=".ofx"
            multiple
            className="hidden"
            onChange={({ currentTarget }) => open([...(currentTarget.files ?? [])])}
          />
          <Button size="lg" onClick={() => inputRef.current?.click()}>
            Escolher arquivo OFX
          </Button>
          <p className="text-muted-foreground">ou solte um ou mais arquivos aqui</p>
        </div>
        {problem && (
          <p role="alert" className="text-sm/[22px] font-medium text-destructive">
            {problem}
          </p>
        )}
        {children}
      </InklessNote>
    </div>
  )
}
