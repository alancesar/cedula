import { cleanup, render } from '@testing-library/react'
import { afterEach, expect, test } from 'vitest'
import { InklessNote } from './Cedula'

afterEach(cleanup)

test('sem o logo, a cédula em branco continua sem tinta', () => {
  const { container } = render(<InklessNote>Nada</InklessNote>)
  const note = container.firstElementChild!

  expect(note.classList).toContain('border-dashed')
  expect(note.querySelectorAll('svg[stroke^="url("]')).toHaveLength(0)
  expect(note.querySelector('svg[viewBox="0 0 380 380"]')).not.toBeNull()
  expect(note.querySelector('img')).toBeNull()
})
