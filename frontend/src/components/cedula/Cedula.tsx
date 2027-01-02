import type { ReactNode } from 'react'
import logo from '@/assets/logo.svg'
import { cn } from '@/lib/utils'
import { EngravedTotal } from './EngravedTotal'
import { Background, Band, Rosette } from './Guilloche'

const months = [
  'JAN', 'FEV', 'MAR', 'ABR', 'MAI', 'JUN',
  'JUL', 'AGO', 'SET', 'OUT', 'NOV', 'DEZ',
]

type NoteProps = {
  /** 1 to 12. */
  month: number
  totalCents: number
}

const paper = '@container/note relative w-full shrink-0 overflow-clip border border-foreground bg-card'

// The drawings are anchored to the right edge and the content ends 16 px before
// the rosette's ink. The total is information and the rosette is not: in a note
// too narrow for both, the rosette and the face value go, and the content takes
// their place. Each limit keeps totals up to −999.999,99 readable: at least
// 64 px in the full note, 36 px in the preview and 32 px in the strip.

/** The whole note, in Análise. */
export function FullNote({
  month,
  totalCents,
  top,
  bottom,
}: NoteProps & {
  /** The statement's select and its period. */
  top: ReactNode
  /** The comparison and the serial number. */
  bottom: ReactNode
}) {
  return (
    <div className={cn(paper, 'h-99')}>
      <Background className="absolute top-0 left-0" />
      <Band className="absolute top-2 left-0" />
      <Band className="absolute bottom-2 left-0" />
      <Rosette className="absolute top-2 right-11 @max-[1024px]/note:hidden" />
      <FaceValue
        month={month}
        className="top-34.5 right-43.5 size-30 @max-[1024px]/note:hidden"
        numberClassName="text-[64px]/[60px]"
      />
      <div className="absolute top-13.5 right-109 left-12 flex h-72 max-w-200 flex-col justify-between @max-[1024px]/note:right-12">
        <div className="flex flex-wrap items-center gap-x-5 gap-y-1">{top}</div>
        <EngravedTotal cents={totalCents} use="full" />
        <div className="flex flex-wrap items-center gap-x-7 gap-y-1">{bottom}</div>
      </div>
    </div>
  )
}

/** The note about to be imported, in Upload. */
export function PreviewNote({
  month,
  totalCents,
  top,
  bottom,
  stamp,
}: NoteProps & {
  /** The period. */
  top: ReactNode
  /** What was read from the file. */
  bottom: ReactNode
  /** Drawn over the note; it sets its own position. */
  stamp?: ReactNode
}) {
  return (
    <div className={cn(paper, 'h-110 max-w-200')}>
      <Background className="absolute top-0 left-0 h-110 w-[1458px]" />
      <Band className="absolute top-2 -left-64" />
      <Band className="absolute bottom-2 -left-64" />
      <Rosette className="absolute top-11 right-6.5 size-66 @max-[624px]/note:hidden" />
      <FaceValue
        month={month}
        className="top-33 right-28.5 size-22 @max-[624px]/note:hidden"
        numberClassName="text-[46px]/[44px]"
      />
      <div className="absolute top-14 right-9.5 left-10 flex h-82 flex-col justify-between">
        <div>{top}</div>
        <div className="pr-66.5 @max-[624px]/note:pr-0">
          <EngravedTotal cents={totalCents} use="preview" />
        </div>
        <div className="flex flex-wrap gap-x-12 gap-y-2">{bottom}</div>
      </div>
      {stamp}
    </div>
  )
}

/** A strip of the note, in Extrato. */
export function StripNote({
  month,
  totalCents,
  before,
  after,
}: NoteProps & {
  /** The statement's select. */
  before: ReactNode
  /** The count of transactions. */
  after: ReactNode
}) {
  return (
    <div className={cn(paper, 'min-h-34')}>
      <Background className="absolute -top-30 left-0" />
      <Rosette className="absolute -top-30.5 right-11 @max-[1120px]/note:hidden" />
      <FaceValue
        month={month}
        className="top-5 right-46.5 size-24 @max-[1120px]/note:hidden"
        numberClassName="text-[48px]/[46px]"
      />
      <div className="relative mr-109 ml-10 flex min-h-33.5 items-center gap-x-9 gap-y-3 @max-[1120px]/note:mr-10 @max-[760px]/note:flex-wrap @max-[760px]/note:content-center @max-[760px]/note:py-3">
        <div className="shrink-0 whitespace-nowrap">{before}</div>
        <EngravedTotal cents={totalCents} use="strip" />
        <div className="shrink-0 whitespace-nowrap">{after}</div>
      </div>
    </div>
  )
}

/**
 * The note before a month is printed on it. Gray and dashed, except with the logo,
 * which comes in color like the note of a month.
 */
export function InklessNote({
  children,
  isBranded = false,
}: {
  children: ReactNode
  /** The app's logo where the rosette is: at the entrance and on the empty home page. */
  isBranded?: boolean
}) {
  return (
    <div
      className={cn(
        '@container/note relative h-130 w-full shrink-0 overflow-clip bg-card',
        isBranded ? 'border border-foreground' : 'border-[1.5px] border-dashed border-chart-muted',
      )}
    >
      <Background inkless={!isBranded} className="absolute top-0 left-0 h-130 w-[1722px]" />
      <Band inkless={!isBranded} className="absolute top-2 left-0" />
      <Band inkless={!isBranded} className="absolute bottom-2 left-0" />
      {isBranded ? (
        <img
          src={logo}
          alt=""
          className="absolute top-17 right-11 size-95 @max-[1024px]/note:hidden"
        />
      ) : (
        <>
          <Rosette inkless className="absolute top-17 right-11 @max-[1024px]/note:hidden" />
          <div
            aria-hidden="true"
            className="absolute top-49.5 right-43.5 size-30 rounded-full border border-chart-muted bg-card @max-[1024px]/note:hidden"
          />
        </>
      )}
      <div className="absolute inset-y-0 right-109 left-16 flex max-w-160 flex-col items-start justify-center gap-5 @max-[1024px]/note:right-16">
        {children}
      </div>
    </div>
  )
}

/** The preview's size, before any file is read. */
export function InklessPreviewNote({ children }: { children: ReactNode }) {
  return (
    <div className="@container/note relative h-110 w-full max-w-200 shrink-0 overflow-clip border-[1.5px] border-dashed border-chart-muted bg-card">
      <Background inkless className="absolute top-0 left-0 h-110 w-[1458px]" />
      <Band inkless className="absolute top-2 -left-64" />
      <Band inkless className="absolute bottom-2 -left-64" />
      <Rosette
        inkless
        className="absolute top-11 right-6.5 size-66 @max-[624px]/note:hidden"
      />
      <div
        aria-hidden="true"
        className="absolute top-33 right-28.5 size-22 rounded-full border border-chart-muted bg-card @max-[624px]/note:hidden"
      />
      <div className="absolute inset-y-0 right-76.5 left-10 flex flex-col items-start justify-center gap-3 @max-[624px]/note:right-10">
        {children}
      </div>
    </div>
  )
}

/** The month in the middle of the rosette. The screens also write it in full. */
function FaceValue({
  month,
  className,
  numberClassName,
}: {
  month: number
  className: string
  numberClassName: string
}) {
  const name = months[month - 1]
  if (name === undefined) throw new RangeError(`Mês inválido: ${month}`)

  return (
    <div
      aria-hidden="true"
      className={cn(
        'absolute flex flex-col items-center justify-center rounded-full border border-chart-1 bg-card text-chart-1',
        className,
      )}
    >
      <span className={cn('font-display font-black', numberClassName)}>{month}</span>
      <span className="text-[13px]/4 font-bold tracking-[0.12em]">{name}</span>
    </div>
  )
}
