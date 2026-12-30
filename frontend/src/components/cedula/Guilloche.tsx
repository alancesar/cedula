import { useId, useInsertionEffect } from 'react'
import { backgroundPath, bandPath, rosettePath } from '@/lib/guilloche'
import { cn } from '@/lib/utils'

const drawings = {
  rosette: { path: rosettePath, width: 380, height: 380, strokeWidth: 0.7, diagonal: true },
  band: { path: bandPath, width: 1312, height: 22, strokeWidth: 0.7, diagonal: false },
  background: { path: backgroundPath, width: 1312, height: 396, strokeWidth: 0.8, diagonal: false },
}

type DrawingName = keyof typeof drawings

type DrawingProps = {
  /** Gray, for a note with nothing printed on it. */
  inkless?: boolean
  className?: string
}

/** Drawn in Paper; not a token because only an inkless drawing uses it. */
const inklessColor = '#AEB8CB'

const sharedId = (name: DrawingName) => `cedula-${name}`

/**
 * Puts the path in the document once, for every note to point at: the three
 * together are about 480 KB of text.
 */
function sharePath(name: DrawingName) {
  if (document.getElementById(sharedId(name))) return
  const namespace = 'http://www.w3.org/2000/svg'
  const svg = document.createElementNS(namespace, 'svg')
  svg.setAttribute('aria-hidden', 'true')
  svg.setAttribute('focusable', 'false')
  svg.style.display = 'none'
  const path = document.createElementNS(namespace, 'path')
  path.id = sharedId(name)
  path.setAttribute('d', drawings[name].path())
  svg.append(path)
  document.body.append(svg)
}

function Drawing({ name, inkless = false, className }: DrawingProps & { name: DrawingName }) {
  const gradientId = useId()
  const { width, height, strokeWidth, diagonal } = drawings[name]
  useInsertionEffect(() => sharePath(name), [name])

  return (
    <svg
      aria-hidden="true"
      focusable="false"
      viewBox={`0 0 ${width} ${height}`}
      fill="none"
      stroke={inkless ? inklessColor : `url(#${gradientId})`}
      strokeWidth={strokeWidth}
      className={cn('pointer-events-none max-w-none', className)}
    >
      {!inkless && (
        <linearGradient
          id={gradientId}
          gradientUnits="userSpaceOnUse"
          x1="0"
          y1="0"
          x2={width}
          y2={diagonal ? height : 0}
        >
          <stop offset="0" stopColor="var(--color-iris-start)" />
          <stop offset="0.52" stopColor="var(--color-iris-mid)" />
          <stop offset="1" stopColor="var(--color-iris-end)" />
        </linearGradient>
      )}
      <use href={`#${sharedId(name)}`} />
    </svg>
  )
}

export function Rosette({ className, ...props }: DrawingProps) {
  return <Drawing name="rosette" className={cn('size-95', className)} {...props} />
}

export function Band({ className, ...props }: DrawingProps) {
  return <Drawing name="band" className={cn('h-5.5 w-328', className)} {...props} />
}

export function Background({ inkless = false, className }: DrawingProps) {
  return (
    <Drawing
      name="background"
      inkless={inkless}
      className={cn('h-99 w-328', inkless ? 'opacity-35' : 'opacity-20', className)}
    />
  )
}
