import { ApiStatus } from '@/components/ApiStatus'
import { PageTitle } from '@/components/PageTitle'
import { UnderConstruction } from '@/components/UnderConstruction'

export function AnalysisPage() {
  return (
    <>
      <PageTitle>Análise</PageTitle>
      <UnderConstruction />
      <ApiStatus />
    </>
  )
}
