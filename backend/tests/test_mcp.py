import json
from typing import Any

from fastapi.testclient import TestClient

from app.services import mcp
from app.services.container import Services
from app.services.profiles import update_profile


def rpc(client: TestClient, url: str, method: str, params: dict[str, Any] | None = None, rid: int = 1) -> Any:
    body: dict[str, Any] = {"jsonrpc": "2.0", "id": rid, "method": method}
    if params is not None:
        body["params"] = params
    r = client.post(url, json=body)
    assert r.status_code == 200 and r.headers["content-type"].startswith("application/json")
    return r.json()


def setup_url(client: TestClient, auth: dict[str, str]) -> tuple[str, str]:
    r = client.post("/api/me/mcp-token", headers=auth).json()
    assert r["url"].endswith(f"/mcp/{r['token']}") and len(r["token"]) >= 40
    return r["token"], "/mcp/" + r["token"]


def test_token_lifecycle(client: TestClient, services: Services, auth: dict[str, str]) -> None:
    token, url = setup_url(client, auth)
    prof = client.get("/api/me/profile", headers=auth).json()
    assert prof["mcp"] == {"enabled": True, "last4": token[-4:]}
    assert token not in json.dumps(services.docs.data)  # type: ignore[attr-defined]  # only the hash is stored
    token2, url2 = setup_url(client, auth)  # rotate
    assert client.post(url, json={"jsonrpc": "2.0", "id": 1, "method": "ping"}).status_code == 404
    assert rpc(client, url2, "ping")["result"] == {}
    assert client.delete("/api/me/mcp-token", headers=auth).json() == {"revoked": True}
    assert client.post(url2, json={"jsonrpc": "2.0", "id": 1, "method": "ping"}).status_code == 404
    assert client.get("/api/me/profile", headers=auth).json()["mcp"] == {"enabled": False, "last4": None}
    assert client.post("/mcp/garbage", json={}).status_code == 404


def test_public_url_setting(client: TestClient, services: Services, auth: dict[str, str]) -> None:
    services.settings = services.settings.model_copy(update={"public_api_url": "https://api.example.com/"})
    r = client.post("/api/me/mcp-token", headers=auth).json()
    assert r["url"] == f"https://api.example.com/mcp/{r['token']}"


async def test_jsonrpc_protocol(client: TestClient, services: Services, auth: dict[str, str]) -> None:
    _, url = setup_url(client, auth)
    init = rpc(
        client,
        url,
        "initialize",
        {"protocolVersion": "2025-03-26", "capabilities": {}, "clientInfo": {"name": "t"}},
    )
    res = init["result"]
    assert res["protocolVersion"] == "2025-03-26" and res["capabilities"] == {"tools": {}}
    assert res["serverInfo"]["name"] == "kastu" and res["instructions"]
    assert rpc(client, url, "initialize", {})["result"]["protocolVersion"] == "2025-06-18"
    note = client.post(url, json={"jsonrpc": "2.0", "method": "notifications/initialized"})
    assert note.status_code == 202 and note.content == b""

    tools = rpc(client, url, "tools/list")["result"]["tools"]
    assert {t["name"] for t in tools} == set(mcp.TOOLS)
    assert all(t["inputSchema"]["type"] == "object" for t in tools)

    await update_profile(services.docs, "user-123", {"recentMistakes": [
        {"original": f"o{i}", "corrected": f"c{i}", "errorType": "tense"} for i in range(5)
    ]})  # fmt: skip
    for name, args in [("get_progress_summary", {}), ("get_recent_mistakes", {"limit": 2}), ("get_vocabulary", {"status": "due"}),
                       ("get_practice_history", {}), ("get_recommendations", {})]:  # fmt: skip
        out = rpc(client, url, "tools/call", {"name": name, "arguments": args})["result"]
        assert out["content"][0]["type"] == "text"
        assert json.loads(out["content"][0]["text"]) == out["structuredContent"]
    mistakes = rpc(client, url, "tools/call", {"name": "get_recent_mistakes", "arguments": {"limit": 2}})[
        "result"
    ]
    assert [m["original"] for m in mistakes["structuredContent"]["mistakes"]] == ["o4", "o3"]
    rec = rpc(client, url, "tools/call", {"name": "get_recommendations"})["result"]["structuredContent"]
    assert rec["article"]["id"] and rec["lesson"]["id"] and rec["scenario"]["id"]

    bad = rpc(client, url, "tools/call", {"name": "get_vocabulary", "arguments": {"status": "nope"}})[
        "result"
    ]
    assert bad["isError"] is True
    assert rpc(client, url, "tools/call", {"name": "delete_everything"})["error"]["code"] == -32602
    assert rpc(client, url, "resources/list")["error"]["code"] == -32601
    assert client.post(url, content=b"{oops").json()["error"]["code"] == -32700
    assert client.post(url, json=[{"jsonrpc": "2.0", "id": 1, "method": "ping"}]).status_code == 400
    assert client.get(url).status_code == 405


def test_rate_limit(client: TestClient, services: Services, auth: dict[str, str]) -> None:
    services.settings = services.settings.model_copy(update={"mcp_rate_limit_per_min": 3})
    _, url = setup_url(client, auth)
    codes = [
        client.post(url, json={"jsonrpc": "2.0", "id": 1, "method": "ping"}).status_code for _ in range(4)
    ]
    assert codes == [200, 200, 200, 429]


def test_rate_limiter_window() -> None:
    now = [0.0]
    rl = mcp.RateLimiter(2, clock_fn=lambda: now[0])
    assert rl.allow("k") and rl.allow("k") and not rl.allow("k")
    now[0] = 60.0
    assert rl.allow("k")
