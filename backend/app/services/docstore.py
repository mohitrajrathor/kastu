"""A small document store for the learning features (profiles, practice, review, games ...).

It sits next to ``Repository`` (users / sessions / usage), which stays as it is. Only what the
Firestore free tier handles well is offered: point reads, batched point reads, merged writes,
atomic increments and single-field equality queries (automatic indexes, no composite indexes).
Anything that needs ordering is sorted in Python by the caller.

``merge=True`` deep-merges nested maps like Firestore does. ``increment`` field names may be dotted
paths (``errorsByType.tense``) and create the document when it is missing.
"""

from __future__ import annotations

import asyncio
import copy
import logging
from typing import Any, Protocol

from app.services.storage import OpCounter

logger = logging.getLogger(__name__)

Doc = dict[str, Any]


class DocStore(Protocol):
    name: str
    ops: OpCounter

    async def get(self, collection: str, doc_id: str) -> Doc | None: ...
    async def get_many(self, collection: str, doc_ids: list[str]) -> dict[str, Doc]: ...
    async def set(self, collection: str, doc_id: str, data: Doc, merge: bool = False) -> None: ...
    async def delete(self, collection: str, doc_id: str) -> None: ...
    async def where_eq(
        self, collection: str, field: str, value: Any, limit: int = 200
    ) -> list[tuple[str, Doc]]: ...
    async def increment(
        self,
        collection: str,
        doc_id: str,
        fields: dict[str, int | float],
        extra: Doc | None = None,
    ) -> None: ...


def nest(flat: dict[str, Any]) -> Doc:
    """``{"a.b": 1}`` -> ``{"a": {"b": 1}}``."""
    out: Doc = {}
    for key, value in flat.items():
        node = out
        *parents, leaf = key.split(".")
        for part in parents:
            node = node.setdefault(part, {})
        node[leaf] = value
    return out


def deep_merge(base: Doc, update: Doc) -> Doc:
    for key, value in update.items():
        if isinstance(value, dict) and isinstance(base.get(key), dict):
            deep_merge(base[key], value)
        else:
            base[key] = copy.deepcopy(value)
    return base


def _add(node: Doc, path: list[str], amount: int | float) -> None:
    *parents, leaf = path
    for part in parents:
        child = node.get(part)
        if not isinstance(child, dict):
            child = {}
            node[part] = child
        node = child
    current = node.get(leaf)
    node[leaf] = (
        current if isinstance(current, (int, float)) and not isinstance(current, bool) else 0
    ) + amount


class MemoryDocStore:
    name = "memory"

    def __init__(self, ops: OpCounter | None = None) -> None:
        self.data: dict[str, dict[str, Doc]] = {}
        self.ops = ops or OpCounter()
        self._lock = asyncio.Lock()

    def _col(self, collection: str) -> dict[str, Doc]:
        return self.data.setdefault(collection, {})

    async def get(self, collection: str, doc_id: str) -> Doc | None:
        self.ops.reads += 1
        doc = self._col(collection).get(doc_id)
        return copy.deepcopy(doc) if doc is not None else None

    async def get_many(self, collection: str, doc_ids: list[str]) -> dict[str, Doc]:
        self.ops.reads += len(doc_ids)
        col = self._col(collection)
        return {d: copy.deepcopy(col[d]) for d in doc_ids if d in col}

    async def set(self, collection: str, doc_id: str, data: Doc, merge: bool = False) -> None:
        self.ops.writes += 1
        col = self._col(collection)
        if merge and doc_id in col:
            deep_merge(col[doc_id], data)
        else:
            col[doc_id] = copy.deepcopy(data)

    async def delete(self, collection: str, doc_id: str) -> None:
        self.ops.writes += 1
        self._col(collection).pop(doc_id, None)

    async def where_eq(
        self, collection: str, field: str, value: Any, limit: int = 200
    ) -> list[tuple[str, Doc]]:
        # Firestore returns matches ordered by document id; mirror that.
        hits = [
            (k, copy.deepcopy(v)) for k, v in sorted(self._col(collection).items()) if v.get(field) == value
        ]
        hits = hits[:limit]
        self.ops.reads += max(1, len(hits))
        return hits

    async def increment(
        self, collection: str, doc_id: str, fields: dict[str, int | float], extra: Doc | None = None
    ) -> None:
        self.ops.writes += 1
        async with self._lock:
            doc = self._col(collection).setdefault(doc_id, {})
            for key, amount in fields.items():
                _add(doc, key.split("."), amount)
            if extra:
                deep_merge(doc, extra)


class FirestoreDocStore:
    name = "firestore"

    def __init__(self, client: Any, ops: OpCounter | None = None) -> None:
        self._db = client
        self.ops = ops or OpCounter()

    async def get(self, collection: str, doc_id: str) -> Doc | None:
        self.ops.reads += 1
        snap = await self._db.collection(collection).document(doc_id).get()
        return (snap.to_dict() or {}) if snap.exists else None

    async def get_many(self, collection: str, doc_ids: list[str]) -> dict[str, Doc]:
        if not doc_ids:
            return {}
        col = self._db.collection(collection)
        self.ops.reads += len(doc_ids)  # missing docs are billed too
        out: dict[str, Doc] = {}
        async for snap in self._db.get_all([col.document(d) for d in doc_ids]):
            if snap.exists:
                out[snap.id] = snap.to_dict() or {}
        return out

    async def set(self, collection: str, doc_id: str, data: Doc, merge: bool = False) -> None:
        self.ops.writes += 1
        await self._db.collection(collection).document(doc_id).set(data, merge=merge)

    async def delete(self, collection: str, doc_id: str) -> None:
        self.ops.writes += 1
        await self._db.collection(collection).document(doc_id).delete()

    async def where_eq(
        self, collection: str, field: str, value: Any, limit: int = 200
    ) -> list[tuple[str, Doc]]:
        from google.cloud.firestore_v1.base_query import FieldFilter

        query = self._db.collection(collection).where(filter=FieldFilter(field, "==", value)).limit(limit)
        out: list[tuple[str, Doc]] = []
        async for snap in query.stream():
            out.append((snap.id, snap.to_dict() or {}))
        self.ops.reads += max(1, len(out))
        return out

    async def increment(
        self, collection: str, doc_id: str, fields: dict[str, int | float], extra: Doc | None = None
    ) -> None:
        """ONE write, no read: merge-set with Increment transforms."""
        from google.cloud import firestore

        data = nest({k: firestore.Increment(v) for k, v in fields.items()})
        if extra:
            deep_merge(data, extra)
        self.ops.writes += 1
        await self._db.collection(collection).document(doc_id).set(data, merge=True)


def build_docstore(repo: Any) -> DocStore:
    """Share the repository's Firestore client and op counter when it has one."""
    client = getattr(repo, "_db", None)
    ops = getattr(repo, "ops", None)
    if getattr(repo, "name", "") == "firestore" and client is not None:
        return FirestoreDocStore(client, ops)
    return MemoryDocStore(ops)
