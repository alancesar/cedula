<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/brand/icon.svg">
    <img src="docs/brand/icon-light.svg" alt="" width="128" height="128">
  </picture>
</p>

<h1 align="center">Cédula</h1>

<p align="center">
  <b>Para onde foi o dinheiro do cartão.</b><br>
  Envie a fatura fechada do Nubank, categorize os lançamentos e veja o mês em uma cédula.<br>
  Tudo roda e fica guardado no seu computador: não há conta nem senha.
</p>

<p align="center">
  <a href="https://github.com/alancesar/cedula/actions/workflows/cd.yml"><img alt="CD" src="https://github.com/alancesar/cedula/actions/workflows/cd.yml/badge.svg?branch=main"></a>
  <img alt="Python 3.14" src="https://img.shields.io/badge/Python-3.14-3776AB?logo=python&logoColor=white">
  <img alt="FastAPI" src="https://img.shields.io/badge/FastAPI-009688?logo=fastapi&logoColor=white">
  <img alt="SQLite" src="https://img.shields.io/badge/SQLite-003B57?logo=sqlite&logoColor=white">
  <img alt="React 19" src="https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black">
  <img alt="Tailwind CSS 4" src="https://img.shields.io/badge/Tailwind_CSS-4-06B6D4?logo=tailwindcss&logoColor=white">
  <a href="LICENSE"><img alt="Licença MIT" src="https://img.shields.io/badge/licen%C3%A7a-MIT-4B4E9E"></a>
</p>

<p align="center">
  <a href="#telas">Telas</a> ·
  <a href="#o-que-ela-faz">O que ela faz</a> ·
  <a href="#começar">Começar</a> ·
  <a href="#usar-com-um-agente">Usar com um agente</a> ·
  <a href="#seus-dados">Seus dados</a> ·
  <a href="#por-dentro">Por dentro</a> ·
  <a href="#desenvolvimento">Desenvolvimento</a>
</p>

> A Cédula é um projeto independente, sem vínculo com o Nubank.

## Telas

![Análise: o total do mês desenhado como uma cédula, os gastos por categoria, a evolução mês a mês e os maiores estabelecimentos](docs/screens/analise.png)

| Enviar fatura | Extrato |
|---|---|
| ![Envio da fatura: o mês sugerido, o total e quantos lançamentos já têm categoria](docs/screens/enviar.png) | ![Extrato: os lançamentos da fatura, com categoria, tags e valor](docs/screens/extrato.png) |
| **Vários de uma vez** | **Categorias** |
| ![Três lançamentos selecionados, com os botões para definir a categoria e adicionar uma tag](docs/screens/lote.png) | ![Categorias, com estabelecimentos, lançamentos e total do mês de cada uma](docs/screens/categorias.png) |

<sub>Os estabelecimentos e os valores das imagens são inventados.</sub>

## O que ela faz

- **Confere antes de importar**: mostra o período, o total e o que já vem categorizado.
- **Lembra das suas escolhas**: um estabelecimento já categorizado vem preenchido nas próximas faturas.
- **Entende a fatura**: as parcelas e os estornos recebem a categoria da compra, e o IOF fica ligado a ela.
- **Organiza rápido**: busca, filtros, tags e edição de vários lançamentos de uma vez.
- **Mostra o mês**: gastos por categoria, comparação com o mês anterior, evolução e maiores estabelecimentos.
- **Aceita um agente**: um servidor MCP local, se você quiser, para perguntar sobre os gastos, categorizar em lote e importar faturas.
- **Não adivinha com dinheiro**: o que é ambíguo fica sem ligação, ou é recusado com um aviso claro.

## Começar

### Requisitos

- Git e make
- [uv](https://docs.astral.sh/uv/) 0.13 ou mais recente (ele baixa o Python 3.14, se faltar)
- [Node.js](https://nodejs.org/) 24.15 ou mais recente

Testado no macOS 27 (Apple Silicon), com uv 0.13.5 e Node 24.22. A verificação
automática do projeto roda no Ubuntu. O Windows não foi testado.

### Instalar

Precisa de internet, para baixar as dependências.

```sh
git clone https://github.com/alancesar/cedula.git
cd cedula
make install
```

### Rodar

```sh
make run
```

O comando compila a página, cria ou atualiza o banco de dados e inicia o
servidor. Quando aparecer "Cédula pronta", abra <http://127.0.0.1:8000>. Deixe o
terminal aberto enquanto usa; Ctrl+C encerra.

Só este computador acessa a aplicação. Se a porta 8000 já estiver em uso, o
comando avisa e não inicia: feche o outro programa, ou a outra Cédula, e tente de
novo.

### Rodar com Docker

A imagem pronta (`linux/amd64`) é publicada em `ghcr.io/alancesar/cedula`, com a
página compilada, migrações automáticas na inicialização e o banco em `/data`:

```sh
docker run --rm -p 127.0.0.1:8000:8000 -v cedula-data:/data ghcr.io/alancesar/cedula:latest
```

Para publicar atrás de um proxy reverso, informe o domínio aceito em
`CEDULA_ALLOWED_HOSTS` (nomes separados por vírgula; `127.0.0.1` e `localhost`
continuam permitidos). A aplicação não tem autenticação própria: proteja o
acesso no proxy.

### Primeiro uso

1. Tenha o arquivo da fatura **fechada**, em OFX.
2. Na primeira vez, as **Boas-vindas** pedem um nome, mostram as categorias
   iniciais e recebem a primeira fatura. Tudo é opcional, e dá para pular.
3. Em **Enviar fatura**, escolha o arquivo, confira o mês sugerido e importe. Dá
   para escolher várias faturas de uma vez e conferir todas em uma lista.
4. No **Extrato**, dê uma categoria a cada lançamento e, se quiser, tags. Nas
   próximas faturas, os estabelecimentos já categorizados vêm preenchidos.
5. Na **Análise**, veja o mês por categoria, a evolução e os maiores
   estabelecimentos.

Em **Categorias** você cria, renomeia e remove categorias. O nome e o usuário do
Pocket ID mudam no link à direita do cabeçalho.

O total soma tudo o que foi gasto na fatura. Se você pagou uma parte antes do
fechamento, ele fica maior que o do aplicativo do banco, que já desconta esse
pagamento.

## Usar com um agente

A Cédula também é um servidor [MCP](https://modelcontextprotocol.io), em
<http://127.0.0.1:8000/mcp>, enquanto `make run` estiver aberto. No Claude Code,
conecte uma vez:

```sh
claude mcp add --scope user --transport http cedula http://127.0.0.1:8000/mcp
```

Outros clientes servem, se rodarem neste computador e aceitarem MCP por HTTP. Um
serviço na nuvem, como o claude.ai, não alcança este endereço.

Exemplos do que pedir:

- "Quanto gastei por categoria nos últimos três meses? O que mais cresceu?"
- "Sugira uma categoria para cada lançamento sem categoria e aplique as que eu aprovar."
- "Marque os lançamentos do hotel com a tag férias."
- "Importe a fatura que está em `/caminho/da/fatura.ofx`."

O agente informa o caminho do arquivo, e a Cédula o lê: um anexo de e-mail precisa
ser salvo no computador antes. Substituir uma fatura e remover uma categoria só são
possíveis na página.

> **Atenção:** o que o agente consulta, como estabelecimentos, datas e valores, vai
> para o serviço do modelo que ele usa. Sem um agente conectado, nada sai.

## Seus dados

Tudo fica em um arquivo, `data/cedula.db`, que o Git ignora. A aplicação não
envia seus dados para lugar nenhum; um agente que você conectar envia o que consultar
(veja [Usar com um agente](#usar-com-um-agente)). O arquivo não é cifrado: quem tem acesso à sua
conta neste computador consegue lê-lo.

> **Atenção:** `git clean -fdx` e apagar a pasta do projeto apagam o banco de dados.

### Backup

Encerre a aplicação com Ctrl+C antes de copiar: uma cópia feita durante uma
gravação pode sair corrompida. Depois, na pasta do projeto:

```sh
cp data/cedula.db ~/cedula-backup.db
```

Se existir um arquivo `data/cedula.db-journal`, a última gravação foi
interrompida: rode `make run`, encerre e só então copie.

### Restauração

Com a aplicação encerrada. Isto substitui os dados atuais:

```sh
rm -f data/cedula.db-journal
cp ~/cedula-backup.db data/cedula.db
make run
```

## Atualizar

Encerre a aplicação, faça um backup e rode:

```sh
git pull
make install
make run
```

## Mudar a pasta de lugar

Se você renomear ou mover a pasta do projeto, o ambiente do Python continua
apontando para o caminho antigo, e `make run` falha com `Failed to spawn`. Seus
dados não são afetados. Na pasta do projeto, recrie o ambiente:

```sh
uv venv --clear backend/.venv
make install
```

## Por dentro

```mermaid
flowchart LR
    OFX["Fatura em OFX"] --> READ["Leitura<br>ofx.py"]
    subgraph PC["Seu computador"]
        READ --> UNDER["Interpretação<br>tipo, parcelas, estornos e IOF"]
        UNDER --> DB[("SQLite<br>data/cedula.db")]
        DB <--> API["API<br>FastAPI"]
        API <--> WEB["Página<br>React"]
        API <--> AGENT["Agente<br>MCP, opcional"]
    end
```

| Caminho | O que tem |
|---|---|
| [`backend/`](backend) | API, servidor MCP, leitura do OFX, regras de interpretação e migrações do banco |
| [`frontend/`](frontend) | Página: React, Vite, Tailwind CSS e shadcn/ui |
| [`docs/`](docs) | Decisões técnicas, ícones e telas |

## Desenvolvimento

`make dev` inicia a API e a página com recarga automática, em
<http://127.0.0.1:5173>. Ele não atualiza o banco: rode `make migrate` antes.
`make check` roda a verificação completa, exigida em toda mudança.

| Workflow | Disparo | O que faz |
|---|---|---|
| `check.yml` | Pull requests, e dentro de `cd.yml` | Lint, tipos, testes, build, teste do `make run` e smoke test da imagem Docker |
| `cd.yml` | Push na `main` e tags `v*` | Roda `check.yml` e publica `ghcr.io/<owner>/cedula` (`latest` na `main`, `sha-<7>`, e `X.Y.Z` / `X.Y` em tags `v*`) usando apenas `GITHUB_TOKEN` |

| Documento | Conteúdo |
|---|---|
| [AGENTS.md](AGENTS.md) | Regras de trabalho e mapa do código |
| [RESUMO.md](RESUMO.md) | Especificação |
| [ROADMAP.md](ROADMAP.md) | Ordem do trabalho e decisões de produto |
| [docs/decisions.md](docs/decisions.md) | Decisões técnicas e seus motivos |

## Licença

[MIT](LICENSE): você pode usar, modificar e distribuir, mantendo o aviso de autoria.
