"""What must hold in any answer of the analysis, whatever the data and the filters.

`conftest.py` runs it on every answer that a test gets.
"""

from decimal import ROUND_HALF_UP, Decimal

ANALYSIS = "/api/analysis"


def rounded(numerator: int, divisor: int) -> int:
    # Decimal's "half up" goes away from zero, also below it.
    exact = Decimal(numerator) / Decimal(divisor)
    return int(exact.quantize(Decimal(1), ROUND_HALF_UP))


def percent(part: int, whole: int) -> int | None:
    return rounded(part * 100, whole) if whole > 0 else None


def check_analysis(answer: dict) -> None:
    total = answer["total_cents"]
    parts = [*answer["categories"], answer["uncategorized"]]
    if answer["adjustments"] is not None:
        parts.append(answer["adjustments"])

    assert sum(part["total_cents"] for part in parts) == total
    for part in parts:
        assert part["percent"] == percent(part["total_cents"], total), part

    months = {each["month"]: each["total_cents"] for each in answer["months"]}
    assert list(months) == sorted(months)
    assert len(months) == len(answer["months"]) <= 6
    if answer["statement"] is None:
        assert (months, total, answer["average_cents"]) == ({}, 0, None)
    else:
        assert months[answer["statement"]["month"]] == total
        assert answer["average_cents"] == rounded(sum(months.values()), len(months))

    comparison = answer["comparison"]
    if comparison is not None:
        previous, difference = comparison["total_cents"], comparison["difference_cents"]
        assert previous + difference == total
        assert comparison["percent"] == percent(difference, previous)
        assert months.get(comparison["month"], previous) == previous
