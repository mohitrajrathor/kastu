"""Service wiring: real Groq services when keys are configured, mocks otherwise."""

from __future__ import annotations

import logging
from dataclasses import dataclass, field

from app.content.loader import ContentLibrary
from app.core.config import Settings
from app.services.docstore import DocStore, MemoryDocStore, build_docstore
from app.services.groq_pool import GroqClient, KeyPool
from app.services.llm import (
    GrammarChecker,
    GroqGrammarChecker,
    GroqReplyLLM,
    MockGrammarChecker,
    MockReplyLLM,
    ReplyLLM,
)
from app.services.metrics import TurnMetricsStore
from app.services.storage import Repository, build_repository
from app.services.stt import GroqWhisperSTT, MockSTT, STTService
from app.services.tts import GroqTTS, MockTTS, TTSService
from app.services.tutor import GroqTutor, MockTutor, TutorLLM
from app.services.usage import UsageRecorder

logger = logging.getLogger(__name__)


@dataclass
class Services:
    settings: Settings
    repo: Repository
    stt: STTService
    llm: ReplyLLM
    grammar: GrammarChecker
    tts: TTSService
    pool: KeyPool | None = None
    groq: GroqClient | None = None
    metrics: TurnMetricsStore = field(default_factory=TurnMetricsStore)
    usage: UsageRecorder = field(default_factory=UsageRecorder)
    docs: DocStore = field(default_factory=MemoryDocStore)
    content: ContentLibrary = field(default_factory=ContentLibrary)
    tutor: TutorLLM = field(default_factory=MockTutor)

    def __post_init__(self) -> None:
        if not self.content.loaded:
            self.content = ContentLibrary.load(self.settings.resolved_content_dir)

    @property
    def mode(self) -> str:
        return "mock" if self.groq is None else "groq"

    async def aclose(self) -> None:
        if self.groq is not None:
            await self.groq.aclose()
        await self.repo.close()


def build_groq_services(
    settings: Settings, client: GroqClient
) -> tuple[STTService, ReplyLLM, GrammarChecker, TTSService]:
    return (
        GroqWhisperSTT(client, settings.groq_stt_model, settings.groq_stt_prompt),
        GroqReplyLLM(client, settings.groq_chat_model, reasoning_effort=settings.groq_chat_reasoning_effort),
        GroqGrammarChecker(
            client, settings.groq_grammar_model, reasoning_effort=settings.groq_grammar_reasoning_effort
        ),
        GroqTTS(client, settings.groq_tts_model, settings.groq_tts_voice),
    )


def build_services(settings: Settings, repo: Repository | None = None) -> Services:
    repo = repo or build_repository(settings)
    docs = build_docstore(repo)
    usage = UsageRecorder()
    if settings.use_mocks:
        logger.info("Groq disabled (no keys or ENVIRONMENT=test): using mock AI services")
        return Services(
            settings=settings,
            repo=repo,
            stt=MockSTT(),
            llm=MockReplyLLM(),
            grammar=MockGrammarChecker(),
            tts=MockTTS(),
            usage=usage,
            docs=docs,
        )
    pool = KeyPool(settings.groq_key_list, default_cooldown=settings.groq_default_cooldown_s)
    client = GroqClient(
        pool,
        settings.groq_base_url,
        timeout=settings.groq_timeout_s,
        http2=settings.groq_http2,
        usage=usage,
    )
    stt, llm, grammar, tts = build_groq_services(settings, client)
    logger.info("Groq enabled with %d key(s)", len(pool))
    return Services(
        settings=settings,
        repo=repo,
        stt=stt,
        llm=llm,
        grammar=grammar,
        tts=tts,
        pool=pool,
        groq=client,
        usage=usage,
        docs=docs,
        tutor=GroqTutor(
            client, settings.groq_grammar_model, reasoning_effort=settings.groq_grammar_reasoning_effort
        ),
    )
