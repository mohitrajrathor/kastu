import os

# Must be set before app modules read settings.
os.environ["ENVIRONMENT"] = "test"
os.environ["STORAGE_BACKEND"] = "memory"
os.environ["BCRYPT_COST"] = "4"
os.environ["GROQ_API_KEYS"] = ""
os.environ["GROQ_API_KEY"] = ""
os.environ["AUTO_SEED_DEV_USER"] = "true"
os.environ["DEV_USER_PASSWORD"] = "Password123!"

from collections.abc import Iterator  # noqa: E402

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app.core.config import get_settings  # noqa: E402
from app.core.security import create_access_token  # noqa: E402
from app.main import create_app  # noqa: E402
from app.services.container import Services  # noqa: E402
from app.services.llm import MockGrammarChecker, MockReplyLLM  # noqa: E402
from app.services.storage import MemoryRepository  # noqa: E402
from app.services.stt import MockSTT  # noqa: E402
from app.services.tts import MockTTS  # noqa: E402


@pytest.fixture
def services() -> Services:
    return Services(
        settings=get_settings(),
        repo=MemoryRepository(),
        stt=MockSTT(),
        llm=MockReplyLLM(),
        grammar=MockGrammarChecker(),
        tts=MockTTS(),
    )


@pytest.fixture
def client(services: Services) -> Iterator[TestClient]:
    with TestClient(create_app(services)) as c:
        yield c


@pytest.fixture
def user_token() -> tuple[str, str]:
    uid = "user-123"
    return uid, create_access_token({"sub": uid, "email": "u@example.com"})
