from fastapi.testclient import TestClient

from server.app import create_app
from server.auth import Auth
from server.store import Store
from tests.conftest import FixtureRunner


def test_next_assets_are_served_without_shadowing_authenticated_routes(tmp_path, monkeypatch):
    assets = tmp_path / "dist" / "_next" / "static"
    assets.mkdir(parents=True)
    (tmp_path / "dist" / "index.html").write_text("<html>Interview studio</html>")
    (assets / "app.js").write_text("console.log('workspace');")
    (tmp_path / ".env").write_text("synthetic-private-setting")
    monkeypatch.chdir(tmp_path)
    store = Store(f"sqlite:///{tmp_path / 'attempts.db'}")
    with TestClient(create_app(store, Auth(demo=True), FixtureRunner())) as client:
        assert client.get("/").status_code == 200
        assert client.get("/_next/static/app.js").text == "console.log('workspace');"
        assert client.get("/api/attempts").status_code == 401
        assert client.get("/api/not-a-route").status_code == 404
        assert client.get("/_next/static/%2e%2e/%2e%2e/%2e%2e/.env").status_code == 404
