import type { ReactNode, Ref } from 'react'
import { MerchantPicker } from '@/components/analysis/MerchantPicker'
import { NameSelect } from '@/components/NameSelect'
import type { AnalysisOptions } from '@/lib/analysis-api'
import type { AnalysisFilters } from '@/lib/analysis-link'
import { sameTag } from '@/lib/tag-name'

export type AnalysisFilterRefs = {
  merchant: Ref<HTMLButtonElement>
  category: Ref<HTMLButtonElement>
  tag: Ref<HTMLButtonElement>
}

export function AnalysisFilterBar({
  filters: { merchant, category, tag },
  options,
  isError,
  onChange,
  refs,
  children,
}: {
  filters: AnalysisFilters
  /** Undefined until they are read. */
  options: AnalysisOptions | undefined
  isError: boolean
  onChange: (changes: Partial<AnalysisFilters>) => void
  refs: AnalysisFilterRefs
  /** On the right: what is left to categorize. */
  children: ReactNode
}) {
  return (
    <div role="search" className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 pt-6">
      <div className="flex flex-wrap gap-3">
        <MerchantPicker
          ref={refs.merchant}
          value={merchant}
          options={{ data: options?.merchants, isError }}
          onChange={(name) => onChange({ merchant: name })}
        />
        <NameSelect
          ref={refs.category}
          label="Categoria"
          all="Todas as categorias"
          value={category}
          options={{ data: options?.categories, isError }}
          onChange={(name) => onChange({ category: name })}
        />
        <NameSelect
          ref={refs.tag}
          label="Tag"
          all="Todas as tags"
          value={tag}
          options={{ data: options?.tags, isError }}
          isSame={sameTag}
          onChange={(name) => onChange({ tag: name })}
        />
      </div>
      {children}
    </div>
  )
}
