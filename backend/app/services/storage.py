"""Persistence behind a small repository interface: in-memory and Firestore implementations.

Firestore layout (Native mode):
  users/{userId}            email, passwordHash, createdAt, lastLoginAt, role
  sessions/{userId_sessionId} userId, sessionId, topic, mode, startedAt, endedAt, durationSeconds, turnCount
  grammar_errors/{auto}     userId, sessionId, timestamp, original, corrected, errorType, explanation
  usage_daily/{YYYY-MM-DD}  flat counters (Increment), m.<slug>.*, topics.<id>.*, errorTypes.*,
                            models.<slug> = {model, kind}, activeUsers (ArrayUnion), date, updatedAt

Every repository counts the document reads/writes it performs (``ops``) so the admin dashboard can
estimate Firestore cost.
"""

from __future__ import annotations

import asyncio
import logging
import math
import uuid
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any, Protocol

from pydantic import BaseModel

from app.core.config import Settings
from app.services.llm import GrammarCorrection
from app.services.usage import DayUsage

logger = logging.getLogger(__name__)

DEV_USER_ID = "dev-user-00000000-0000-0000-0000-000000000000"


def now_iso() -> str:
    return datetime.now(UTC).isoformat()


class EmailAlreadyExists(Exception):
    pass


ROLES = ("user", "admin", "developer")


def normalize_role(role: str | None) -> str:
    """Public role name; legacy "learner" (and anything unknown) is a plain "user"."""
    return role if role in ROLES else "user"


@dataclass
class OpCounter:
    """Document reads/writes performed by this process (billing units, approximately)."""

    reads: int = 0
    writes: int = 0


class User(BaseModel):
    userId: str
    email: str
    passwordHash: str
    createdAt: str
    lastLoginAt: str
    role: str = "user"


class Repository(Protocol):
    name: str
    ops: OpCounter

    async def get_user_by_email(self, email: str) -> User | None: ...
    async def get_user(self, user_id: str) -> User | None: ...
    async def create_user(self, user: User) -> None: ...
    async def touch_login(self, user_id: str, when: str) -> None: ...
    async def update_user(self, user_id: str, fields: dict[str, Any]) -> None: ...
    async def count_users(self) -> int: ...
    async def save_session(self, record: dict[str, Any]) -> None: ...
    async def add_grammar_errors(
        self, user_id: str, session_id: str, corrections: list[GrammarCorrection]
    ) -> None: ...
    async def apply_usage(self, date: str, usage: DayUsage) -> None: ...
    async def get_usage_days(self, dates: list[str]) -> dict[str, DayUsage]: ...
    async def close(self) -> None: ...


def _error_docs(user_id: str, session_id: str, corrections: list[GrammarCorrection]) -> list[dict[str, Any]]:
    ts = now_iso()
    return [
        {
            "userId": user_id,
            "sessionId": session_id,
            "timestamp": ts,
            "original": c.original,
            "corrected": c.corrected,
            "errorType": c.error_type,
            "explanation": c.explanation,
        }
        for c in corrections
    ]


class MemoryRepository:
    name = "memory"

    def __init__(self) -> None:
        self.users: dict[str, User] = {}
        self.sessions: dict[str, dict[str, Any]] = {}
        self.grammar_errors: list[dict[str, Any]] = []
        self.usage_daily: dict[str, DayUsage] = {}
        self.ops = OpCounter()
        self._lock = asyncio.Lock()

    async def get_user_by_email(self, email: str) -> User | None:
        email = email.lower()
        return next((u for u in self.users.values() if u.email == email), None)

    async def get_user(self, user_id: str) -> User | None:
        return self.users.get(user_id)

    async def create_user(self, user: User) -> None:
        async with self._lock:
            if await self.get_user_by_email(user.email):
                raise EmailAlreadyExists(user.email)
            self.users[user.userId] = user

    async def touch_login(self, user_id: str, when: str) -> None:
        if user_id in self.users:
            self.users[user_id] = self.users[user_id].model_copy(update={"lastLoginAt": when})

    async def update_user(self, user_id: str, fields: dict[str, Any]) -> None:
        if user_id in self.users:
            self.users[user_id] = self.users[user_id].model_copy(update=fields)

    async def count_users(self) -> int:
        return len(self.users)

    async def save_session(self, record: dict[str, Any]) -> None:
        self.sessions[f"{record['userId']}_{record['sessionId']}"] = dict(record)

    async def add_grammar_errors(
        self, user_id: str, session_id: str, corrections: list[GrammarCorrection]
    ) -> None:
        self.grammar_errors.extend(_error_docs(user_id, session_id, corrections))

    async def apply_usage(self, date: str, usage: DayUsage) -> None:
        self.ops.writes += 1
        self.usage_daily.setdefault(date, DayUsage()).merge(usage)

    async def get_usage_days(self, dates: list[str]) -> dict[str, DayUsage]:
        self.ops.reads += len(dates)
        return {d: self.usage_daily[d].copy() for d in dates if d in self.usage_daily}

    async def close(self) -> None:
        return None


class FirestoreRepository:
    name = "firestore"

    def __init__(self, project: str | None, database: str = "(default)", client: Any = None) -> None:
        if client is None:
            from google.cloud import firestore

            client = firestore.AsyncClient(project=project or None, database=database)
        self._db = client
        self.ops = OpCounter()

    async def get_user_by_email(self, email: str) -> User | None:
        from google.cloud.firestore_v1.base_query import FieldFilter

        query = self._db.collection("users").where(filter=FieldFilter("email", "==", email.lower())).limit(1)
        self.ops.reads += 1  # a query costs >= 1 read; limit(1) -> exactly 1
        async for doc in query.stream():
            return User(userId=doc.id, **{k: v for k, v in (doc.to_dict() or {}).items() if k != "userId"})
        return None

    async def get_user(self, user_id: str) -> User | None:
        self.ops.reads += 1
        doc = await self._db.collection("users").document(user_id).get()
        if not doc.exists:
            return None
        data = doc.to_dict() or {}
        data.pop("userId", None)
        return User(userId=doc.id, **data)

    async def create_user(self, user: User) -> None:
        if await self.get_user_by_email(user.email):
            raise EmailAlreadyExists(user.email)
        data = user.model_dump()
        data.pop("userId")
        self.ops.writes += 1
        await self._db.collection("users").document(user.userId).set(data)

    async def touch_login(self, user_id: str, when: str) -> None:
        self.ops.writes += 1
        await self._db.collection("users").document(user_id).update({"lastLoginAt": when})

    async def update_user(self, user_id: str, fields: dict[str, Any]) -> None:
        self.ops.writes += 1
        await self._db.collection("users").document(user_id).update(fields)

    async def count_users(self) -> int:
        """count() aggregation: billed 1 read per 1000 index entries (min 1)."""
        result = await self._db.collection("users").count().get()
        total = int(result[0][0].value) if result and result[0] else 0
        self.ops.reads += max(1, math.ceil(total / 1000))
        return total

    async def save_session(self, record: dict[str, Any]) -> None:
        doc_id = f"{record['userId']}_{record['sessionId']}"
        self.ops.writes += 1
        await self._db.collection("sessions").document(doc_id).set(record)

    async def add_grammar_errors(
        self, user_id: str, session_id: str, corrections: list[GrammarCorrection]
    ) -> None:
        if not corrections:
            return
        batch = self._db.batch()
        col = self._db.collection("grammar_errors")
        docs = _error_docs(user_id, session_id, corrections)
        for d in docs:
            batch.set(col.document(), d)
        self.ops.writes += len(docs)
        await batch.commit()

    async def apply_usage(self, date: str, usage: DayUsage) -> None:
        """ONE write: merge-set the day doc with Increment / ArrayUnion transforms (no read)."""
        from google.cloud import firestore

        data: dict[str, Any] = {"date": date, "updatedAt": now_iso()}
        for key, value in usage.counters.items():
            node = data
            *parents, leaf = key.split(".")
            for part in parents:
                node = node.setdefault(part, {})
            node[leaf] = firestore.Increment(int(value) if float(value).is_integer() else float(value))
        if usage.models:
            data["models"] = {slug: dict(meta) for slug, meta in usage.models.items()}
        if usage.active_users:
            data["activeUsers"] = firestore.ArrayUnion(sorted(usage.active_users))
        self.ops.writes += 1
        await self._db.collection("usage_daily").document(date).set(data, merge=True)

    async def get_usage_days(self, dates: list[str]) -> dict[str, DayUsage]:
        if not dates:
            return {}
        col = self._db.collection("usage_daily")
        self.ops.reads += len(dates)  # missing docs are billed as reads too
        out: dict[str, DayUsage] = {}
        async for snap in self._db.get_all([col.document(d) for d in dates]):
            if not snap.exists:
                continue
            out[snap.id] = day_usage_from_doc(snap.to_dict() or {})
        return out

    async def close(self) -> None:
        close = getattr(self._db, "close", None)
        if close is not None:
            res = close()
            if asyncio.iscoroutine(res):
                await res


def _flatten(prefix: str, value: Any, out: dict[str, float]) -> None:
    if isinstance(value, dict):
        for k, v in value.items():
            _flatten(f"{prefix}.{k}" if prefix else str(k), v, out)
    elif isinstance(value, (int, float)) and not isinstance(value, bool):
        out[prefix] = value


def day_usage_from_doc(data: dict[str, Any]) -> DayUsage:
    du = DayUsage()
    for k, v in data.items():
        if k in ("date", "updatedAt"):
            continue
        if k == "activeUsers":
            du.active_users = {str(u) for u in (v or [])}
        elif k == "models" and isinstance(v, dict):
            du.models = {
                str(s): {"model": str(m.get("model", s)), "kind": str(m.get("kind", ""))}
                for s, m in v.items()
                if isinstance(m, dict)
            }
        else:
            _flatten(k, v, du.counters)
    return du


def build_repository(settings: Settings) -> Repository:
    backend = settings.resolved_storage_backend
    if backend == "firestore":
        try:
            return FirestoreRepository(settings.gcp_project, settings.firestore_database)
        except Exception as e:
            if settings.environment == "production":
                raise
            logger.warning("Firestore unavailable (%s); falling back to in-memory storage", e)
    return MemoryRepository()


async def seed_dev_user(repo: Repository, email: str, password: str) -> None:
    from app.core.security import hash_password

    email = email.lower()
    if await repo.get_user_by_email(email):
        logger.info("Demo user %s already present", email)
        return
    ts = now_iso()
    user = User(
        userId=DEV_USER_ID,
        email=email,
        passwordHash=await hash_password(password),
        createdAt=ts,
        lastLoginAt=ts,
        role="developer",
    )
    try:
        await repo.create_user(user)
        logger.info("Seeded demo user %s (%s storage)", email, repo.name)
    except EmailAlreadyExists:
        pass


async def seed_admin_user(repo: Repository, email: str, password: str, demo_email: str = "") -> bool:
    """Ensure ``email`` exists with role admin. Returns True when an admin account is in place.

    Never promotes the demo account, and only promotes a pre-existing non-admin account when its
    password matches ADMIN_PASSWORD (so whoever registered the address first can't become admin).
    An existing admin's password is rotated to ADMIN_PASSWORD."""
    from app.core.security import hash_password, verify_password

    email = email.lower().strip()
    if not email or not password:
        return False
    if email == demo_email.lower().strip():
        logger.error("ADMIN_EMAIL equals the demo account email; refusing to seed an admin")
        return False
    if len(password) < 12:
        logger.error("ADMIN_PASSWORD is shorter than 12 characters; admin not seeded")
        return False
    existing = await repo.get_user_by_email(email)
    if existing is None:
        ts = now_iso()
        user = User(
            userId=str(uuid.uuid4()),
            email=email,
            passwordHash=await hash_password(password),
            createdAt=ts,
            lastLoginAt=ts,
            role="admin",
        )
        try:
            await repo.create_user(user)
        except EmailAlreadyExists:
            return False
        logger.info("Seeded admin user %s (%s storage)", email, repo.name)
        return True
    if existing.userId == DEV_USER_ID:
        logger.error("ADMIN_EMAIL belongs to the demo account; refusing to promote it")
        return False
    matches = await verify_password(password, existing.passwordHash)
    if existing.role == "admin":
        if not matches:
            await repo.update_user(existing.userId, {"passwordHash": await hash_password(password)})
            logger.info("Admin password for %s rotated from ADMIN_PASSWORD", email)
        return True
    if not matches:
        logger.error("%s exists as a non-admin with a different password; not promoting", email)
        return False
    await repo.update_user(existing.userId, {"role": "admin"})
    logger.info("Promoted %s to admin", email)
    return True
