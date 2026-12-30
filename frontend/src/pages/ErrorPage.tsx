import { PageTitle } from '@/components/PageTitle'

export function ErrorPage() {
  return (
    <div role="alert" className="flex flex-col gap-6">
      <PageTitle>Algo deu errado</PageTitle>
      <p className="text-muted-foreground">
        Esta página não pôde ser mostrada. Recarregue para tentar de novo.
      </p>
    </div>
  )
}
