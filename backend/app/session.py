"""Who is using the app, and whether they still get the welcome."""

from typing import Literal, Self

from fastapi import APIRouter
from pydantic import BaseModel, ConfigDict, model_validator
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from app.database import SessionDep, UserDep
from app.errors import ApiError
from app.models import User
from app.names import MAX_NAME_LENGTH, clean_name

router = APIRouter(prefix="/api/session")


class SessionView(BaseModel):
    # Without a login there is only the local user.
    mode: Literal["local"]
    name: str | None
    # In Pocket ID. It only helps to recognize the person, if there is ever a login.
    username: str | None
    is_onboarded: bool


class SessionEdit(BaseModel):
    """Only the fields that come are changed. An empty text is no answer."""

    model_config = ConfigDict(extra="forbid")

    name: str | None = None
    username: str | None = None
    # The welcome does not come back.
    is_onboarded: Literal[True] = True

    @model_validator(mode="after")
    def _has_a_field(self) -> Self:
        if not self.model_fields_set:
            raise ValueError
        return self


@router.get("")
def read_session(session: SessionDep, user_id: UserDep) -> SessionView:
    with session.begin():
        return _view(session, user_id)


# Never POST, for the same reason as the edits in transactions.py.
@router.patch("")
def update_session(
    edit: SessionEdit, session: SessionDep, user_id: UserDep
) -> SessionView:
    values: dict[str, str | bool | None] = {}
    if "name" in edit.model_fields_set:
        values["name"] = _clean_name(edit.name)
    if "username" in edit.model_fields_set:
        values["username"] = _clean_username(edit.username)
    if "is_onboarded" in edit.model_fields_set:
        values["is_onboarded"] = edit.is_onboarded
    with session.begin():
        session.execute(
            # UserSession does not filter the users.
            update(User).where(User.id == user_id).values(values),
            execution_options={"synchronize_session": False},
        )
        return _view(session, user_id)


def _view(session: Session, user_id: int) -> SessionView:
    user = session.scalars(select(User).where(User.id == user_id)).one()
    return SessionView(
        mode="local",
        name=user.name,
        username=user.username,
        is_onboarded=user.is_onboarded,
    )


def _clean_name(text: str | None) -> str | None:
    if text is None or not text.strip():
        return None
    name = clean_name(text)
    if name is None:
        raise ApiError(
            422,
            "invalid_name",
            f"O nome deve ter até {MAX_NAME_LENGTH} caracteres, "
            "sem caracteres invisíveis.",
        )
    return name


def _clean_username(text: str | None) -> str | None:
    if text is None or not text.strip():
        return None
    # Pocket ID has the same limit.
    name = clean_name(text)
    if name is None or " " in name:
        raise ApiError(
            422,
            "invalid_username",
            f"O usuário deve ter até {MAX_NAME_LENGTH} caracteres, sem espaços.",
        )
    return name
