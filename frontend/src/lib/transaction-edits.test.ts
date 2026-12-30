import { expect, test } from 'vitest'
import type { Group, Line } from '@/lib/transactions-api'
import source from '../../../backend/tests/older_cases.json?raw'
import { findOthers } from './transaction-edits'

// The API is tested with the same table: change both rules together.
type Row = Pick<Line, 'type' | 'merchant' | 'category'> & { id: string; memo: string; iof_of?: string }
type Case = {
  name: string
  edit: string[]
  category: string | null
  uncategorized: string[]
  other_category: string[]
}
const table = JSON.parse(source) as { statements: Record<string, Row[]>; cases: Case[] }

function groups(): Group[] {
  return Object.entries(table.statements).flatMap(([month, rows]) => {
    const line = ({ id, memo, type, merchant, category }: Row): Line => ({
      ref: id,
      month,
      posted_on: `${month}-01`,
      type,
      description: memo,
      merchant,
      installment: null,
      category,
      tags: [],
      amount_cents: 100,
      matched: true,
    })
    return rows
      .filter((row) => row.iof_of === undefined)
      .map((row) => ({ ...line(row), iofs: rows.filter((iof) => iof.iof_of === row.id).map(line) }))
  })
}

test.each(table.cases)('os outros são os mesmos da API: $name', ({ edit, category, ...expected }) => {
  const chosen = groups().filter(({ ref }) => edit.includes(ref))
  expect(chosen).toHaveLength(edit.length)
  // As it is read after the change was saved.
  const now = groups().map((group) =>
    edit.includes(group.ref)
      ? { ...group, category, iofs: group.iofs.map((iof) => ({ ...iof, category })) }
      : group,
  )

  const others = [...expected.uncategorized, ...expected.other_category].sort()

  expect(findOthers({ kind: 'category', groups: chosen, category }, now).sort()).toEqual(others)
  // The edited rows stay out because they were edited, not because of what they have now.
  expect(findOthers({ kind: 'category', groups: chosen, category }, groups()).sort()).toEqual(others)
})
