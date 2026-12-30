from datetime import date

from app.errors import ApiError


def to_month(text: str | None) -> date:
    try:
        return date.fromisoformat(f"{text}-01")
    except ValueError:
        raise ApiError(
            422, "invalid_month", "Informe o mês no formato AAAA-MM."
        ) from None


def month_text(month: date) -> str:
    return month.isoformat()[:7]
