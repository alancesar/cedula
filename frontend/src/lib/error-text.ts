import { ApiError } from '@/lib/api'

/** `title` is for a refusal, whose own message explains it. */
export function errorText(error: Error, title: string): { title: string; text: string } {
  return error instanceof ApiError
    ? { title, text: error.message }
    : {
        title: 'Não foi possível falar com o aplicativo',
        text: 'Confira se ele está rodando e tente de novo.',
      }
}
