import { Link } from 'react-router'
import { PageTitle } from '@/components/PageTitle'

export function NotFoundPage() {
  return (
    <>
      <PageTitle>Página não encontrada</PageTitle>
      <p className="text-muted-foreground">
        Este endereço não existe.{' '}
        <Link
          to="/"
          className="font-semibold text-foreground underline underline-offset-4 outline-offset-4 outline-ring focus-visible:outline-2"
        >
          Ir para a Análise
        </Link>
      </p>
    </>
  )
}
