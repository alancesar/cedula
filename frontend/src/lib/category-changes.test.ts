import { describe, expect, test } from 'vitest'
import { judge, removalText } from './category-changes'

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
