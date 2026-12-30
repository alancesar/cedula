import { describe, expect, test } from 'vitest'
import type { Change } from './categories-api'
import { judge, removalText, reportOf, type Answer } from './category-changes'

const before = ['Mercado', 'Pets', 'Ajustes']

describe('o que a lista diz de uma mudança sem resposta', () => {
  test.each([
    ['aparece', [...before, 'Viagem'], 'saved'],
    ['não aparece', before, 'not-saved'],
    ['aparece com outra grafia, que é de outra pessoa', [...before, 'VIAGEM'], 'not-saved'],
  ])('criar: %s', (_, now, result) => {
    expect(judge({ kind: 'create', name: ' Viagem ' }, before, now)).toBe(result)
  })

  test('criar um nome que já existia não prova nada', () => {
    expect(judge({ kind: 'create', name: 'Pets' }, before, before)).toBe('unknown')
  })

  test.each([
    ['o antigo sumiu e o novo existe', 'Bichos', ['Mercado', 'Bichos', 'Ajustes'], 'saved'],
    ['o antigo continua', 'Bichos', before, 'not-saved'],
    ['o antigo continua e o novo surgiu', 'Bichos', [...before, 'Bichos'], 'not-saved'],
    ['os dois sumiram', 'Bichos', ['Mercado', 'Ajustes'], 'unknown'],
    ['o novo já existia', 'Mercado', ['Mercado', 'Ajustes'], 'unknown'],
    ['só a caixa, com a grafia nova', 'PETS', ['Mercado', 'PETS', 'Ajustes'], 'saved'],
    ['só a caixa, com a antiga', 'PETS', before, 'not-saved'],
  ])('renomear: %s', (_, newName, now, result) => {
    expect(judge({ kind: 'rename', name: 'Pets', newName }, before, now)).toBe(result)
  })

  test.each([
    ['sumiu', ['Mercado', 'Ajustes'], 'saved'],
    ['continua', before, 'not-saved'],
    ['sumiu e surgiu outro nome: pode ter sido renomeada', ['Mercado', 'Bichos', 'Ajustes'], 'unknown'],
  ])('remover: %s', (_, now, result) => {
    const change = { kind: 'remove', name: 'Pets', transactionCount: 1, merchantCount: 1 } as const
    expect(judge(change, before, now)).toBe(result)
  })
})

test.each([
  [12, 3, '12 lançamentos em todas as faturas e 3 estabelecimentos ficam sem categoria.'],
  [1, 1, '1 lançamento em todas as faturas e 1 estabelecimento ficam sem categoria.'],
  [2, 0, '2 lançamentos em todas as faturas ficam sem categoria.'],
  [1, 0, '1 lançamento em todas as faturas fica sem categoria.'],
  [0, 2, 'Nenhum lançamento muda, e 2 estabelecimentos ficam sem categoria.'],
  [0, 1, 'Nenhum lançamento muda, e 1 estabelecimento fica sem categoria.'],
  [0, 0, 'Nenhum lançamento nem estabelecimento usa esta categoria.'],
])('a pergunta com %i lançamentos e %i estabelecimentos', (transactions, merchants, text) => {
  expect(removalText(transactions, merchants)).toBe(text)
})

describe('o que é dito cabe no que se sabe, em todas as combinações', () => {
  const changes: Change[] = [
    { kind: 'create', name: 'Bichos' },
    { kind: 'rename', name: 'Pets', newName: 'Bichos' },
    { kind: 'remove', name: 'Pets', transactionCount: 1, merchantCount: 1 },
  ]
  const answers: Answer[] = [
    'saved',
    'lost',
    ...['unknown_category', 'category_exists', 'category_changed', 'system_category', 'database_busy'].map(
      (code) => ({ code, message: 'Recusada.' }),
    ),
  ]
  // Every state in which the list can be read. One where the category went away, or
  // the new name came up, is also what an older change that lands late leaves.
  const lists = [true, false].flatMap((hasOld) =>
    [true, false].map((hasNew) => ['Mercado', ...(hasOld ? ['Pets'] : []), ...(hasNew ? ['Bichos'] : [])]),
  )
  const cases = changes.flatMap((change) =>
    answers.flatMap((answer) =>
      [['Mercado', 'Pets'], ['Mercado', 'Pets', 'Bichos']].flatMap((before) =>
        [...lists, null].map((now) => ({ change, answer, before, now })),
      ),
    ),
  )

  test.each(cases)('$change.kind, $answer, antes $before, agora $now', (facts) => {
    const { change, answer, before, now } = facts
    const report = reportOf(facts)
    const said = 'title' in report ? `${report.title}. ${report.text}` : report.text
    const code = typeof answer === 'object' ? answer.code : null
    const isLost = answer === 'lost'
    const hasOld = now?.includes('Pets')
    const hasNew = now?.includes('Bichos')
    const isNew = !before.includes('Bichos')

    const isProven =
      isLost &&
      now !== null &&
      { create: hasNew && isNew, rename: !hasOld && hasNew && isNew, remove: !hasOld && (!hasNew || !isNew) }[
        change.kind
      ]
    expect(report.kind === 'saved').toBe(answer === 'saved' || isProven)
    // Each claim, and the only facts that allow it.
    const claims: [RegExp, boolean | undefined][] = [
      [/mudança foi salva\.|criada\.|agora se chama|removida\./, answer === 'saved' || isProven],
      [/não existe mais/, code === 'unknown_category' || hasOld === false],
      [/continua/, isLost && hasOld],
      [/não está na lista|não aparece como salva/, isLost && (change.kind === 'create' ? hasNew === false : hasOld)],
      [/pode ter sido salva ou não/, isLost && now === null],
      [/a lista não mostra/, isLost && now !== null],
      // The API compares the numbers of a category that exists, and only then.
      [/nada foi removido/i, code === 'category_changed'],
      // Nothing settles these: an older change may still land, and so may another tab's.
      [/não foi salv|nada foi (alterado|salvo)|em outro lugar|outra aba/i, false],
    ]
    for (const [claim, isAllowed] of claims) {
      if (claim.test(said)) expect(isAllowed, `${said} (${claim})`).toBe(true)
    }
    if (code !== null) expect(said).toMatch(/Recusada|não existe mais|Os números mudaram/)
  })
})
