import pytest
from fastapi.testclient import TestClient

from app.main import app, create_app


@pytest.mark.parametrize(
    "host", ["127.0.0.1:8000", "localhost:8000", "127.0.0.1:5173", "localhost"]
)
def test_health_returns_ok(host: str):
    response = TestClient(app, f"http://{host}").get("/api/health")

    assert response.status_code == 200
    assert response.json() == {"status": "ok"}


@pytest.mark.parametrize(
    "host", ["example.com", "localhost.example.com", "127.0.0.1.example.com:8000", ""]
)
def test_other_hosts_are_refused(host: str):
    """DNS rebinding makes another website's name resolve to this computer."""
    client = TestClient(app, "http://127.0.0.1:8000")

    response = client.get("/api/health", headers={"Host": host})

    assert response.status_code == 400


def test_configured_hosts_are_allowed_alongside_local_ones(
    monkeypatch: pytest.MonkeyPatch,
):
    monkeypatch.setenv(
        "CEDULA_ALLOWED_HOSTS", " cedula.example.com , , Finance.Example.ORG "
    )
    configured = create_app()
    client = TestClient(configured, "http://127.0.0.1:8000")

    for host in (
        "127.0.0.1:8000",
        "localhost",
        "cedula.example.com",
        "cedula.example.com:443",
        "finance.example.org",
    ):
        assert client.get("/api/health", headers={"Host": host}).status_code == 200

    for refused in ("other.example.com", "sub.cedula.example.com", ""):
        assert client.get("/api/health", headers={"Host": refused}).status_code == 400


@pytest.mark.parametrize(
    "value",
    [
        "*",
        "*.example.com",
        "https://cedula.example.com",
        "cedula.example.com:8000",
        "cedula.example.com/path",
        "bad host",
    ],
)
def test_invalid_configured_hosts_are_rejected(
    monkeypatch: pytest.MonkeyPatch, value: str
):
    monkeypatch.setenv("CEDULA_ALLOWED_HOSTS", value)

    with pytest.raises(ValueError, match="CEDULA_ALLOWED_HOSTS"):
        create_app()
