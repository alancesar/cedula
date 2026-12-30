import pytest
from fastapi.testclient import TestClient

from app.main import app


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
