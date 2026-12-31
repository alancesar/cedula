<picture>
  <source media="(prefers-color-scheme: dark)" srcset="docs/brand/icon.svg">
  <img src="docs/brand/icon-light.svg" alt="" width="96" height="96">
</picture>

# Cédula

Aplicação local que mostra para onde foi o dinheiro do cartão de crédito. Todo
mês você envia a fatura fechada do Nubank, em OFX, categoriza os lançamentos e vê
a análise. Tudo roda e fica guardado no seu computador: não há conta nem senha.

![Tela de Análise: o total do mês desenhado como uma cédula, os gastos por categoria, a evolução mês a mês e os maiores estabelecimentos](docs/brand/analise.png)

![Tela do Extrato: os lançamentos da fatura, com categoria e tags](docs/brand/extrato.png)

As imagens usam dados inventados. Este é um projeto independente, sem vínculo com
o Nubank.

## Requisitos

- Git e make
- [uv](https://docs.astral.sh/uv/) 0.13 ou mais recente (ele baixa o Python 3.14, se faltar)
- [Node.js](https://nodejs.org/) 24.15 ou mais recente

Testado no macOS 27 (Apple Silicon), com uv 0.13.5 e Node 24.22. A verificação
automática do projeto roda no Ubuntu. O Windows não foi testado.

## Instalar

Precisa de internet, para baixar as dependências.

```sh
git clone https://github.com/alancesar/cedula.git
cd cedula
make install
```

## Rodar

```sh
make run
```

O comando compila a página, cria ou atualiza o banco de dados e inicia o
servidor. Quando aparecer "Cédula pronta", abra <http://127.0.0.1:8000>. Deixe o
terminal aberto enquanto usa; Ctrl+C encerra.

Só este computador acessa a aplicação. Se a porta 8000 já estiver em uso, o
comando avisa e não inicia: feche o outro programa, ou a outra Cédula, e tente de
novo.

## Primeiro uso

1. Tenha o arquivo da fatura **fechada**, em OFX.
2. Em **Enviar fatura**, escolha o arquivo, confira o mês sugerido e importe.
3. No **Extrato**, dê uma categoria a cada lançamento e, se quiser, tags. Nas
   próximas faturas, os estabelecimentos já categorizados vêm preenchidos.
4. Na **Análise**, veja o mês por categoria, a evolução e os maiores
   estabelecimentos.

Em **Categorias** você cria, renomeia e remove categorias.

O total soma tudo o que foi gasto na fatura. Se você pagou uma parte antes do
fechamento, ele fica maior que o do aplicativo do banco, que já desconta esse
pagamento.

## Seus dados

Tudo fica em um arquivo, `data/cedula.db`, que o Git ignora. A aplicação não
envia seus dados para lugar nenhum. O arquivo não é cifrado: quem tem acesso à sua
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

## Desenvolvimento

`make dev` inicia a API e a página com recarga automática, em
<http://127.0.0.1:5173>. Ele não atualiza o banco: rode `make migrate` antes.
`make check` roda a verificação completa, exigida em toda mudança.

- [AGENTS.md](AGENTS.md): regras de trabalho e mapa do código
- [RESUMO.md](RESUMO.md): especificação
- [ROADMAP.md](ROADMAP.md): ordem do trabalho e decisões de produto
- [docs/decisions.md](docs/decisions.md): decisões técnicas e seus motivos

## Licença

[MIT](LICENSE): você pode usar, modificar e distribuir, mantendo o aviso de autoria.
