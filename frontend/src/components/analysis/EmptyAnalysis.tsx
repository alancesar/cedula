import { useRef, useState } from 'react'
import { useNavigate } from 'react-router'
import { InklessNote } from '@/components/cedula/Cedula'
import { Button } from '@/components/ui/button'
import { handOver } from '@/lib/file-handover'
import { singleFile, useFileDrop } from '@/lib/use-file-drop'
import { cn } from '@/lib/utils'

/**
 * Before the first statement. The file goes on to Upload, which previews it: nothing
 * is imported from here.
 */
export function EmptyAnalysis({ title }: { title: string }) {
  const navigate = useNavigate()
  const inputRef = useRef<HTMLInputElement>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const open = (file: File) => void navigate('/enviar-fatura', { state: handOver(file) })
  const isDragging = useFileDrop((files) => {
    const dropped = singleFile(files)
    if (dropped === null) return
    if ('problem' in dropped) setProblem(dropped.problem)
    else open(dropped.file)
  })

  return (
    <div className={cn('outline-offset-4 outline-chart-1', isDragging && 'outline-2')}>
      <InklessNote>
        <p className="font-display text-[72px]/[76px] font-extrabold tracking-[-0.025em]">
          {title}
        </p>
        <p className="text-[18px]/7">
          Envie a fatura fechada do cartão para ver para onde foi o dinheiro.
        </p>
        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 pt-3">
          <input
            ref={inputRef}
            type="file"
            accept=".ofx"
            className="hidden"
            onChange={({ currentTarget }) => {
              const file = currentTarget.files?.[0]
              if (file) open(file)
            }}
          />
          <Button size="lg" onClick={() => inputRef.current?.click()}>
            Escolher arquivo OFX
          </Button>
          <p className="text-muted-foreground">ou solte o arquivo aqui</p>
        </div>
        {problem && (
          <p role="alert" className="text-sm/[22px] font-medium text-destructive">
            {problem}
          </p>
        )}
      </InklessNote>
    </div>
  )
}
