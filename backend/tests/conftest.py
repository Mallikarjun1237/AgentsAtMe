from __future__ import annotations

import os
from pathlib import Path
import pytest
from httpx import ASGITransport, AsyncClient


@pytest.fixture
async def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    data_dir = tmp_path / "data"
    data_dir.mkdir(parents=True, exist_ok=True)
    db_file = data_dir / "test.db"

    from app import config, db as db_mod
    from sqlalchemy.ext.asyncio import async_sessionmaker

    monkeypatch.setattr(config.settings, "data_dir", data_dir)
    monkeypatch.setattr(config.settings, "database_url", f"sqlite+aiosqlite:///{db_file.as_posix()}")
    monkeypatch.setattr(config.settings, "secret_key", "test-secret-key-for-pytest-only-1234567890")
    monkeypatch.setattr(config.settings, "ollama_base_url", "http://127.0.0.1:19999")  # offline fallback in tests
    monkeypatch.setattr(config.settings, "otp_dev_fallback", True)
    monkeypatch.setattr(config.settings, "smtp_username", "")
    monkeypatch.setattr(config.settings, "smtp_password", "")

    test_engine = db_mod.build_engine(f"sqlite+aiosqlite:///{db_file.as_posix()}")
    monkeypatch.setattr(db_mod, "engine", test_engine)
    monkeypatch.setattr(db_mod, "AsyncSessionLocal", async_sessionmaker(test_engine, expire_on_commit=False))

    await db_mod.init_db(test_engine)

    from app.main import app

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://testserver") as ac:
        yield ac

    await test_engine.dispose()
