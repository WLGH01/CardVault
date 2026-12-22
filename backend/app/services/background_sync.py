"""Server-side new-card notifications, independent of the CardVault web UI."""
from __future__ import annotations

import asyncio
import json
import logging
from contextlib import asynccontextmanager
from itertools import chain
from pathlib import Path

import httpx
from sqlalchemy import event, select
from sqlalchemy.orm import Session
from watchfiles import Change, awatch

from app.core.config import Settings
from app.db.database import get_session_factory
from app.db.models import Card, SyncCommand, SyncMapping, SyncTarget
from app.services.sync_service import _PULL_BATCH_SIZE, pull_from_target, sync_st_directory

log = logging.getLogger(__name__)


def _target():
    with get_session_factory()() as db:
        return db.execute(
            select(SyncTarget.endpoint_url, SyncTarget.api_key).where(SyncTarget.type == "rphub")
        ).first()


def _pull(settings: Settings, ids: list[str] | None):
    with get_session_factory()(expire_on_commit=False) as db:
        with httpx.Client(timeout=httpx.Timeout(15, connect=3)) as client:
            if ids:
                for start in range(0, len(ids), _PULL_BATCH_SIZE):
                    pull_from_target(db, settings, "rphub", http_client=client,
                                     remote_ids=ids[start:start + _PULL_BATCH_SIZE])
            else:
                pull_from_target(db, settings, "rphub", http_client=client, inventory=ids == [])


async def _listen(url: str, key: str, queue: asyncio.Queue):
    """Subscribe before requesting a snapshot so concurrent imports aren't lost."""
    retry = 10
    async with httpx.AsyncClient(timeout=httpx.Timeout(55, connect=3)) as client:
        while True:
            try:
                async with client.stream("GET", url + "/api/sync/events",
                                         headers={"X-API-Key": key}) as response:
                    if response.status_code in (401, 403, 404, 405) or (
                        response.is_success and "text/event-stream" not in response.headers.get("content-type", "")
                    ):
                        # Retry after an upgrade without holding a response open.
                        await response.aclose()
                        await asyncio.sleep(900)
                        continue
                    response.raise_for_status()
                    queue.put_nowait(None)
                    async for line in response.aiter_lines():
                        if line.startswith("data:"):
                            change = json.loads(line[5:])
                            if change.get("removed"):
                                queue.put_nowait([])
                            added = change.get("added")
                            if isinstance(added, list) and added:
                                queue.put_nowait([x for x in added if isinstance(x, str) and x])
                        elif line.startswith(": keepalive"):
                            retry = 10
            except (httpx.HTTPError, ValueError, AttributeError):
                log.warning("RP-Hub event stream interrupted, retrying in %ss", retry)
            await asyncio.sleep(retry)
            retry = min(300, retry * 2)


async def _run_rphub(settings: Settings, changed: asyncio.Event, queue: asyncio.Queue):
    while True:
        changed.clear()
        listener = None
        try:
            target = await asyncio.to_thread(_target)
            if not target or not target.endpoint_url:
                await changed.wait()
                continue
            while not queue.empty():
                queue.get_nowait()
            listener = asyncio.create_task(_listen(target.endpoint_url, target.api_key, queue))
            # A connection failure must not delay the initial catch-up.
            deadline = asyncio.get_running_loop().time() + 3
            while not changed.is_set():
                remaining = deadline - asyncio.get_running_loop().time()
                try:
                    first = await asyncio.wait_for(queue.get(), max(0, remaining))
                    if changed.is_set():
                        break
                except asyncio.TimeoutError:
                    first = None
                await asyncio.sleep(0.6)
                if changed.is_set():
                    break
                full = first is None
                check_inventory = first == []
                ids = set(first or [])
                while not queue.empty():
                    batch = queue.get_nowait()
                    full |= batch is None
                    check_inventory |= batch == []
                    ids.update(batch or [])
                if full or len(ids) > 100:
                    await asyncio.to_thread(_pull, settings, None)
                    deadline = asyncio.get_running_loop().time() + max(60, settings.rphub_poll_seconds)
                elif check_inventory or ids:
                    await asyncio.to_thread(_pull, settings, [] if check_inventory else sorted(ids))
        except Exception:
            log.exception("RP-Hub background sync failed")
            await asyncio.sleep(30)
        finally:
            if listener:
                listener.cancel()
                await asyncio.gather(listener, return_exceptions=True)


def _import_st_files(settings: Settings, paths: set[Path] | None):
    with get_session_factory()() as db:
        sync_st_directory(db, settings, paths)


async def _watch_st(settings: Settings, folder: Path):
    while True:
        try:
            initial = True
            async for changes in awatch(folder, recursive=False, debounce=800, step=250,
                                        yield_on_timeout=True, rust_timeout=1000):
                # Register the watch before scanning for additions while offline.
                if initial or any(change == Change.deleted for change, _ in changes):
                    await asyncio.to_thread(_import_st_files, settings, None)
                    initial = False
                elif changes:
                    await asyncio.to_thread(_import_st_files, settings, {Path(name) for _, name in changes})
        except Exception:
            log.exception("SillyTavern directory watch failed")
            await asyncio.sleep(60)


@asynccontextmanager
async def background_sync(settings: Settings):
    loop = asyncio.get_running_loop()
    changed = asyncio.Event()
    queue = asyncio.Queue()

    def reload_target():
        if not settings.rphub_poll_seconds:
            return
        changed.set()
        queue.put_nowait(None)

    tasks = []
    if settings.rphub_poll_seconds:
        tasks.append(asyncio.create_task(_run_rphub(settings, changed, queue)))
    if settings.st_characters_dir:
        tasks.append(asyncio.create_task(_watch_st(settings, settings.st_characters_dir)))
    try:
        yield lambda: loop.call_soon_threadsafe(reload_target)
    finally:
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)


@asynccontextmanager
async def card_notifications():
    """Notify connected tabs only after the transaction is visible to readers."""
    loop = asyncio.get_running_loop()
    subscribers: set[asyncio.Event] = set()

    commands: set[asyncio.Event] = set()

    def wake(group):
        for signal in group:
            signal.set()

    def record(db, flush_context):
        if any(isinstance(row, SyncCommand) for row in db.new):
            db.info["notify_commands"] = True
        if (any(isinstance(row, (Card, SyncMapping)) for row in chain(db.new, db.deleted))
                or any(isinstance(row, (SyncMapping, SyncCommand)) and db.is_modified(row)
                       for row in db.dirty)):
            db.info["notify_cards"] = True

    def committed(db):
        if db.info.pop("notify_cards", False):
            loop.call_soon_threadsafe(wake, subscribers)
        if db.info.pop("notify_commands", False):
            loop.call_soon_threadsafe(wake, commands)

    def rollback(db):
        db.info.pop("notify_commands", None)
        db.info.pop("notify_cards", None)

    listeners = [("after_flush", record), ("after_commit", committed), ("after_rollback", rollback)]
    for name, callback in listeners:
        event.listen(Session, name, callback)
    try:
        yield subscribers, commands
    finally:
        for name, callback in listeners:
            event.remove(Session, name, callback)
