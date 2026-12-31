import { cleanup, render, screen } from '@testing-library/react'
import type { ReactElement } from 'react'
import { afterEach, describe, expect, test } from 'vitest'
import { FullNote, InklessNote, InklessPreviewNote, PreviewNote, StripNote } from './Cedula'
import { EngravedBar } from './EngravedBar'

afterEach(cleanup)

const uses: [string, (cents: number, month?: number) => ReactElement][] = [
  [
    'completa',
    (cents, month = 12) => (
      <FullNote month={month} totalCents={cents} top={<b>topo</b>} bottom={<b>base</b>} />
    ),
  ],
  [
    'prévia',
    (cents, month = 12) => (
      <PreviewNote month={month} totalCents={cents} top={<b>topo</b>} bottom={<b>base</b>} />
    ),
  ],
  [
    'tira',
    (cents, month = 12) => (
      <StripNote month={month} totalCents={cents} before={<b>topo</b>} after={<b>base</b>} />
    ),
  ],
]

/** The text left after dropping everything hidden from assistive technology. */
function spokenText(container: Element): string {
  const copy = container.cloneNode(true) as Element
  for (const hidden of copy.querySelectorAll('[aria-hidden="true"]')) hidden.remove()
  return copy.textContent
}

describe.each(uses)('nota %s', (name, note) => {
  test.each([
    [1234567, 'R$ 12.345,67'],
    [-8610, 'R$ −86,10'],
    [0, 'R$ 0,00'],
  ])('%d centavos são lidos como %s, em um só texto', (cents, text) => {
    const { container } = render(note(cents))

    expect(screen.getByText(text).closest('[aria-hidden="true"]')).toBeNull()
    expect(spokenText(container)).toBe(`topo${text}base`)
  })

  test('mostra o mês no valor de face', () => {
    const { container, rerender } = render(note(0, 2))
    expect(container.textContent).toContain('2FEV')

    rerender(note(0, 12))
    expect(container.textContent).toContain('12DEZ')
  })

  test('mostra o valor inteiro, com R$ só onde o desenho tem', () => {
    const { container } = render(note(-99999999))
    const visible = [...container.querySelectorAll('p > [aria-hidden="true"]')]
      .map((part) => part.textContent)
      .join(' ')

    expect(visible).toBe(name === 'tira' ? '−999.999,99' : 'R$ −999.999,99')
  })
})

// jsdom has no layout: whether it really fits is checked in a browser. The font
// size must be 100 / (width in em), against the box that is the container.
test.each([
  [0, 132, 616, 21.4592],
  [1, 84, 392, 21.4592],
  [2, 56, 264, 21.254],
])('o total da nota %d tem a largura do desenho e encolhe com ela', (use, size, width, share) => {
  const { container } = render(uses[use][1](1234567))
  const amount = container.querySelector<HTMLElement>('.text-engraved')!
  const box = amount.parentElement!
  const [, limit, shrunk] = /^min\((\d+)px, ([\d.]+)cqw\)$/.exec(amount.style.fontSize)!

  expect(box.classList).toContain('@container')
  expect(box.style.width).toBe(`${width}px`)
  // As wide as its text, so that the engraving paints every digit in any font.
  expect(amount.classList).toContain('w-max')
  expect(Number(limit)).toBe(size)
  expect(Number(shrunk)).toBeCloseTo(share, 3)
})

test.each([
  ['completa', uses[0][1], 1024],
  ['prévia', uses[1][1], 624],
  ['tira', uses[2][1], 1120],
  ['sem tinta', () => <InklessNote>vazia</InklessNote>, 1024],
  ['prévia sem tinta', () => <InklessPreviewNote>vazia</InklessPreviewNote>, 624],
])('na nota %s estreita, a roseta e o valor de face saem', (_name, note, limit) => {
  const { container } = render(note(100))
  const centerpieces = [...container.querySelectorAll('svg[viewBox="0 0 380 380"], .rounded-full')]

  expect(container.firstElementChild!.classList).toContain('@container/note')
  expect(centerpieces).toHaveLength(2)
  for (const piece of centerpieces) {
    expect(piece.classList).toContain(`@max-[${limit}px]/note:hidden`)
  }
})

test('a prévia aceita um carimbo', () => {
  render(
    <PreviewNote month={12} totalCents={0} top="" bottom="" stamp={<p>Já importada</p>} />,
  )
  expect(screen.getByText('Já importada')).toBeTruthy()
})

test.each([0, 13, 1.5])('recusa o mês %d', (month) => {
  expect(() => render(<StripNote month={month} totalCents={0} before="" after="" />)).toThrow(
    RangeError,
  )
})

describe('desenhos', () => {
  test('ficam fora da leitura e do foco', () => {
    const { container } = render(
      <>
        {uses.map(([name, note]) => (
          <div key={name}>{note(100)}</div>
        ))}
        <InklessNote>vazia</InklessNote>
      </>,
    )
    const drawings = [...container.querySelectorAll('svg')]

    // Full, preview and inkless have four each; the strip has no bands.
    expect(drawings).toHaveLength(14)
    for (const drawing of drawings) {
      expect(drawing.getAttribute('aria-hidden')).toBe('true')
      expect(drawing.getAttribute('focusable')).toBe('false')
      expect(drawing.hasAttribute('tabindex')).toBe(false)
    }
  })

  test('várias notas na página têm ids únicos, e toda referência existe', () => {
    render(
      <>
        {uses.map(([name, note]) => (
          <div key={name}>{note(100)}</div>
        ))}
        <InklessNote>vazia</InklessNote>
      </>,
    )
    const ids = [...document.querySelectorAll('[id]')].map((element) => element.id)
    expect(new Set(ids).size).toBe(ids.length)

    const strokes = [...document.querySelectorAll('[stroke^="url("]')].map((element) =>
      element.getAttribute('stroke')!.slice(5, -1),
    )
    expect(strokes).toHaveLength(10)
    expect(new Set(strokes).size).toBe(10)
    const paths = [...document.querySelectorAll('use')].map((element) =>
      element.getAttribute('href')!.slice(1),
    )
    expect(paths).toHaveLength(14)
    for (const id of [...strokes, ...paths]) expect(ids).toContain(id)
  })

  test('cada curva aparece uma só vez no documento', () => {
    render(
      <>
        {uses[0][1](100)}
        {uses[1][1](200)}
      </>,
    )
    const long = [...document.querySelectorAll('path')].filter(
      (path) => path.getAttribute('d')!.length > 10_000,
    )
    expect(long).toHaveLength(3)
  })
})

test('as constantes dos desenhos são as do Paper', () => {
  const { container } = render(
    <>
      {uses[0][1](100)}
      <InklessNote>vazia</InklessNote>
    </>,
  )
  const drawings = [...container.querySelectorAll('svg')]
  const backgrounds = container.querySelectorAll('svg[viewBox="0 0 1312 396"]')

  expect(drawings.map((svg) => svg.getAttribute('stroke-width'))).toEqual([
    '0.8', '0.7', '0.7', '0.7', '0.8', '0.7', '0.7', '0.7',
  ])
  expect(backgrounds[0].classList).toContain('opacity-20')
  expect(backgrounds[1].classList).toContain('opacity-35')
  const gradients = [...container.querySelectorAll('linearGradient')]
  expect(gradients).toHaveLength(4)
  for (const gradient of gradients) {
    expect(
      [...gradient.children].map((stop) => [
        stop.getAttribute('offset'),
        stop.getAttribute('stop-color'),
      ]),
    ).toEqual([
      ['0', 'var(--color-iris-start)'],
      ['0.52', 'var(--color-iris-mid)'],
      ['1', 'var(--color-iris-end)'],
    ])
  }
})

test('a nota sem tinta não tem degradê, total nem mês', () => {
  const { container } = render(<InklessNote>Nenhuma fatura por aqui</InklessNote>)

  expect(container.querySelector('linearGradient')).toBeNull()
  const strokes = [...container.querySelectorAll('svg')].map((svg) => svg.getAttribute('stroke'))
  expect(strokes).toEqual(['#AEB8CB', '#AEB8CB', '#AEB8CB', '#AEB8CB'])
  expect(container.textContent).toBe('Nenhuma fatura por aqui')
})

describe('barra gravada', () => {
  function size(cents: number, maxCents: number, direction: 'row' | 'column' = 'row') {
    const { container } = render(
      <EngravedBar
        cents={cents}
        maxCents={maxCents}
        length={direction === 'row' ? 380 : 200}
        thickness={direction === 'row' ? 20 : 64}
        direction={direction}
      />,
    )
    const svg = container.querySelector('svg')
    const found = svg && [Number(svg.getAttribute('width')), Number(svg.getAttribute('height'))]
    if (svg) expect(svg.outerHTML).not.toMatch(/NaN|Infinity/)
    cleanup()
    return found
  }

  test.each([
    [231462, 380],
    [198740, 326],
    [174215, 286],
    [148690, 244],
    [102337, 168],
    [87960, 144],
    [61248, 101],
    [53871, 88],
    [42000, 69],
    [31825, 52],
    [26430, 43],
    [8210, 13],
    [-8610, 14],
  ])('%d centavos têm %d px, como no Paper', (cents, width) => {
    expect(size(cents, 231462)).toEqual([width, 20])
  })

  test('a coluna cresce para cima a partir do zero', () => {
    expect(size(894200, 1158400, 'column')).toEqual([64, 154])
    const { container } = render(
      <EngravedBar cents={1} maxCents={1} length={200} thickness={64} direction="column" />,
    )
    const line = container.querySelector('line')!
    expect([line.getAttribute('y1'), line.getAttribute('y2')]).toEqual(['200', '0'])
    expect(line.getAttribute('stroke-dasharray')).toBe('2.5 1.5')
    expect(line.getAttribute('stroke-width')).toBe('64')
  })

  test('zero não desenha nada, e um centavo desenha um traço', () => {
    expect(size(0, 231462)).toBeNull()
    expect(size(0, 0)).toBeNull()
    expect(size(1, 231462)).toEqual([2.5, 20])
    expect(size(-1, 231462)).toEqual([2.5, 20])
  })

  test('nunca passa do comprimento, mesmo com um máximo errado', () => {
    expect(size(500, 100)).toEqual([380, 20])
    expect(size(-500, 100)).toEqual([380, 20])
    expect(size(500, 0)).toEqual([380, 20])
    expect(size(500, -100)).toEqual([380, 20])
  })

  test('fluida, tem a proporção do espaço e as mesmas listras', () => {
    const fluid = (cents: number) => {
      const { container } = render(
        <EngravedBar cents={cents} maxCents={400} length="fluid" thickness={20} direction="row" />,
      )
      return container.querySelector('svg')
    }
    expect(fluid(100)!.getAttribute('width')).toBe('25%')
    // Without a viewBox, nothing stretches the stripes.
    expect(fluid(100)!.hasAttribute('viewBox')).toBe(false)
    expect(fluid(100)!.querySelector('line')!.getAttribute('stroke-dasharray')).toBe('2.5 1.5')
    expect(fluid(-900)!.getAttribute('width')).toBe('100%')
    expect(fluid(1)!.style.minWidth).toBe('2.5px')
    expect(fluid(0)).toBeNull()
  })

  test('é decorativa: o valor fica no texto ao lado', () => {
    const { container } = render(
      <EngravedBar cents={1} maxCents={1} length={380} thickness={20} direction="row" />,
    )
    expect(container.querySelector('svg')!.getAttribute('aria-hidden')).toBe('true')
  })
})
