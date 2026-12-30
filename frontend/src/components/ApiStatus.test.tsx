import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { ApiStatus } from './ApiStatus'

const fetchMock = vi.fn<typeof fetch>()

beforeEach(() => {
  vi.stubGlobal('fetch', fetchMock)
})

afterEach(() => {
  cleanup()
  fetchMock.mockReset()
  vi.unstubAllGlobals()
})

test('mostra a resposta de /api/health', async () => {
  fetchMock.mockResolvedValue(Response.json({ status: 'ok' }))

  render(<ApiStatus />)

  expect(screen.getByText('Consultando a API…')).toBeTruthy()
  expect(await screen.findByText('Resposta da API: ok')).toBeTruthy()
  expect(fetchMock.mock.calls[0][0]).toBe('/api/health')
})

test('avisa quando a API responde com erro e permite tentar de novo', async () => {
  fetchMock.mockResolvedValueOnce(new Response(null, { status: 500 }))
  fetchMock.mockResolvedValueOnce(Response.json({ status: 'ok' }))

  render(<ApiStatus />)

  expect((await screen.findByRole('alert')).textContent).toBe(
    'Não foi possível falar com a API.',
  )

  fireEvent.click(screen.getByRole('button', { name: 'Tentar de novo' }))

  expect(await screen.findByText('Resposta da API: ok')).toBeTruthy()
  expect(screen.queryByRole('alert')).toBeNull()
})

test('avisa quando a API está fora do ar', async () => {
  fetchMock.mockRejectedValue(new TypeError('Failed to fetch'))

  render(<ApiStatus />)

  expect(await screen.findByRole('alert')).toBeTruthy()
})
