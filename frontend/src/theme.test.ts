import { expect, test } from 'vitest'
import { buttonVariants } from './components/ui/button'
import css from './index.css?raw'

const source = css.replace(/\/\*[\s\S]*?\*\//g, '')

/** The value a token ends up with, following `var()` to the theme's own rules. */
function resolve(name: string): string {
  const values = [...source.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)]
    .filter(([, declared]) => declared === name)
    .map(([, , value]) => value.trim())
  expect(values, `${name} deve ser declarado uma só vez`).toHaveLength(1)
  const reference = /^var\((--[\w-]+)\)$/.exec(values[0])
  return reference ? resolve(reference[1]) : values[0]
}

// The table in ROADMAP.md, "Tokens".
test.each([
  ['--color-background', '#F5F7F8'],
  ['--color-card', '#FFFFFF'],
  ['--color-foreground', '#1B2A4A'],
  ['--color-muted-foreground', '#54617D'],
  ['--color-border', '#D3D9E3'],
  ['--color-input', '#B4BDCF'],
  ['--color-accent', '#E8EBF5'],
  ['--color-primary', '#1B2A4A'],
  ['--color-primary-foreground', '#F5F7F8'],
  ['--color-destructive', '#A8325A'],
  ['--color-chart-1', '#4B4E9E'],
  ['--color-chart-2', '#1F6F8B'],
  ['--color-chart-3', '#A8325A'],
  ['--color-chart-4', '#2D6A4F'],
  ['--color-chart-5', '#9A6B2F'],
  ['--color-chart-6', '#1B2A4A'],
  ['--color-chart-muted', '#9AA6BF'],
  ['--color-iris-start', '#1F6F8B'],
  ['--color-iris-mid', '#4B4E9E'],
  ['--color-iris-end', '#A8325A'],
  ['--text-sm', '15px'],
  ['--text-base', '16px'],
  ['--text-2xl', '28px'],
  ['--text-4xl', '44px'],
  ['--radius-sm', '4px'],
])('%s vale %s', (name, value) => {
  expect(resolve(name).toUpperCase()).toBe(value.toUpperCase())
})

test('as fontes são as do desenho', () => {
  expect(resolve('--font-sans')).toMatch(/^"Hanken Grotesk Variable"/)
  expect(resolve('--font-display')).toMatch(/^"Bodoni Moda Variable"/)
})

test('a Bodoni Moda tem o eixo opsz, sem o qual a vírgula dos totais some', () => {
  const imports = [...source.matchAll(/@import\s+"([^"]*bodoni[^"]*)"/g)].map(([, path]) => path)

  expect(imports).toEqual(['@fontsource-variable/bodoni-moda/opsz.css'])
  expect(resolve('--font-display--font-variation-settings')).toBe('"opsz" 18')
})

test.each(['default', 'outline', 'secondary', 'ghost', 'destructive', 'link'] as const)(
  'o botão %s mostra o foco com um anel sólido',
  (variant) => {
    const rings = buttonVariants({ variant })
      .split(' ')
      .filter((name) => /^(focus-visible|aria-invalid):ring-[a-z]/.test(name))

    expect(rings).toContain('focus-visible:ring-ring')
    expect(rings.filter((name) => name.includes('/'))).toEqual([])
  },
)

test('o total gravado só fica transparente na tela e com as cores da página', () => {
  const [, utility] = source.split('@utility text-engraved')
  const [solid, engraved] = utility.split('@media screen and (forced-colors: none)')

  expect(solid).toContain('color: var(--color-foreground)')
  expect(solid).not.toMatch(/transparent|background/)
  // Room for the comma's tail and the last digit, given back by the margin.
  expect(solid).toContain('padding: 0 0.15em 0.15em 0;')
  expect(solid).toContain('margin-bottom: -0.15em;')
  expect(engraved).toContain('color: transparent')
  expect(engraved).toContain('background-clip: text')
  expect(engraved).toContain(
    'repeating-linear-gradient(var(--color-foreground) 0 3px, #8E99C2 3px 4px)',
  )
})
