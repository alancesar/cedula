# Roadmap da V1

Atualizado em 02/01/2027. Estado: desenho das telas pronto, esqueleto do projeto, modelo do banco, leitura do OFX, interpretação dos lançamentos, importação pela API, estrutura visual das páginas, componentes da Cédula, tela de Upload, API de lançamentos, tela do Extrato, com consulta e categorização, tela de Categorias, cálculo da análise pela API, tela de Análise, execução com um comando e validação com as faturas reais prontos (itens 1 a 16), envio de várias faturas de uma vez (item 17), servidor MCP para agentes (item 18) e filtros da Análise só com o que há no mês escolhido (item 19), além de dados separados por usuário, boas-vindas e login pelo Pocket ID, também para agentes (itens 20 a 23), e visões analíticas por período com renomeação do Resumo e tela Análise (itens 24 e 25).

## Como usar este arquivo

- [RESUMO.md](RESUMO.md) é a especificação: escopo, regras de negócio e o que o arquivo OFX real mostrou. Leia antes de qualquer item. Este arquivo diz a ordem do trabalho, onde está o design e o que falta decidir.
- Siga os itens na ordem. Cada um termina com "Pronto quando", que é o critério de aceite.
- Marque `[x]` no mesmo commit que conclui o item.
- O que estiver como "proposta" pode mudar durante a implementação. O que está no `RESUMO.md` só muda com aprovação.

## Decisões em aberto

Todas decididas em 29/12/2026.

| # | Pergunta | Precisa estar decidida no item | Decisão |
|---|---|---|---|
| D1 | Ao remover uma categoria, o que acontece com os lançamentos dela? | 12 | Ficam sem categoria (é o que está desenhado) |
| D2 | A categoria Ajustes pode ser renomeada ou removida? O sistema a usa em "Ajuste a crédito". | 12 | Pode ser renomeada, não removida (o desenho hoje mostra "Remover", que não deve aparecer para ela) |
| D3 | O projeto terá repositório no GitHub? | 1 | Sim, privado, com um PR por item |
| D4 | Dependências fora do resumo: React Router e TanStack Query no front; pytest, httpx e Ruff no back; Vitest e Testing Library nos testes do front. | 1 | Aprovadas, junto com o que o shadcn/ui instala (Radix, lucide-react, class-variance-authority, clsx, tailwind-merge) e as fontes pelo @fontsource. No item 1, o httpx2 substituiu o httpx e o cn substituiu clsx + tailwind-merge; também aprovados: uvicorn, oxlint, jsdom, @testing-library/dom, @vitejs/plugin-react, @tailwindcss/vite, @types/react, @types/react-dom, @types/node, shadcn e tw-animate-css. No item 11, o cmdk, que o shadcn/ui usa no menu com busca. No item 18, o mcp, SDK oficial do protocolo. No item 22, o pyjwt (com cryptography) e o httpx2, que o mcp já instalava, passaram a ser usados pelo servidor. Qualquer outra pede aprovação |

## Design

O arquivo no Paper é privado: o endereço está na memória do projeto (veja `AGENTS.md`). As telas estão na página "Telas". A direção escolhida é a **Cédula**: a fatura é uma nota, o mês é o valor de face. A página "Propostas não escolhidas" não deve ser implementada.

| Prancheta | O que mostra |
|---|---|
| `1 Resumo` | Tela inicial (cédula de um mês) |
| `1 Resumo · Um único mês` | Evolução com um mês e os próximos tracejados |
| `1 Resumo · Nenhuma fatura` | Cédula colorida com o logo, que também recebe o arquivo solto |
| `2 Upload · Conferir` | Mês sugerido e prévia da nota |
| `2 Upload · Mês já importado` | Aviso e substituição |
| `2 Upload · Arquivo repetido` | Recusa com o carimbo "Já importada" |
| `3 Extrato` | Tabela, filtros, seleção em lote e IOF agrupado |
| `4 Categorias` | Criar, renomear na linha e confirmar remoção |
| `5 Entrar` | Tela de login com o logo |
| `6 Análise` | Visões analíticas por intervalo de faturas, filtros multi-seleção e gráficos |
| `6 Análise · Filtros e linhas` | Filtros ativos com chips, mês sem fatura e evolução por categoria em linhas |
| `6 Análise · Estados vazios` | Sem faturas importadas e filtros sem lançamentos |

As pranchetas têm 1440 px de largura. Os nomes das camadas indicam o componente do shadcn/ui (`Select / Fatura`, `Combobox / Todas as tags`), mas são camadas desenhadas, não componentes prontos.

Para ler medidas e cores, use as ferramentas do Paper (`get_guide` com `paper-mcp-instructions` primeiro, depois `export_jsx` e `get_computed_styles`), não capturas de tela.

**Dados do desenho:** nada do que aparece nas pranchetas deve virar dado do aplicativo nem exemplo em testes. Os testes usam só valores inventados.

**Sem desenho:** menus abertos de categoria e tags, a pergunta "aplicar também aos lançamentos antigos?" e a versão para celular. Os dois primeiros saem direto no código com shadcn/ui. Celular fica fora da V1.

### Tokens

| Token | Valor | Uso |
|---|---|---|
| `--color-background` | `#F5F7F8` | Fundo da página |
| `--color-card` | `#FFFFFF` | Papel da nota, campos e menus |
| `--color-foreground` | `#1B2A4A` | Texto e contornos fortes |
| `--color-muted-foreground` | `#54617D` | Texto secundário |
| `--color-border` | `#D3D9E3` | Linhas de tabela |
| `--color-input` | `#B4BDCF` | Contorno de campos |
| `--color-accent` | `#E8EBF5` | Linha selecionada, hover e etiquetas |
| `--color-primary` | `#1B2A4A` | Botão principal |
| `--color-primary-foreground` | `#F5F7F8` | Texto do botão principal |
| `--color-destructive` | `#A8325A` | Pendências, substituição, remoção e número de série |
| `--color-chart-1` | `#4B4E9E` | Barras e mês selecionado |
| `--color-chart-2` | `#1F6F8B` | Segunda série em gráficos multicategoria |
| `--color-chart-3` | `#A8325A` | Terceira série em gráficos multicategoria |
| `--color-chart-4` | `#2D6A4F` | Quarta série em gráficos multicategoria |
| `--color-chart-5` | `#9A6B2F` | Quinta série em gráficos multicategoria |
| `--color-chart-6` | `#1B2A4A` | Sexta série em gráficos multicategoria |
| `--color-chart-muted` | `#9AA6BF` | Outros meses e "Outras" categorias |
| `--color-iris-start`, `-mid`, `-end` | `#1F6F8B`, `#4B4E9E`, `#A8325A` | Degradê do guilhochê, com paradas em 0, 52% e 100% |
| `--font-sans` | Hanken Grotesk | Interface |
| `--font-display` | Bodoni Moda | Títulos, totais e marca |
| `--text-sm`, `--text-base`, `--text-2xl`, `--text-4xl` | 15, 16, 28 e 44 px | Substituem os valores padrão do Tailwind |
| `--radius-sm` | 4 px | Raio único |

- Os outros tokens que o shadcn/ui exige (`popover`, `muted`, `secondary`, `ring` e os `-foreground` restantes) não existem no Paper e devem ser derivados destes.
- As fontes devem ser servidas pelo próprio aplicativo, que é local.
- A Bodoni Moda precisa do eixo `opsz`: `font-variation-settings: "opsz" 18` nos títulos e totais, `11` no total de 56 px do Extrato. Sem isso, a vírgula some e o valor é lido errado.

### Desenhos gerados por código

São SVG, sem imagem pronta. Cor em degradê íris, ou `#AEB8CB` na versão sem tinta. Ângulos em radianos.

| Peça | Como gerar |
|---|---|
| **Roseta** (380 × 380) | Curvas fechadas de raio `r(t) = R + A·sen(k·t + 2π·j/m + f)`, com `j` de 0 a `m−1`. Camadas `(R, A, k, m, f)`: `(158, 28, 12, 10, 0)`, `(118, 20, 18, 8, 0.3)`, `(84, 18, 9, 8, 0)`. Traço de 0,7. |
| **Faixa** (1312 × 22) | 8 curvas: `y = H/2 + (H/2 − 1)·sen(2πx/41 + 2π·j/8)·(0.62 + 0.38·cos(2πx/164))`. Traço de 0,7. |
| **Fundo** (1312 × 396, opacidade 20%; 35% na versão sem tinta) | Linhas a cada 7 px, com `y0` de −20 a 425: `y = y0 − d + 5·sen(x/88 + y0/46)`, em que `d = 26·e^−(((x−330)/330)² + ((y0−200)/95)²) + 20·e^−(((x−860)/200)² + ((y0−250)/90)²)`. Traço de 0,8. |
| **Total gravado** | Texto com `background-clip: text` e listras horizontais: 3 px de `#1B2A4A` e 1 px de `#8E99C2`. |
| **Barras gravadas** | Listras perpendiculares ao comprimento: 2,5 px de cor e 1,5 px de vão. |

São decorativos: `aria-hidden` no SVG, e o total continua como texto de verdade.

## Fase 0: fundação

- [x] **1. Criar o repositório e o esqueleto do projeto**
  - `git init`; `.gitignore` com `*.ofx`, o banco SQLite, `PROGRESS.md` e as pastas de build.
  - `backend/` com `uv`, Python 3.14 fixado e FastAPI respondendo em `/api/health`.
  - `frontend/` com Vite, React, TypeScript, Tailwind e shadcn/ui.
  - `Makefile` com `dev`, `test`, `lint` e `build`.
  - Pronto quando: `make dev` sobe os dois lados, o front mostra a resposta de `/api/health`, e `make test` e `make lint` passam.

## Fase 1: importar a fatura

- [x] **2. Modelar o banco e criar a primeira migração** (Blocked by: 1)
  - Proposta de tabelas: `cards`, `statements` (cartão, mês, período, hash), `merchants` (com a categoria lembrada), `transactions` (valor em centavos inteiros, tipo, parcela, compra de origem do IOF), `categories`, `tags`, `transaction_tags`.
  - Uma fatura por cartão e mês; hash único. "Sem categoria" é ausência de categoria, não uma linha da tabela.
  - A migração cria o cartão Nubank e as 13 categorias do resumo.
  - Pronto quando: a migração sobe e desce em um banco vazio, e os testes provam as duas restrições.

- [x] **3. Ler o arquivo OFX** (Blocked by: 1)
  - Corrigir o cabeçalho em memória antes da ofxtools (`ENCODING:UTF-8`, `CHARSET:NONE`). Fixar a ofxtools em 1.5.0.
  - Devolver período, lançamentos e hash do arquivo original. Gastos ficam positivos e créditos, negativos.
  - `.ofx` não entra no Git: os testes geram um arquivo sintético com as mesmas peculiaridades (acentos em UTF-8, `ACCTID` longo, `FITID` repetido).
  - Pronto quando: acentos e centavos saem corretos no arquivo sintético, e um arquivo inválido gera um erro compreensível.

- [x] **4. Interpretar os lançamentos** (Blocked by: 3)
  - Tipos: compra, IOF, devolução de IOF, ajuste a crédito e pagamento recebido.
  - Parcelas nos dois formatos: `- Parcela 2/3` e `- NuPay - 3/3`. O nome do estabelecimento fica sem o sufixo.
  - Ligar o IOF à compra pelo `FITID` e a devolução pela descrição e pelo valor. O que não casar fica solto, sem adivinhar.
  - Pronto quando: há um teste para cada tipo, para cada formato de parcela e para uma devolução sem par.

- [x] **5. Importar, recusar e substituir pela API** (Blocked by: 2, 4)
  - Proposta: uma rota de prévia, que não grava, e uma de confirmação. A prévia devolve mês sugerido, total, contagens e a situação: nova, arquivo repetido ou mês já importado.
  - Na importação, aplicar a categoria lembrada do estabelecimento, a categoria da primeira parcela, a herança do IOF e a categoria Ajustes.
  - A substituição troca a fatura em uma única transação e mantém categorias e tags dos lançamentos iguais (`FITID` + valor + descrição).
  - Pronto quando: os testes cobrem as três situações, o total ignora "Pagamento recebido" e uma falha no meio da substituição preserva a fatura antiga.

## Fase 2: base visual e Upload

- [x] **6. Aplicar tokens, fontes e estrutura das páginas** (Blocked by: 1)
  - Tema do Tailwind e do shadcn/ui com os tokens acima. Cabeçalho com Análise, Extrato, Categorias e o botão "Enviar fatura", que não aparece no Upload nem na Análise vazia.
  - Pronto quando: as rotas existem e o cabeçalho confere com o Paper.

- [x] **7. Criar os componentes da Cédula** (Blocked by: 6)
  - Roseta, faixa, fundo, total gravado e barra gravada, montados em uma nota com três usos: completa (Análise), prévia (Upload) e tira (Extrato). Incluir a versão sem tinta.
  - Pronto quando: os três usos e a versão sem tinta conferem com o Paper, e o total é lido como texto por um leitor de tela.

- [x] **8. Fazer a tela de Upload** (Blocked by: 5, 7)
  - As três pranchetas `2 Upload`, com seletor de arquivo e arquivo solto na tela. Trocar o mês atualiza a situação.
  - Pronto quando: dá para importar, ser avisado de repetição e substituir uma fatura pela interface.

## Fase 3: Extrato

- [x] **9. Listar e editar lançamentos pela API** (Blocked by: 5)
  - Filtros por fatura, estabelecimento, categoria, tag e "sem categoria". Edição de categoria e tags, individual e em lote.
  - Mudar a categoria atualiza a lembrança do estabelecimento e o IOF da compra. Os lançamentos antigos só mudam se o pedido disser.
  - Pronto quando: os testes provam que os antigos ficam intactos por padrão e mudam quando pedido.

- [x] **10. Mostrar o Extrato** (Blocked by: 7, 9)
  - Tira da nota, busca, filtros, parcelas e IOF agrupado sob a compra. Filtros ficam na URL.
  - Pronto quando: a tela confere com `3 Extrato` e os filtros funcionam combinados.

- [x] **11. Categorizar pelo Extrato** (Blocked by: 10)
  - Escolha de categoria na linha, tags com criação na hora e barra de ações em lote.
  - Depois da mudança, perguntar se ela vale também para os lançamentos antigos do estabelecimento, quando houver.
  - Pronto quando: dá para zerar os lançamentos sem categoria de uma fatura sem sair da tela.

## Fase 4: Categorias

- [x] **12. Gerenciar categorias** (Blocked by: 6, 9; decisões D1 e D2)
  - API e tela para criar, renomear e remover. Nomes repetidos são recusados.
  - Pronto quando: a tela confere com `4 Categorias` e a remoção segue D1 e D2, com testes.

## Fase 5: Análise

- [x] **13. Calcular a análise pela API** (Blocked by: 9)
  - Total do mês, diferença para o mês anterior, distribuição por categoria, evolução mensal, média e maiores estabelecimentos, com os mesmos filtros do Extrato.
  - Pronto quando: a soma das categorias, com "sem categoria" e Ajustes, é igual ao total do mês em todos os testes.

- [x] **14. Fazer a tela de Análise e seus estados** (Blocked by: 7, 13)
  - As três pranchetas `1 Análise`. As colunas partem do zero, e Ajustes aparece em cinza, com valor negativo.
  - "Categorizar" abre o Extrato já filtrado. O arquivo solto na tela vazia segue para o Upload.
  - Pronto quando: os três estados conferem com o Paper e os filtros mudam todos os números juntos.

## Fase 6: fechar a V1

- [x] **15. Rodar tudo com um comando** (Blocked by: 8, 11, 12, 14)
  - `make run` compila o front, aplica as migrações e sobe o FastAPI servindo os dois, só em `127.0.0.1`. Escrever o `README.md`.
  - Pronto quando: funciona a partir de um clone limpo, seguindo só o README.

- [x] **16. Validar com as faturas reais** (Blocked by: 15)
  - Pedir o caminho dos arquivos. Conferir a contagem, o total e as devoluções de IOF com os valores de referência, que estão na memória privada do projeto.
  - Com uma segunda fatura, responder o que o resumo deixou em aberto: se o `FITID` e a descrição das parcelas se mantêm entre faturas.
  - Resposta: as parcelas de uma compra mantêm o `FITID`. As seguintes passam a herdar a categoria da primeira por ele, e estornos e descontos por antecipação, a da compra.
  - Pronto quando: os números batem com a fatura do Nubank e o `RESUMO.md` registra a resposta.

## Depois da V1

- [x] **17. Enviar várias faturas de uma vez** (Blocked by: 8)
  - Escolher ou soltar vários arquivos, no Upload e na Análise vazia, conferir em uma lista e importar com um clique. Com um arquivo só, a tela não muda.
  - Cada substituição é marcada na sua linha. Arquivos idênticos ou do mesmo mês não são resolvidos em silêncio.
  - Pronto quando: um lote com faturas novas, repetidas, inválidas e a substituir importa só o que foi confirmado.

- [x] **18. Atender agentes por MCP** (Blocked by: 9, 13)
  - Servidor em `/mcp`, junto da API, com ferramentas para ler e resumir gastos, editar em lote e importar faturas novas.
  - Substituir fatura e remover categoria ficam só na página. Nenhum site acessa as ferramentas.
  - Pronto quando: um cliente MCP confere, importa, categoriza e resume uma fatura, com os mesmos totais da página.

- [x] **19. Limitar os filtros da Análise ao mês escolhido** (Blocked by: 14)
  - Os menus de estabelecimento, categoria e tag listam só o que aparece no mês escolhido. Escolher um filtro não encolhe os outros, e o filtro ativo nunca some.
  - Pronto quando: toda opção dos menus encontra algum lançamento no mês escolhido.

## Login e vários usuários

Decidido em 01/01/2027: cada pessoa vê só os próprios dados, em um banco único. O login é opcional, pelo Pocket ID (OIDC). Sem ele, a aplicação tem exatamente um usuário.

- [x] **20. Separar os dados por usuário** (Blocked by: 9, 13, 18)
  - Tabela de usuários e `user_id` no que pertence a alguém. Nomes, categorias e arquivos podem se repetir entre usuários. O que já existe fica com o usuário local.
  - Sem mudança visível.
  - Pronto quando: os testes provam que, com a mesma fatura em dois usuários, nenhuma leitura ou edição de um alcança o outro, e que a migração preserva todas as linhas.

- [x] **21. Receber quem chega** (Blocked by: 20)
  - Boas-vindas no primeiro uso: identificação (nome e usuário do Pocket ID, opcionais), categorias iniciais e primeira fatura. Dá para pular.
  - A identificação também abre pelo cabeçalho, para quem já usava a aplicação.
  - Pronto quando: um banco novo mostra as boas-vindas, um banco com faturas não mostra, e pular não volta a perguntar.

- [x] **22. Entrar pelo Pocket ID** (Blocked by: 21)
  - Login por OIDC, ligado por variáveis de ambiente. Quem usava sem login confirma, no primeiro acesso, que os dados locais são seus. Quem não informou o usuário do Pocket ID usa `make adopt`.
  - Com o login ligado, `/mcp` fica fechado até o item 23.
  - Pronto quando: com o login ligado, nenhuma rota da API responde dados sem sessão, e o vínculo mantém o usuário e todas as linhas.

- [x] **23. Autenticar os agentes** (Blocked by: 22)
  - Com o login ligado, `/mcp` exige um token do Pocket ID, e o agente vê só os dados de quem o conectou. Importar por caminho fica só no modo sem login.
  - Pronto quando: um token sem a audiência da Cédula é recusado, e dois usuários recebem cada um o seu.

## Visões analíticas por período

Decidido em 02/01/2027: a tela inicial (`/`) passa a se chamar **Resumo** (cédula de um único mês) e nasce a tela **Análise** (`/analise`) orientada a intervalo de faturas fechadas, com filtros multi-seleção e gráficos em SVG próprio na estética gravada da Cédula, sem novas dependências.

- [x] **24. Calcular as visões analíticas por período pela API** (Blocked by: 13, 19, 20)
  - Rotas `GET /api/analytics` e `GET /api/analytics/filters` com intervalo `[from_month, to_month]` (até 120 meses), filtros multi-seleção (OR dentro da dimensão, AND entre dimensões), evolução mensal, evolução por categoria (top 5 + Outras + Sem categoria, rastreando ajustes/créditos negativos), distribuição por categoria e por tag (sinalizando sobreposição) e ranking de estabelecimentos com recorrência e ticket médio.
  - Pronto quando: a soma de categorias + Sem categoria + Ajustes equivale sempre ao total do período, meses ausentes ficam fora da média e todos os filtros e isolamentos multi-usuário passam nos testes.

- [x] **25. Renomear o Resumo e criar a tela de Análise com gráficos por período** (Blocked by: 24)
  - Renomear `/` para **Resumo** e criar `/analise` conforme as pranchetas `6 Análise` no Paper: faixa do período (`3M`, `6M`, `12M`, `Ano`, `Tudo`, `De`/`Até`), barra de filtros multi-seleção com chips removíveis e os quatro blocos gráficos em SVG próprio (`Evolução mensal`, `Evolução por categoria`, `Por categoria` + `Por tag`, e `Estabelecimentos no período`).
  - Pronto quando: a tela confere com o Paper, todos os estados e filtros funcionam na URL e a lista de capturas a atualizar no `README.md` está conferida.

## Fora da V1

Entradas e rendas, mais cartões na interface, orçamento e metas, projeção de parcelas, LLM local, autenticação, Docker, Postgres e versão para celular.
