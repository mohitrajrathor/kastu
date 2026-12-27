"""Persistence behind a small repository interface: in-memory and Firestore implementations.

Firestore layout (Native mode):
  users/{userId}            email, passwordHash, createdAt, lastLoginAt, role
  sessions/{userId_sessionId} userId, sessionId, topic, mode, startedAt, endedAt, durationSeconds, turnCount
  grammar_errors/{auto}     userId, sessionId, timestamp, original, corrected, errorType, explanation
"""

from __future__ import annotations

import asyncio
import logging
from datetime import UTC, datetime
from typing import Any, Protocol

from pydantic import BaseModel

from app.core.config import Settings
from app.services.llm import GrammarCorrection

logger = logging.getLogger(__name__)

DEV_USER_ID = "dev-user-00000000-0000-0000-0000-000000000000"


def now_iso() -> str:
    return datetime.now(UTC).isoformat()


class EmailAlreadyExists(Exception):
    pass


class User(BaseModel):
    userId: str
    email: str
    passwordHash: str
    createdAt: str
    lastLoginAt: str
    role: str = "learner"


class Repository(Protocol):
    name: str

    async def get_user_by_email(self, email: str) -> User | None: ...
    async def get_user(self, user_id: str) -> User | None: ...
    async def create_user(self, user: User) -> None: ...
    async def touch_login(self, user_id: str, when: str) -> None: ...
    async def save_session(self, record: dict[str, Any]) -> None: ...
    async def add_grammar_errors(
        self, user_id: str, session_id: str, corrections: list[GrammarCorrection]
    ) -> None: ...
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

    async def save_session(self, record: dict[str, Any]) -> None:
        self.sessions[f"{record['userId']}_{record['sessionId']}"] = dict(record)

    async def add_grammar_errors(
        self, user_id: str, session_id: str, corrections: list[GrammarCorrection]
    ) -> None:
        self.grammar_errors.extend(_error_docs(user_id, session_id, corrections))

    async def close(self) -> None:
        return None


class FirestoreRepository:
    name = "firestore"

    def __init__(self, project: str | None, database: str = "(default)", client: Any = None) -> None:
        if client is None:
            from google.cloud import firestore

            client = firestore.AsyncClient(project=project or None, database=database)
        self._db = client

    async def get_user_by_email(self, email: str) -> User | None:
        from google.cloud.firestore_v1.base_query import FieldFilter

        query = self._db.collection("users").where(filter=FieldFilter("email", "==", email.lower())).limit(1)
        async for doc in query.stream():
            return User(userId=doc.id, **{k: v for k, v in (doc.to_dict() or {}).items() if k != "userId"})
        return None

    async def get_user(self, user_id: str) -> User | None:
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
        await self._db.collection("users").document(user.userId).set(data)

    async def touch_login(self, user_id: str, when: str) -> None:
        await self._db.collection("users").document(user_id).update({"lastLoginAt": when})

    async def save_session(self, record: dict[str, Any]) -> None:
        doc_id = f"{record['userId']}_{record['sessionId']}"
        await self._db.collection("sessions").document(doc_id).set(record)

    async def add_grammar_errors(
        self, user_id: str, session_id: str, corrections: list[GrammarCorrection]
    ) -> None:
        if not corrections:
            return
        batch = self._db.batch()
        col = self._db.collection("grammar_errors")
        for d in _error_docs(user_id, session_id, corrections):
            batch.set(col.document(), d)
        await batch.commit()

    async def close(self) -> None:
        close = getattr(self._db, "close", None)
        if close is not None:
            res = close()
            if asyncio.iscoroutine(res):
                await res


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
