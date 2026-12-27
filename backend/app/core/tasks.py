"""Fire-and-forget background tasks that keep a strong reference and log failures."""

from __future__ import annotations

import asyncio
import logging
from collections.abc import Coroutine
from typing import Any

logger = logging.getLogger(__name__)

_background: set[asyncio.Task[Any]] = set()


def _done(task: asyncio.Task[Any]) -> None:
    _background.discard(task)
    if task.cancelled():
        return
    exc = task.exception()
    if exc is not None:
        logger.error("Background task %s failed: %r", task.get_name(), exc)


def spawn(coro: Coroutine[Any, Any, Any], name: str) -> asyncio.Task[Any]:
    task = asyncio.create_task(coro, name=name)
    _background.add(task)
    task.add_done_callback(_done)
    return task


async def drain(timeout: float = 5.0) -> None:
    """Wait for outstanding background tasks (used on shutdown and in tests)."""
    if _background:
        await asyncio.wait(list(_background), timeout=timeout)
