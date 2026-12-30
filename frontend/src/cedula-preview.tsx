// Shows the Cédula components with invented data at /cedula.html, only under
// `make dev`: the build starts from index.html and never reaches this file.
// Delete both when the screens use every component (item 14 in ROADMAP.md).
import { StrictMode, useState, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { FullNote, InklessNote, PreviewNote, StripNote } from '@/components/cedula/Cedula'
import { EngravedBar } from '@/components/cedula/EngravedBar'
import { Button } from '@/components/ui/button'
import './index.css'

const totals = [1234567, 0, 1, -8610, 8888888, 99999999, -99999999]

const rows = [
  { name: 'Mercado', cents: 231462, amount: '2.314,62' },
  { name: 'Sem categoria', cents: 8210, amount: '82,10', tone: 'destructive' },
  { name: 'Um centavo', cents: 1, amount: '0,01' },
  { name: 'Zero', cents: 0, amount: '0,00' },
  { name: 'Ajustes a crédito', cents: -8610, amount: '−86,10', tone: 'muted' },
] as const

const columns = [894200, 961500, 1087400, 831800, 1023700, 1158400]

function Preview() {
  const [totalCents, setTotalCents] = useState(totals[0])

  return (
    <main className="mx-auto flex max-w-360 flex-col gap-10 px-16 py-10">
      <div className="flex flex-col gap-4">
        <h1 className="font-display text-4xl font-extrabold">Componentes da Cédula</h1>
        <p role="note" className="border-2 border-destructive p-4 font-bold text-destructive">
          Dados inventados: esta página só existe no desenvolvimento e não mostra as suas faturas.
        </p>
        <label className="flex items-center gap-3">
          Total em centavos
          <select
            className="h-10 border border-input bg-card px-3"
            value={totalCents}
            onChange={(event) => setTotalCents(Number(event.target.value))}
          >
            {totals.map((cents) => (
              <option key={cents}>{cents}</option>
            ))}
          </select>
        </label>
      </div>

      <Example id="completa" title="Completa">
        <FullNote
          month={12}
          totalCents={totalCents}
          top={
            <>
              <SelectSample />
              <p className="text-sm font-medium text-muted-foreground">
                64 lançamentos, de 18/11 a 18/12
              </p>
            </>
          }
          bottom={
            <>
              <p className="text-[17px]/6 font-medium">
                <strong className="font-bold">R$ 1.346,87 a mais</strong> que em novembro (+13%)
              </p>
              <p className="font-display text-[18px]/6 font-bold tracking-[0.08em] text-destructive">
                Nº 2026 12 064
              </p>
            </>
          }
        />
      </Example>

      <Example id="previa" title="Prévia">
        <PreviewNote
          month={12}
          totalCents={totalCents}
          top={<p className="text-base/[22px] font-semibold">Período de 18/11 a 18/12 de 2026</p>}
          bottom={
            <>
              <Count value={64} label="lançamentos" />
              <Count value={61} label="já categorizados" />
              <Count value={3} label="sem categoria" className="text-destructive" />
            </>
          }
        />
      </Example>

      <Example id="tira" title="Tira">
        <StripNote
          month={12}
          totalCents={totalCents}
          before={<SelectSample />}
          after={<p className="font-medium">64 lançamentos</p>}
        />
      </Example>

      <Example id="sem-tinta" title="Sem tinta">
        <InklessNote>
          <p className="font-display text-[72px]/[76px] font-extrabold tracking-[-0.025em]">
            Nenhuma fatura por aqui
          </p>
          <p className="text-[18px]/7">
            Envie a fatura fechada do cartão para ver para onde foi o dinheiro.
          </p>
          <div className="flex items-center gap-5 pt-3">
            <Button size="lg">Escolher arquivo OFX</Button>
            <p className="text-muted-foreground">ou solte o arquivo aqui</p>
          </div>
        </InklessNote>
      </Example>

      <Example id="barras" title="Barras gravadas">
        <div className="flex flex-wrap items-end gap-x-16 gap-y-6">
          <div className="w-190 max-w-full">
            {rows.map(({ name, cents, amount, ...row }) => (
              <div key={name} className="flex h-9.5 items-center">
                <p className="w-47 font-medium">{name}</p>
                <div className="w-97.5">
                  <EngravedBar
                    cents={cents}
                    maxCents={231462}
                    length={380}
                    thickness={20}
                    direction="row"
                    {...row}
                  />
                </div>
                <p className="flex-1 text-right font-bold">{amount}</p>
              </div>
            ))}
          </div>
          <div className="flex items-end gap-3.5">
            {columns.map((cents, index) => (
              <EngravedBar
                key={cents}
                cents={cents}
                maxCents={1158400}
                length={200}
                thickness={64}
                direction="column"
                tone={index === columns.length - 1 ? 'default' : 'muted'}
              />
            ))}
          </div>
        </div>
      </Example>
    </main>
  )
}

function Example({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section id={id} className="flex flex-col gap-3">
      <h2 className="font-display text-2xl font-extrabold">{title}</h2>
      {children}
    </section>
  )
}

function SelectSample() {
  return (
    <button
      type="button"
      className="flex h-10 items-center gap-2.5 rounded-sm border border-foreground bg-card px-3.5 text-base/5 font-semibold"
    >
      Fatura de dezembro de 2026
      <svg
        aria-hidden="true"
        viewBox="0 0 12 12"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        className="size-3"
      >
        <path d="M2.5 4.5 6 8l3.5-3.5" />
      </svg>
    </button>
  )
}

function Count({
  value,
  label,
  className,
}: {
  value: number
  label: string
  className?: string
}) {
  return (
    <div className="flex flex-col gap-0.5">
      <p className={`font-display text-[30px]/9 font-extrabold ${className ?? ''}`}>{value}</p>
      <p className="text-base/[22px] font-medium">{label}</p>
    </div>
  )
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Preview />
  </StrictMode>,
)
