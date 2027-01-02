# Cédula

Local web app that shows where the credit card money went. Every month the user
exports the closed Nubank statement as OFX, uploads it, categorizes the
transactions and analyzes them. FastAPI + SQLite backend, React frontend. By
default one user and no login; with Pocket ID (OIDC) configured, each person signs
in and only reaches their own data.

## Commands

| Command | Does |
|---|---|
| `make install` | Installs both sides from the lockfiles (uv, Node 24.15+) |
| `make run` | Builds the page, migrates the database and serves both on 127.0.0.1:8000 |
| `make dev` | API on 127.0.0.1:8000 and page on 127.0.0.1:5173 |
| `make migrate` | Creates or updates the database |
| `make adopt NAME=ana` | Gives the data of the app without a login to an account |
| `make check` | Lint, type check, tests and build: the gate for every change |

## Working contract

- **Contract first.** Before a non-trivial change, state `goal`, `constraints`,
  `non_goals` and `done_when`.
- **Failing test first.** Show the test failing on the current code, then fix it.
- **Evidence, not self-report.** "Done" comes with the output of `make check`.
- **Stop honestly.** Same failure twice, or 3 failed attempts: stop and report
  `EXPECTED` vs `SAW` and what was tried.
- **Memory.** Keep long-task state in `PROGRESS.md` (gitignored, never commit it).
  Private context (the design file, reference figures, history of decisions) lives
  outside the repository. `CLAUDE.local.md`, also gitignored, says where. If it is
  missing, ask the user instead of guessing.

## Rules

- **Real statements are private.** Never open, search for, copy or commit `.ofx`
  files or the contents of `data/cedula.db`. Tests use invented data, built
  in memory. If the real file must settle a question, give the user a command
  that prints only counts or masked text. This includes `ROADMAP.md` item 16.
  - Exception, approved by the user: the statement in `data/` may be passed to the
    app itself, on a temporary database, by a command that prints only counts,
    totals and the situation. Never print, log or screenshot descriptions,
    merchants or single amounts. Automated tests never use it.
- **Nothing private in the repository**, including commits and pull requests: no
  real amounts, counts or periods, and no links to private projects. Examples and
  tests use invented values. Private facts go to the project memory.
- **Tests never touch the real database.** `backend/tests/conftest.py` points
  every test to a temporary one.
- **Every query has a user.** Open the database with `UserSession`, never with
  `Session`. A new table of the user's data inherits `Owned` and goes into
  `tests/test_users.py`. `AccountSession` has no filter: only signing in and linking
  open it.
- **Every address of the API needs a login**, when there is one. `LoginGate` refuses
  whatever is not in its short list of public paths.
- **Dependencies need the user's approval**, including dev dependencies. Decision
  D4 in `ROADMAP.md` lists the approved ones.
- **Checks only get stricter.** Do not delete, skip or loosen tests, lint rules
  or warnings to get to green.
- **Do not guess about money.** An ambiguous line stays unlinked or is rejected
  with a clear message; it is never silently dropped or changed.
- **Language.** English: code, comments, commits, pull requests, this file and
  `docs/`. Brazilian Portuguese: text shown to the user, `RESUMO.md`, `ROADMAP.md`.
- **Commits.** Conventional Commits, with the reason in the body.

## Gates

| Undo cost | Examples | Gate |
|---|---|---|
| One click | Docs, tests, isolated fixes | Green `make check` |
| Cleanup | Import rules, API, shared code, screens | Green `make check` + `reviewer` in a separate context |
| None | Migrations, deleting data, rewriting pushed history | The user's explicit approval first |

The user merges every pull request.

## Map

| Path | Holds |
|---|---|
| `README.md` | How to install and use it, for the user |
| `RESUMO.md` | The specification. It changes only with the user's approval |
| `ROADMAP.md` | Order of work, acceptance criteria, design tokens, decisions D1 to D4 |
| `docs/decisions.md` | Technical decisions and why. Read before structural changes |
| `docs/brand/`, `docs/screens/` | Icon, light and dark, and social preview; the README's screenshots, always with invented data. The page's own icon is `frontend/public/favicon.svg` |
| `backend/app/ofx.py` | Reads the OFX file into raw transactions |
| `backend/app/interpretation.py` | Type, merchant, installment and IOF links |
| `backend/app/importing.py` | Imports and replaces statements |
| `backend/app/listing.py`, `editing.py`, `refs.py`, `tags.py` | Lists and edits transactions |
| `backend/app/analysis.py`, `analytics.py` | Calculates the single-month summary and multi-month period analytics |
| `backend/app/categories.py`, `names.py` | Manages categories; the rules for tag and category names |
| `backend/app/session.py` | Who is using the app, and whether they still get the welcome |
| `backend/app/auth_config.py`, `oidc.py`, `auth.py` | The login: its variables, what is asked of Pocket ID, the routes and the gate |
| `backend/app/agent_auth.py` | Checks the token that an agent sends to `/mcp`, with the login |
| `backend/app/linking.py`, `adopt.py` | Gives what the app without a login holds to an account |
| `backend/app/mcp_server.py`, `spending.py` | The tools for agents, at `/mcp`, and the totals of a period |
| `backend/app/serve.py` | Serves the built page with the API, for `make run` |
| `backend/app/database.py`, `users.py` | Sessions that only reach one user's rows (T112); what a new user starts with, and who is signed in |
| `backend/app/models.py`, `backend/migrations/` | Database schema |
| `frontend/src/` | React app; generated shadcn/ui components in `components/ui/` |
| `.agents/` | Skills and subagents, symlinked into `.claude/` |
