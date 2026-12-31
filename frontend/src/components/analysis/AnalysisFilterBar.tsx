import type { ReactNode, Ref } from 'react'
import { useQuery } from '@tanstack/react-query'
import { MerchantPicker } from '@/components/analysis/MerchantPicker'
import { NameSelect } from '@/components/NameSelect'
import type { AnalysisFilters } from '@/lib/analysis-link'
import { sameTag } from '@/lib/tag-name'
import { categoriesQuery, tagsQuery } from '@/lib/transactions-api'

export type AnalysisFilterRefs = {
  merchant: Ref<HTMLButtonElement>
  category: Ref<HTMLButtonElement>
  tag: Ref<HTMLButtonElement>
}

export function AnalysisFilterBar({
  filters: { merchant, category, tag },
  onChange,
  refs,
  children,
}: {
  filters: AnalysisFilters
  onChange: (changes: Partial<AnalysisFilters>) => void
  refs: AnalysisFilterRefs
  /** On the right: what is left to categorize. */
  children: ReactNode
}) {
  const categories = useQuery(categoriesQuery)
  const tags = useQuery(tagsQuery)

  return (
    <div role="search" className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 pt-6">
      <div className="flex flex-wrap gap-3">
        <MerchantPicker
          ref={refs.merchant}
          value={merchant}
          onChange={(name) => onChange({ merchant: name })}
        />
        <NameSelect
          ref={refs.category}
          label="Categoria"
          all="Todas as categorias"
          value={category}
          options={categories}
          onChange={(name) => onChange({ category: name })}
        />
        <NameSelect
          ref={refs.tag}
          label="Tag"
          all="Todas as tags"
          value={tag}
          options={tags}
          isSame={sameTag}
          onChange={(name) => onChange({ tag: name })}
        />
      </div>
      {children}
    </div>
  )
}
