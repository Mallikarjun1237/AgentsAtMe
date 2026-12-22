from __future__ import annotations

from collections.abc import AsyncGenerator
from sqlalchemy import event, text
from sqlalchemy.ext.asyncio import AsyncEngine, AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.orm import DeclarativeBase

from app.config import settings


class Base(DeclarativeBase):
    pass


def build_engine(database_url: str | None = None) -> AsyncEngine:
    url = database_url or settings.resolved_database_url
    connect_args = (
        {"check_same_thread": False, "timeout": 30.0} if url.startswith("sqlite") else {}
    )
    engine = create_async_engine(url, echo=False, future=True, connect_args=connect_args)

    if url.startswith("sqlite"):
        @event.listens_for(engine.sync_engine, "connect")
        def _set_sqlite_pragmas(dbapi_connection, _connection_record) -> None:
            cursor = dbapi_connection.cursor()
            cursor.execute("PRAGMA journal_mode=WAL;")
            cursor.execute("PRAGMA synchronous=NORMAL;")
            cursor.execute("PRAGMA busy_timeout=30000;")
            cursor.execute("PRAGMA foreign_keys=ON;")
            cursor.close()

    return engine


engine = build_engine()
AsyncSessionLocal = async_sessionmaker(engine, expire_on_commit=False, class_=AsyncSession)


async def init_db(target_engine: AsyncEngine | None = None) -> None:
    eng = target_engine or engine
    from app import models  # noqa: F401

    async with eng.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)
        if str(eng.url).startswith("sqlite"):
            cols_res = await conn.execute(text("PRAGMA table_info(worker_nodes)"))
            existing_cols = {row[1] for row in cols_res.fetchall()}
            if "benchmark_tok_s" not in existing_cols:
                await conn.execute(text("ALTER TABLE worker_nodes ADD COLUMN benchmark_tok_s FLOAT DEFAULT 0.0"))
            if "tasks_completed" not in existing_cols:
                await conn.execute(text("ALTER TABLE worker_nodes ADD COLUMN tasks_completed INTEGER DEFAULT 0"))
            otp_cols_res = await conn.execute(text("PRAGMA table_info(email_otp_challenges)"))
            existing_otp_cols = {row[1] for row in otp_cols_res.fetchall()}
            if "purpose" not in existing_otp_cols:
                await conn.execute(
                    text("ALTER TABLE email_otp_challenges ADD COLUMN purpose VARCHAR(40) DEFAULT 'register'")
                )


async def get_db() -> AsyncGenerator[AsyncSession, None]:
    async with AsyncSessionLocal() as session:
        yield session
