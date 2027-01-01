"""`make adopt`: gives the data of the app without a login to an account.

For who did not give their Pocket ID username before, or gave a wrong one. It follows
the same rules as the page, except for the username: who has the server decides.
"""

import sys

from sqlalchemy import Engine, func, select
from sqlalchemy.exc import OperationalError

from app.auth_config import auth_config
from app.database import AccountSession, create_db_engine, database_url
from app.errors import ApiError, known_database_error
from app.linking import link_local_data, refusal_to_link
from app.models import LOCAL_USER_ID, Statement, User


def main(arguments: list[str]) -> int:
    username = arguments[0].strip() if len(arguments) == 1 else ""
    if not username:
        return _refuse("Informe o usuário do Pocket ID: make adopt NAME=ana")
    try:
        config = auth_config()
    except ValueError:
        config = None
    if config is None:
        return _refuse(
            "Rode com as mesmas variáveis do login do servidor: é com elas que se sabe "
            "quais contas ainda podem entrar."
        )
    engine = create_db_engine(database_url())
    try:
        return _adopt(engine, username, config.issuer)
    except ApiError as error:
        return _refuse(error.detail)
    except OperationalError as error:
        known = known_database_error(error.orig)
        if known is None:
            raise
        return _refuse(known.detail)
    finally:
        engine.dispose()


def _adopt(engine: Engine, username: str, issuer: str) -> int:
    with AccountSession(engine) as session, session.begin():
        accounts = [
            user
            for user in session.scalars(
                # An account of another provider could never open the data again.
                select(User).where(User.id != LOCAL_USER_ID, User.issuer == issuer)
            )
            if user.username and user.username.casefold() == username.casefold()
        ]
        if not accounts:
            return _refuse(
                f"{username} ainda não entrou na Cédula. Entre uma vez pela página e "
                "tente de novo."
            )
        if len(accounts) > 1:
            return _refuse(f"Há mais de uma conta com o usuário {username}.")
        [account] = accounts
        user_id, label = account.id, account.name or account.username
        refusal = refusal_to_link(session, user_id, needs_username=False)
        if refusal is not None:
            raise refusal
        count = session.scalar(
            select(func.count()).where(Statement.user_id == LOCAL_USER_ID)
        )
    statements = "1 fatura" if count == 1 else f"{count} faturas"
    print(
        f"Os dados guardados sem login ({statements}) passarão a ser de {label} "
        f"({username}). Isto não pode ser desfeito."
    )
    print('Digite "sim" para continuar: ', end="", flush=True)
    if sys.stdin.readline().strip().casefold() != "sim":
        return _refuse("Nada foi alterado.")
    link_local_data(engine, user_id, needs_username=False)
    print("Pronto. Recarregue a página.")
    return 0


def _refuse(text: str) -> int:
    print(text, file=sys.stderr)
    return 1


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
