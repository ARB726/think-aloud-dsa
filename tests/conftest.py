import pytest
from fastapi.testclient import TestClient

from server.app import create_app
from server.auth import Auth
from server.store import Store


class FixtureRunner:
    def run(self, code):
        return {"results": [{"passed": True, "actual": 3, "expected": 3}], "error": None}


@pytest.fixture
def client(tmp_path):
    store = Store(f"sqlite:///{tmp_path / 'drafts.db'}")
    with TestClient(create_app(store, Auth(demo=True), FixtureRunner())) as client:
        yield client


def login(client, email="alex@example.test"):
    result = client.post("/api/auth/login", json={"email": email, "password": "practice-local"})
    assert result.status_code == 200
    return {"Authorization": "Bearer " + result.json()["access_token"]}
