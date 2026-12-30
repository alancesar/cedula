import { expect, test } from 'vitest'
import { backgroundPath, bandPath, rosettePath } from './guilloche'

async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('')
}

// Hashes of the `d` attributes exported from Paper, which every note there shares.
test.each([
  {
    name: 'roseta',
    path: rosettePath,
    curves: 26,
    points: 23400,
    hash: '4dcccc44ddc576615f48105a73caaa3189b68e67e16c5b4cb7a64a5a7f65df45',
  },
  {
    name: 'faixa',
    path: bandPath,
    curves: 8,
    points: 5256,
    hash: '1dbbedd09803525e1a3d2dd8a107b0ba89d9d08a0b37509e174cae3d242f939d',
  },
  {
    name: 'fundo',
    path: backgroundPath,
    curves: 64,
    points: 14016,
    hash: 'a9c4f54a3e0e7652e12af42df9c36dd1e5232cfae79810e7177037dc753e4cdd',
  },
])('$name: a fórmula gera o mesmo traçado do Paper', async ({ path, curves, points, hash }) => {
  const d = path()

  expect(d.split('M')).toHaveLength(curves + 1)
  expect(d.match(/[ML]/g)).toHaveLength(points)
  expect(await sha256(d)).toBe(hash)
})

test('cada traçado é calculado uma só vez', () => {
  expect(rosettePath()).toBe(rosettePath())
})
