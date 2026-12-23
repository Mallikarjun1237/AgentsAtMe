from __future__ import annotations

import asyncio
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from app import db as db_mod
from app.config import settings
from app.db import init_db
from app.routers import auth_legal, cluster, connectors, governance, infra, it_portal, knowledge, owner, runtime, studio
from app.services.cluster_service import sweep_all_orgs_once


async def _background_cluster_sweeper() -> None:
    while True:
        try:
            await asyncio.sleep(10)
            async with db_mod.AsyncSessionLocal() as session:
                await sweep_all_orgs_once(session)
        except asyncio.CancelledError:
            break
        except Exception:
            # Never crash the background sweeper loop on transient DB locks
            pass


@asynccontextmanager
async def lifespan(_app: FastAPI):
    await init_db()
    sweeper_task = asyncio.create_task(_background_cluster_sweeper())
    try:
        yield
    finally:
        sweeper_task.cancel()
        await asyncio.gather(sweeper_task, return_exceptions=True)


app = FastAPI(
    title=settings.app_name,
    version=settings.app_version,
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(auth_legal.router)
app.include_router(cluster.router)
app.include_router(connectors.router)
app.include_router(knowledge.router)
app.include_router(studio.router)
app.include_router(runtime.router)
app.include_router(governance.router)
app.include_router(it_portal.router)
app.include_router(infra.router)
app.include_router(owner.router)


@app.get("/api/health")
async def health():
    return {
        "status": "ok",
        "service": settings.app_name,
        "version": settings.app_version,
        "airgap_mode": settings.airgap_mode,
    }


frontend_dist = Path(__file__).resolve().parents[2] / "frontend" / "dist"
if frontend_dist.exists():
    assets_dir = frontend_dist / "assets"
    if assets_dir.exists():
        app.mount("/assets", StaticFiles(directory=str(assets_dir)), name="assets")

    def _portal_html(filename: str) -> FileResponse:
        target = frontend_dist / filename
        if target.exists():
            return FileResponse(str(target))
        return FileResponse(str(frontend_dist / "index.html"))

    @app.get("/it")
    @app.get("/it/{subpath:path}")
    async def serve_it_portal(subpath: str = ""):
        return _portal_html("it.html")

    @app.get("/admin")
    @app.get("/admin/{subpath:path}")
    async def serve_admin_portal(subpath: str = ""):
        return _portal_html("admin.html")

    @app.get("/owner")
    @app.get("/owner/{subpath:path}")
    async def serve_owner_portal(subpath: str = ""):
        return _portal_html("owner.html")

    @app.get("/{full_path:path}")
    async def serve_spa(full_path: str):
        if full_path == "api" or full_path.startswith("api/"):
            raise HTTPException(status_code=404, detail="API route not found")
        candidate = frontend_dist / full_path
        if full_path and candidate.exists() and candidate.is_file():
            return FileResponse(str(candidate))
        return FileResponse(str(frontend_dist / "index.html"))
