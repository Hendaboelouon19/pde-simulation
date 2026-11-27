"""Local API for running the supplied PDE solver and publishing validated exports."""
from __future__ import annotations

import asyncio
from contextlib import asynccontextmanager
import hashlib
import json
import math
import multiprocessing as mp
import os
from pathlib import Path, PurePosixPath
import queue
import shutil
import sqlite3
import uuid

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse

from pde_solver import BASELINE, FIXED, RANGES
from visualization_export import FORMAT_VERSION, export_run, snapshot_schedule

ROOT = Path(__file__).resolve().parent
RESULTS_ROOT = ROOT / "results"
DATABASE_PATH = ROOT / "api_jobs.sqlite3"
QUEUE_CAPACITY = 3
MAX_OUTSTANDING = QUEUE_CAPACITY + 1
INPUT_KEYS = tuple(BASELINE)
DISPLAY_GRID = {"nr": 112, "nz": 160}
SOLVER_SETTINGS = {"h": 0.20, "dt": 0.025, "block_days": 120.0, "max_days": 480.0}


def validate_request_inputs(value: object) -> dict[str, float]:
    if not isinstance(value, dict):
        raise ValueError("Request body must be an object containing exactly the six solver inputs")
    if set(value) != set(INPUT_KEYS):
        missing = sorted(set(INPUT_KEYS) - set(value))
        extra = sorted(set(value) - set(INPUT_KEYS))
        raise ValueError(f"Inputs must be exactly {', '.join(INPUT_KEYS)}; missing={missing}, extra={extra}")
    result: dict[str, float] = {}
    for key in INPUT_KEYS:
        item = value[key]
        if isinstance(item, bool) or not isinstance(item, (int, float)):
            raise ValueError(f"{key} must be a finite JSON number")
        number = float(item)
        bounds = RANGES[key]
        if not math.isfinite(number):
            raise ValueError(f"{key} must be finite")
        if number < bounds["lo"] or number > bounds["hi"]:
            raise ValueError(f"{key} must be within [{bounds['lo']}, {bounds['hi']}] {RANGES[key]['scale']}")
        result[key] = number
    return result


def source_fingerprint() -> str:
    digest = hashlib.sha256()
    for name in ("pde_solver.py", "visualization_export.py"):
        digest.update((ROOT / name).read_bytes())
    return digest.hexdigest()


def cache_key(params: dict[str, float]) -> str:
    payload = {
        "inputs": params,
        "fixed_parameters": FIXED,
        "numerics": SOLVER_SETTINGS,
        "snapshot_times_days": snapshot_schedule(SOLVER_SETTINGS["dt"], SOLVER_SETTINGS["max_days"]).tolist(),
        "display_grid": DISPLAY_GRID,
        "export_format": FORMAT_VERSION,
        "source_fingerprint": source_fingerprint(),
    }
    encoded = json.dumps(payload, sort_keys=True, separators=(",", ":"), allow_nan=False).encode()
    return hashlib.sha256(encoded).hexdigest()


def connect_db() -> sqlite3.Connection:
    connection = sqlite3.connect(DATABASE_PATH, timeout=10)
    connection.row_factory = sqlite3.Row
    return connection


def initialize_db() -> None:
    RESULTS_ROOT.mkdir(parents=True, exist_ok=True)
    with connect_db() as connection:
        connection.execute("""CREATE TABLE IF NOT EXISTS jobs (
            job_id TEXT PRIMARY KEY,
            cache_key TEXT NOT NULL,
            inputs_json TEXT NOT NULL,
            status TEXT NOT NULL,
            manifest_url TEXT,
            error TEXT,
            created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
            updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
        )""")
        connection.execute("CREATE INDEX IF NOT EXISTS jobs_cache_status ON jobs(cache_key, status)")
        connection.execute("""UPDATE jobs SET status='failed', error='Interrupted by API restart before completion',
            updated_at=CURRENT_TIMESTAMP WHERE status IN ('queued', 'running')""")


def worker_main(task_queue: mp.Queue, event_queue: mp.Queue, results_root: str) -> None:
    result_root = Path(results_root)
    while True:
        task = task_queue.get()
        if task is None:
            return
        job_id, params = task
        temporary = result_root / f".{job_id}.pending"
        published = result_root / job_id
        event_queue.put((job_id, "running", None, None))
        try:
            shutil.rmtree(temporary, ignore_errors=True)
            export_run(params, output_dir=temporary, nr=DISPLAY_GRID["nr"], nz=DISPLAY_GRID["nz"], settings=SOLVER_SETTINGS)
            if not (temporary / "manifest.json").is_file() or not (temporary / "array_validation.json").is_file():
                raise RuntimeError("Export validation did not produce its validation report")
            if published.exists():
                raise RuntimeError("Result directory already exists")
            os.replace(temporary, published)
            event_queue.put((job_id, "completed", f"/results/{job_id}/manifest.json", None))
        except BaseException as error:
            shutil.rmtree(temporary, ignore_errors=True)
            event_queue.put((job_id, "failed", None, f"{type(error).__name__}: {error}"))


def record_worker_event(event: tuple[str, str, str | None, str | None]) -> None:
    job_id, status, manifest_url, error = event
    with connect_db() as connection:
        connection.execute("""UPDATE jobs SET status=?, manifest_url=?, error=?, updated_at=CURRENT_TIMESTAMP
            WHERE job_id=?""", (status, manifest_url, error, job_id))


async def monitor_worker(app: FastAPI) -> None:
    while not app.state.stop_monitor:
        try:
            event = await asyncio.to_thread(app.state.events.get, True, 0.25)
            record_worker_event(event)
        except queue.Empty:
            pass
        if not app.state.worker.is_alive():
            with connect_db() as connection:
                connection.execute("""UPDATE jobs SET status='failed', error='Solver worker stopped unexpectedly',
                    updated_at=CURRENT_TIMESTAMP WHERE status IN ('queued', 'running')""")
            break


@asynccontextmanager
async def lifespan(app: FastAPI):
    initialize_db()
    context = mp.get_context("spawn")
    app.state.tasks = context.Queue(maxsize=QUEUE_CAPACITY)
    app.state.events = context.Queue()
    app.state.worker = context.Process(
        target=worker_main,
        args=(app.state.tasks, app.state.events, str(RESULTS_ROOT)),
        name="eye-pde-solver-worker",
        daemon=True,
    )
    app.state.worker.start()
    app.state.stop_monitor = False
    app.state.monitor = asyncio.create_task(monitor_worker(app))
    app.state.submit_lock = asyncio.Lock()
    try:
        yield
    finally:
        app.state.stop_monitor = True
        app.state.monitor.cancel()
        await asyncio.gather(app.state.monitor, return_exceptions=True)
        if app.state.worker.is_alive():
            app.state.worker.terminate()
            app.state.worker.join(timeout=3)
        app.state.tasks.close()
        app.state.events.close()


app = FastAPI(title="Eye Drug Diffusion Lab Solver", lifespan=lifespan)


@app.post("/api/simulations", status_code=202)
async def create_simulation(request: Request) -> dict[str, str]:
    try:
        params = validate_request_inputs(await request.json())
    except (ValueError, json.JSONDecodeError) as error:
        raise HTTPException(status_code=422, detail=str(error)) from error

    key = cache_key(params)
    async with request.app.state.submit_lock:
        with connect_db() as connection:
            reusable = connection.execute("""SELECT job_id FROM jobs WHERE cache_key=?
                AND status IN ('queued', 'running', 'completed') ORDER BY created_at DESC LIMIT 1""", (key,)).fetchone()
            if reusable:
                reused_id = reusable["job_id"]
                status = connection.execute("SELECT status FROM jobs WHERE job_id=?", (reused_id,)).fetchone()["status"]
                if status != "completed" or (RESULTS_ROOT / reused_id / "manifest.json").is_file():
                    return {"job_id": reused_id}

            outstanding = connection.execute("SELECT COUNT(*) AS count FROM jobs WHERE status IN ('queued', 'running')").fetchone()["count"]
            if outstanding >= MAX_OUTSTANDING:
                raise HTTPException(status_code=429, detail="Solver queue is full; retry after a job finishes")
            if not request.app.state.worker.is_alive():
                raise HTTPException(status_code=503, detail="Solver worker is unavailable; restart the local API")

            job_id = uuid.uuid4().hex
            connection.execute("INSERT INTO jobs(job_id, cache_key, inputs_json, status) VALUES (?, ?, ?, 'queued')",
                               (job_id, key, json.dumps(params, sort_keys=True)))
        try:
            request.app.state.tasks.put_nowait((job_id, params))
        except queue.Full as error:
            with connect_db() as connection:
                connection.execute("DELETE FROM jobs WHERE job_id=?", (job_id,))
            raise HTTPException(status_code=429, detail="Solver queue is full; retry after a job finishes") from error
    return {"job_id": job_id}


@app.get("/api/simulations/{job_id}")
async def get_simulation(job_id: str) -> dict[str, object]:
    with connect_db() as connection:
        row = connection.execute("SELECT status, manifest_url, error FROM jobs WHERE job_id=?", (job_id,)).fetchone()
    if row is None:
        raise HTTPException(status_code=404, detail="Simulation job not found")
    result: dict[str, object] = {"job_id": job_id, "status": row["status"]}
    if row["status"] == "completed":
        result["manifest_url"] = row["manifest_url"]
    if row["status"] == "failed":
        result["error"] = row["error"] or "Simulation failed without an error message"
    return result


@app.get("/results/{job_id}/{asset_path:path}")
async def get_result_asset(job_id: str, asset_path: str) -> FileResponse:
    with connect_db() as connection:
        row = connection.execute("SELECT status FROM jobs WHERE job_id=?", (job_id,)).fetchone()
    if row is None or row["status"] != "completed":
        raise HTTPException(status_code=404, detail="Validated result not found")

    relative = PurePosixPath(asset_path)
    if relative.is_absolute() or len(relative.parts) != 1 or any(part in ("", ".", "..") for part in relative.parts):
        raise HTTPException(status_code=404, detail="Result asset not found")
    folder = (RESULTS_ROOT / job_id).resolve()
    try:
        manifest_path = folder / "manifest.json"
        manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
        allowed = {"manifest.json", "array_validation.json", manifest["curves_file"], manifest["boundaries_file"]}
        allowed.update(descriptor["file"] for descriptor in manifest["arrays"].values())
        if asset_path not in allowed:
            raise HTTPException(status_code=404, detail="Result asset not found")
        target = (folder / asset_path).resolve()
        target.relative_to(folder)
    except (OSError, KeyError, ValueError, TypeError) as error:
        raise HTTPException(status_code=404, detail="Result asset not found") from error
    if not target.is_file():
        raise HTTPException(status_code=404, detail="Result asset not found")
    return FileResponse(target)


if __name__ == "__main__":
    import uvicorn

    uvicorn.run("api:app", host="127.0.0.1", port=8000, reload=False)