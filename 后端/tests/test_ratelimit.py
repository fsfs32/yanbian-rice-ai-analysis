"""令牌桶限流测试：纯函数行为 + /api/ask 超限返回 429。"""
from __future__ import annotations

from fastapi.testclient import TestClient

from app.api.routes import ask as ask_route
from app.core.ratelimit import TokenBucketLimiter
from app.main import app

client = TestClient(app)


class _FakeClock:
    def __init__(self) -> None:
        self.now = 0.0

    def __call__(self) -> float:
        return self.now


def test_bucket_allows_burst_then_blocks_until_refill() -> None:
    clock = _FakeClock()
    limiter = TokenBucketLimiter(per_minute=60, burst=2, clock=clock)  # 每秒补 1 个

    assert limiter.allow("ip") is True
    assert limiter.allow("ip") is True
    assert limiter.allow("ip") is False  # 桶空了

    clock.now += 1.0  # 过 1 秒补 1 个令牌
    assert limiter.allow("ip") is True
    assert limiter.allow("ip") is False


def test_bucket_isolated_per_key() -> None:
    clock = _FakeClock()
    limiter = TokenBucketLimiter(per_minute=60, burst=1, clock=clock)

    assert limiter.allow("a") is True
    assert limiter.allow("a") is False
    assert limiter.allow("b") is True  # 另一个 IP 不受影响


def test_ask_returns_429_when_rate_limited(monkeypatch) -> None:
    limiter = TokenBucketLimiter(per_minute=1, burst=1)
    monkeypatch.setattr(ask_route, "_limiter", limiter)
    # 先耗尽 testclient 的令牌，再发请求 → 应在进模型前就被拦下
    assert limiter.allow("testclient") is True

    response = client.post("/api/ask", json={"question": "你好"})

    assert response.status_code == 429
    assert response.json()["error"]["code"] == "RATE_LIMITED"
