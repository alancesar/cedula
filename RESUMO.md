# Controle de finanças: resumo do desenho

Data: 29/12/2026. Próximo passo: desenho das telas no Paper. Depois, implementação do back-end e do front-end.

## Objetivo

Aplicação local para entender para onde foi o dinheiro do cartão de crédito. Todo mês a fatura fechada é exportada em OFX, enviada pela interface, categorizada e analisada.

## Escopo da V1

- Um cartão (Nubank), com o modelo de dados preparado para mais cartões.
- Só gastos.
- Upload, categorização e tags manuais, extrato e análise.
- Execução local. O login é opcional: sem ele, há exatamente um usuário.
- Com o login, pelo Pocket ID (OIDC), cada pessoa vê só os próprios dados.
- Depois da V1, acesso opcional por um agente, pelo servidor MCP local.

Fica para depois: entradas, salários e rendas (V2); mais cartões (V2); orçamento e metas; projeção de parcelas futuras; LLM local; Docker; Postgres.

## Regras

### Faturas

- Só faturas fechadas.
- Uma fatura por cartão e mês. O mês é o do fechamento (fatura de dezembro, paga em janeiro, é dezembro).
- O mês é sugerido pelo fim do período (`DTEND`) e confirmado no upload, porque o arquivo não informa o mês.
- Tudo que está no arquivo pertence ao mês daquela fatura, qualquer que seja a data do lançamento.
- Arquivo idêntico (mesmo hash) é recusado.
- Arquivo diferente para um mês já importado: avisar e oferecer a substituição da fatura inteira, reaproveitando categorias e tags nos lançamentos iguais.

### Total do mês

- Soma de todos os lançamentos, menos "Pagamento recebido".
- Pagamentos ficam guardados para a V2 e não aparecem nos gráficos.
- "Ajuste a crédito" vai para a categoria Ajustes, abate o total e pode ser recategorizado.
- Estorno de loja (crédito que não é devolução de IOF, ajuste nem pagamento) é uma compra com valor negativo do mesmo estabelecimento: abate o total do mês e a categoria da loja.

### Categorias e tags

- Uma categoria por lançamento, sem subcategorias, mais tags livres opcionais.
- Lista inicial, editável: Alimentação, Mercado, Transporte, Moradia e casa, Saúde e beleza, Vestuário, Lazer e viagem, Assinaturas e software, Educação, Pets, Presentes, Outros, Ajustes.
- Estabelecimento já categorizado recebe a mesma categoria nas próximas importações.
- Mudança de categoria de um estabelecimento só altera lançamentos antigos se o usuário pedir.
- Estornos e descontos por antecipação herdam a categoria da compra, quando ela é identificada.

### Parcelas

- Cada parcela conta na fatura em que aparece.
- As parcelas seguintes herdam a categoria da primeira.

### IOF

- A linha de IOF e a de devolução herdam a categoria da compra.
- No extrato, aparecem agrupadas sob a compra, deixando claro qual linha pertence a qual.

## Telas (para o Paper)

1. **Upload**: escolha de um ou mais arquivos, mês sugerido, confirmação, aviso de duplicado ou de substituição. Com vários, uma lista única; cada substituição é marcada na sua linha.
2. **Extrato**: tabela como a fatura, com filtros, edição de categoria e tags (individual e em lote) e IOF agrupado.
3. **Resumo**: cédula de um único mês fechado com distribuição por categoria, evolução de 6 meses e maiores estabelecimentos, com filtros por estabelecimento, categoria e tag que listam só o que aparece no mês escolhido.
4. **Análise**: visões analíticas por intervalo de faturas (`3M`, `6M`, `12M`, `Ano`, `Tudo` ou intervalo personalizado), com filtros multi-seleção por estabelecimento, categoria, tag e sem categoria, e quatro blocos gráficos: evolução mensal (barras ou linha), evolução por categoria (empilhado ou linhas), distribuição no período por categoria e por tag (sinalizando sobreposição), e estabelecimentos no período (recorrência, compras, ticket médio e total).
5. **Categorias**: criar, renomear e remover.
6. **Boas-vindas**: no primeiro uso, nome e usuário do Pocket ID (opcionais), categorias iniciais e primeira fatura. Dá para pular, e não volta a aparecer. Com login, não pede nome nem usuário, e pergunta a quem usava sem login se os dados guardados são seus.
7. **Identificação**: o nome e o usuário do Pocket ID, para mudar depois. Só sem login.
8. **Entrar**: com login, no lugar de qualquer tela, para quem ainda não entrou ou teve a sessão encerrada.

Estados que valem desenhar: nenhuma fatura importada, lançamentos sem categoria, um único mês no gráfico de evolução.

## Agente (MCP)

- Ferramentas para analisar gastos, editar categorias e tags em lote, criar e renomear categorias e importar faturas novas, com as mesmas regras das telas.
- A fatura é enviada pelo caminho do arquivo neste computador, e só é importado o arquivo que foi conferido na prévia.
- Substituir fatura e remover categoria ficam só na página.
- Sem login, só este computador acessa, e a fatura é enviada pelo caminho do arquivo. Com login, o agente entra pelo Pocket ID, vê só os dados de quem o conectou e não importa faturas. O que o agente consulta vai para o serviço do modelo que ele usa; por isso, conectar é escolha do usuário.

## Stack

- **Back-end**: Python, FastAPI, ofxtools, SQLite. SQLAlchemy e Alembic para facilitar a ida ao Postgres (`psycopg`).
- **Front-end**: React, TypeScript, Vite, shadcn/ui, Tailwind.
- **Execução**: um comando via Makefile ou CLI. O FastAPI serve o front compilado.

## Projeto

- Pasta: `~/Projetos/finance`, versionada com Git.
- Arquivos `.ofx` ficam fora do Git.

## O que o arquivo real mostrou

Uma fatura fechada real foi analisada. O período, a contagem e o total dela ficam só na memória privada do projeto.

- ofxtools 1.5.0 com Python 3.14 lê o arquivo. Com Python 3.9, o `pip` instala a 0.9.5: fixar uma versão recente do Python com `uv`.
- O cabeçalho declara `ENCODING:USASCII` e `CHARSET:1252`, mas o conteúdo é UTF-8. Antes da leitura, trocar em memória para `ENCODING:UTF-8` e `CHARSET:NONE` (testado).
- O `ACCTID` passa do limite de 22 caracteres da especificação; a ofxtools só emite um aviso.
- `FITID` não é único: o IOF repete o da compra. A combinação `FITID` + valor + descrição não se repete neste arquivo.
- A devolução de IOF tem outro `FITID`: ligar pela descrição e pelo valor (todos os casos fecharam).
- Parcelas vêm no texto, em mais de um formato: `- Parcela 2/3` e `- NuPay - 3/3`.
- Várias parcelas têm a data do início do período, não a da compra original.
- Valores: gravar em centavos inteiros. Gastos são negativos no arquivo.

O `FITID` e a descrição das parcelas se mantêm entre faturas; só muda o número da parcela. O valor da primeira pode diferir das outras em centavos, e parcelas antecipadas aparecem juntas na mesma fatura.
