import { CategoryManager } from '@/components/categories/CategoryManager'
import { PageTitle } from '@/components/PageTitle'

export function CategoriesPage() {
  return (
    <CategoryManager
      heading={
        <>
          <PageTitle>Categorias</PageTitle>
          <p className="text-muted-foreground">
            Um estabelecimento já categorizado recebe a mesma categoria nas próximas faturas.
          </p>
        </>
      }
    />
  )
}
