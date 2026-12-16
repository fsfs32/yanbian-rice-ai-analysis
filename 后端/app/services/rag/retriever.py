"""RAG 检索器：BM25 稀疏检索 + 可选向量语义召回（混合检索）。

检索策略：
- 默认走 BM25（零依赖、可离线、可解释），口语词先经同义改写再检索；
- 配置 ``embedding_api_key`` 后，额外对切片与查询做向量编码，用余弦相似度做语义召回，
  与 BM25 得分做加权混合（默认各 0.5），把「问『收成』也能召回『产量』」这类
  语义相近但词面不同的情况补上；
- embedding 未配置或调用失败时自动退化为纯 BM25，不影响离线可用性。

向量编码在构建期一次性完成（知识库很小，几十个切片），查询时只编码 query 一次。
"""
from __future__ import annotations

import re
from dataclasses import dataclass
from math import log, sqrt
from typing import Any

from ...core.logging import logger
from ..embedding import EmbeddingClient

_CJK_RE = re.compile(r"[\u4e00-\u9fff]")
_LATIN_RE = re.compile(r"[a-z0-9]+")


@dataclass(frozen=True)
class Chunk:
    """知识库切片。"""

    title: str
    source: str
    content: str


@dataclass(frozen=True)
class RetrievalHit:
    """单条检索命中。"""

    title: str
    source: str
    content: str
    score: float


# 口语化说法 → 知识库里的术语。
# 农户很少说「稻瘟病防治」，更多是「打药」「治虫」「收成咋样」。
# BM25 是逐词匹配，不先做这一步，口语问法很容易召不回来。
_SYNONYMS: dict[str, str] = {
    "收成": "产量",
    "打的粮": "产量 稻谷",
    "打药": "防治 药剂",
    "喷药": "防治 药剂",
    "上肥": "施肥",
    "追肥": "施肥",
    "治虫": "病虫害 防治",
    "虫子": "病虫害",
    "病斑": "病害 防治",
    "烂根": "纹枯病 立枯病",
    "卷叶": "稻纵卷叶螟 防治",
    "育苗": "育秧 播种",
    "下种": "播种",
    "泡田": "整地 水层",
    "水深": "水层",
    "多深": "水层 厘米",
    "亩产": "亩产 单产",
}


def _rewrite_query(query: str) -> str:
    """把口语词替换成知识库术语，保留原词与术语两路检索的机会。"""
    text = query
    for spoken, term in _SYNONYMS.items():
        if spoken in text:
            text = text.replace(spoken, f" {term} ")
    return text


def _tokenize(text: str) -> list[str]:
    """中文用「单字 + 相邻双字」切分，英文/数字整体切分，避免依赖分词库。"""
    text = text.lower()
    tokens: list[str] = list(_LATIN_RE.findall(text))
    cjk = _CJK_RE.findall(text)
    tokens.extend(cjk)
    tokens.extend(cjk[i] + cjk[i + 1] for i in range(len(cjk) - 1))
    return tokens


def _chunk_text(content: str, size: int = 160, overlap: int = 40) -> list[str]:
    """按字符滑动窗口切块，保留 overlap 保证语义连续。"""
    content = content.strip()
    if not content:
        return []
    if len(content) <= size:
        return [content]
    chunks: list[str] = []
    step = size - overlap
    start = 0
    while start < len(content):
        chunks.append(content[start : start + size])
        start += step
    return chunks


def _cosine(a: list[float], b: list[float]) -> float:
    """余弦相似度（兼容未归一化的向量）。"""
    if len(a) != len(b) or not a:
        return 0.0
    dot = sum(x * y for x, y in zip(a, b, strict=True))
    na = sqrt(sum(x * x for x in a))
    nb = sqrt(sum(y * y for y in b))
    if na == 0.0 or nb == 0.0:
        return 0.0
    return dot / (na * nb)


def _normalize(mapping: dict[int, float]) -> dict[int, float]:
    """把一组得分归一化到 [0, 1]（除以最大得分），供跨策略加权。"""
    if not mapping:
        return {}
    top = max(mapping.values())
    if top <= 0:
        return {}
    return {idx: score / top for idx, score in mapping.items()}


class RagRetriever:
    """BM25 + 可选向量语义召回的混合检索器。"""

    def __init__(
        self,
        documents: list[dict[str, str]],
        *,
        k1: float = 1.5,
        b: float = 0.75,
        embedding: EmbeddingClient | None = None,
        weights: tuple[float, float] = (0.5, 0.5),
    ) -> None:
        self._k1 = k1
        self._b = b
        self._w_bm25, self._w_vec = weights
        self._embedding = embedding
        self._chunks: list[Chunk] = []
        self._docs: list[list[str]] = []
        self._df: dict[str, int] = {}
        self._doc_len: list[int] = []
        self._avgdl = 0.0
        # 每个切片的向量；None 表示未启用语义召回（纯 BM25）
        self._vectors: list[list[float]] | None = None
        self._build(documents)

    def _build(self, documents: list[dict[str, str]]) -> None:
        for doc in documents:
            for piece in _chunk_text(doc.get("content", "")):
                tokens = _tokenize(piece)
                if not tokens:
                    continue
                self._chunks.append(
                    Chunk(
                        title=doc.get("title", ""),
                        source=doc.get("source", ""),
                        content=piece,
                    )
                )
                self._docs.append(tokens)
                for term in set(tokens):
                    self._df[term] = self._df.get(term, 0) + 1
        self._doc_len = [len(t) for t in self._docs]
        self._avgdl = sum(self._doc_len) / len(self._docs) if self._docs else 0.0

        if self._embedding is not None and self._embedding.enabled:
            try:
                vectors = self._embedding.embed([c.content for c in self._chunks])
                if len(vectors) == len(self._chunks):
                    self._vectors = vectors
                else:
                    logger.warning("embedding 返回数量与切片不一致，退回纯 BM25")
            except Exception:  # noqa: BLE001  向量编码失败不应拖垮检索
                logger.exception("embedding 初始化失败，退回纯 BM25")
                self._vectors = None

    @property
    def chunk_count(self) -> int:
        """知识库切片总数。"""
        return len(self._chunks)

    @property
    def uses_semantic(self) -> bool:
        """是否启用了向量语义召回（供健康检查/日志标注）。"""
        return self._vectors is not None

    # ------------------------------------------------------------------
    # 两种召回
    # ------------------------------------------------------------------
    def _bm25_scores(self, q_terms: list[str]) -> dict[int, float]:
        n = len(self._docs)
        scores: dict[int, float] = {}
        for idx, doc_tokens in enumerate(self._docs):
            term_freq: dict[str, int] = {}
            for token in doc_tokens:
                if token in q_terms:
                    term_freq[token] = term_freq.get(token, 0) + 1
            if not term_freq:
                continue
            dl = self._doc_len[idx]
            score = 0.0
            for term, freq in term_freq.items():
                df = self._df[term]
                idf = log((n - df + 0.5) / (df + 0.5) + 1.0)
                denom = freq + self._k1 * (1 - self._b + self._b * dl / self._avgdl)
                score += idf * (freq * (self._k1 + 1)) / denom
            if score > 0:
                scores[idx] = score
        return scores

    def _vector_scores(self, query_vec: list[float]) -> dict[int, float]:
        assert self._vectors is not None
        return {idx: _cosine(query_vec, vec) for idx, vec in enumerate(self._vectors)}

    def _query_vector(self, query: str) -> list[float] | None:
        if self._embedding is None:
            return None
        try:
            return self._embedding.embed([query])[0]
        except Exception:  # noqa: BLE001  单次查询编码失败退回 BM25
            logger.warning("query embedding 失败，退回纯 BM25")
            return None

    # ------------------------------------------------------------------
    # 对外入口
    # ------------------------------------------------------------------
    def search(self, query: str, top_k: int = 3) -> list[RetrievalHit]:
        """混合检索 top_k 个最相关片段（无 embedding 时退化为纯 BM25）。"""
        if not self._docs or not query.strip():
            return []
        # 原问题与改写后的问题各切一次词，取并集：
        # 「打药」这种口语词靠改写补回「防治/药剂」，原词也不丢
        q_terms = {t for t in _tokenize(query) if t in self._df}
        q_terms |= {t for t in _tokenize(_rewrite_query(query)) if t in self._df}

        bm25 = self._bm25_scores(list(q_terms)) if q_terms else {}
        vector: dict[int, float] = {}
        if self._vectors is not None:
            qvec = self._query_vector(query)
            if qvec is not None:
                vector = self._vector_scores(qvec)

        if not vector:
            # 纯 BM25（embedding 未配置 / 不可用 / 查询无词面命中）
            ranked = sorted(bm25.items(), key=lambda pair: pair[1], reverse=True)
            return [
                self._hit(idx, score)
                for idx, score in ranked[:top_k]
            ]

        merged: dict[int, float] = {}
        bm25_norm = _normalize(bm25)
        vec_norm = _normalize(vector)
        for idx in set(bm25_norm) | set(vec_norm):
            merged[idx] = (
                self._w_bm25 * bm25_norm.get(idx, 0.0)
                + self._w_vec * vec_norm.get(idx, 0.0)
            )
        ranked = sorted(merged.items(), key=lambda pair: pair[1], reverse=True)
        return [
            self._hit(idx, round(score, 4))
            for idx, score in ranked[:top_k]
        ]

    def _hit(self, idx: int, score: float) -> RetrievalHit:
        chunk = self._chunks[idx]
        return RetrievalHit(
            title=chunk.title,
            source=chunk.source,
            content=chunk.content,
            score=score,
        )

    def search_as_tool(self, query: str, top_k: int = 3) -> list[dict[str, Any]]:
        """供 search_knowledge 工具调用，返回字典形态便于序列化。"""
        return [
            {"title": h.title, "source": h.source, "content": h.content, "score": h.score}
            for h in self.search(query, top_k)
        ]
