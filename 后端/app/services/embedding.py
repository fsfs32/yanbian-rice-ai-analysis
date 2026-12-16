"""Embedding 客户端：OpenAI 兼容的 /embeddings 接口，供混合检索做语义召回。

选型：
- DeepSeek 无 embedding 接口，故默认关闭、离线降级为 BM25；
- 配了 ``embedding_api_key``（如通义 text-embedding-v3、智谱 embedding）后自动启用
  向量召回，与 BM25 做加权混合，评审可对照「纯关键词 vs 加语义」的召回差异。
"""
from __future__ import annotations

import httpx

from ..core.config import settings
from ..core.exceptions import AppError


class EmbeddingError(AppError):
    """向量编码失败（未配密钥 / 接口报错）。"""

    def __init__(self, message: str) -> None:
        super().__init__(message, code="EMBEDDING_ERROR", status_code=502)


class EmbeddingClient:
    """同步 OpenAI 兼容 embedding 客户端（知识库很小，启动时一次编码完）。"""

    def __init__(
        self,
        *,
        base_url: str | None = None,
        api_key: str | None = None,
        model: str | None = None,
    ) -> None:
        self._base_url = (base_url or settings.embedding_base_url).rstrip("/")
        self._api_key = api_key if api_key is not None else settings.embedding_api_key
        self._model = model or settings.embedding_model

    @property
    def enabled(self) -> bool:
        """是否配置了可用的密钥。"""
        return bool(self._api_key.strip())

    def embed(self, texts: list[str]) -> list[list[float]]:
        """把一批文本编码成向量（保持输入顺序）。"""
        if not texts:
            return []
        if not self.enabled:
            raise EmbeddingError("未配置 embedding_api_key，无法进行语义检索")

        with httpx.Client(timeout=settings.embedding_timeout_seconds) as client:
            try:
                resp = client.post(
                    f"{self._base_url}/embeddings",
                    headers={
                        "Authorization": f"Bearer {self._api_key}",
                        "Content-Type": "application/json",
                    },
                    json={"model": self._model, "input": texts},
                )
            except httpx.HTTPError as exc:
                raise EmbeddingError(f"embedding 请求失败：{exc}") from exc

        if resp.status_code >= 400:
            raise EmbeddingError(f"embedding 返回错误 {resp.status_code}: {resp.text[:200]}")

        items = sorted(resp.json().get("data", []), key=lambda item: item.get("index", 0))
        return [list(item["embedding"]) for item in items]
