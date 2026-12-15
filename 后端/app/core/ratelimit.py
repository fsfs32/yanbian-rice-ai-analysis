"""按客户端 IP 的令牌桶限流。

为什么要在路由层做：
- `POST /api/ask` 一次请求最多触发 3 轮工具调用 + 1 次纠错重试（4~5 次大模型调用），
  没有限流时一个脚本就能把 token 额度刷光；
- 这是进程内、零依赖的轻量实现，够比赛演示与单机部署用；多实例部署时应换成
  Redis 等共享存储实现（接口保持一致即可）。

设计：每个 key（客户端 IP）一个桶，容量 `burst`，每秒补充 `per_minute / 60` 个令牌。
请求进来先扣 1 个令牌，扣不到即判定超限（返回 429）。
"""
from __future__ import annotations

import time
from collections.abc import Callable


class TokenBucketLimiter:
    """线程/协程安全的轻量令牌桶（单进程内有效）。"""

    def __init__(
        self,
        *,
        per_minute: int,
        burst: int,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self._rate_per_sec = max(per_minute, 1) / 60.0
        self._burst = float(max(burst, 1))
        self._clock = clock
        # key -> (剩余令牌, 上次结算时间戳)
        self._buckets: dict[str, tuple[float, float]] = {}

    def allow(self, key: str) -> bool:
        """尝试为 key 消耗 1 个令牌；无可用令牌返回 False。"""
        now = self._clock()
        tokens, last = self._buckets.get(key, (self._burst, now))
        tokens = min(self._burst, tokens + (now - last) * self._rate_per_sec)
        if tokens >= 1.0:
            self._buckets[key] = (tokens - 1.0, now)
            return True
        self._buckets[key] = (tokens, now)
        return False

    def reset(self) -> None:
        """清空所有桶（测试用）。"""
        self._buckets.clear()


def client_key(request: object) -> str:
    """取限流 key：优先取代理链路首跳（X-Forwarded-For），否则直连地址。"""
    headers = getattr(request, "headers", None)
    if headers is not None:
        forwarded = str(headers.get("x-forwarded-for", "") or "").strip()
        if forwarded:
            return forwarded.split(",")[0].strip()
    client = getattr(request, "client", None)
    host = getattr(client, "host", None)
    return str(host or "unknown")
