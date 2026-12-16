"""RAG 检索器与 search_knowledge 工具的单测。"""
from __future__ import annotations

from app.services.data_source import InMemoryRiceDataSource
from app.services.rag import KNOWLEDGE_DOCUMENTS, RagRetriever
from app.services.rag.retriever import _chunk_text, _tokenize
from app.tools import build_tool_registry


def test_tokenize_generates_unigram_and_bigram():
    tokens = _tokenize("稻瘟病")
    assert "稻" in tokens
    assert "稻瘟" in tokens
    assert "瘟病" in tokens


def test_chunk_text_splits_long_content():
    long_text = "水稻" * 200  # 400 字
    chunks = _chunk_text(long_text, size=160, overlap=40)
    assert len(chunks) > 1
    assert all(len(c) <= 160 for c in chunks)


def test_retriever_builds_chunks():
    retriever = RagRetriever(KNOWLEDGE_DOCUMENTS)
    assert retriever.chunk_count > 0


def test_search_hits_pest_control_document():
    retriever = RagRetriever(KNOWLEDGE_DOCUMENTS)
    hits = retriever.search("稻瘟病怎么防治", top_k=3)
    assert hits
    assert hits[0].title == "水稻主要病虫害及防治"
    assert hits[0].score > 0


def test_search_hits_subsidy_document():
    retriever = RagRetriever(KNOWLEDGE_DOCUMENTS)
    hits = retriever.search("稻谷生产者补贴政策", top_k=3)
    assert hits
    assert hits[0].title == "吉林省稻谷生产者补贴政策"


def test_search_empty_query_returns_empty():
    retriever = RagRetriever(KNOWLEDGE_DOCUMENTS)
    assert retriever.search("") == []


def test_search_as_tool_returns_dicts():
    retriever = RagRetriever(KNOWLEDGE_DOCUMENTS)
    results = retriever.search_as_tool("水稻施肥", top_k=2)
    assert isinstance(results, list)
    assert results
    assert all("content" in r and "source" in r for r in results)


def test_registry_includes_search_knowledge_when_retriever_provided():
    retriever = RagRetriever(KNOWLEDGE_DOCUMENTS)
    registry = build_tool_registry(InMemoryRiceDataSource(), retriever)
    names = [s["function"]["name"] for s in registry.schemas()]
    assert "search_knowledge" in names
    result = registry.execute("search_knowledge", {"query": "稻瘟病"})
    assert result["results"]


def test_registry_omits_search_knowledge_without_retriever():
    registry = build_tool_registry(InMemoryRiceDataSource())
    names = [s["function"]["name"] for s in registry.schemas()]
    assert "search_knowledge" not in names


class _FakeEmbedding:
    """按给定映射返回向量，模拟「语义相近」的向量检索，不发网络请求。"""

    def __init__(self, mapping: dict[str, list[float]]) -> None:
        self._mapping = mapping

    @property
    def enabled(self) -> bool:
        return True

    def embed(self, texts: list[str]) -> list[list[float]]:
        return [self._mapping[text] for text in texts]


class _BrokenEmbedding:
    """模拟 embedding 服务不可用。"""

    @property
    def enabled(self) -> bool:
        return True

    def embed(self, texts: list[str]) -> list[list[float]]:
        raise RuntimeError("embedding down")


def test_default_retriever_is_pure_bm25():
    retriever = RagRetriever(KNOWLEDGE_DOCUMENTS)
    assert retriever.uses_semantic is False


def test_embedding_enables_semantic_recall_without_keyword_overlap():
    docs = [
        {"title": "稻瘟病防治", "source": "s", "content": "稻瘟病在水稻破口前施药预防"},
        {"title": "插秧水层", "source": "s", "content": "插秧后保持浅水层促进返青"},
    ]
    # 查询词与两条文档没有任何词面重合，纯 BM25 会召回为空，
    # 语义向量应能把「打农药」指向稻瘟病防治那条
    embedding = _FakeEmbedding(
        {
            "稻瘟病在水稻破口前施药预防": [1.0, 0.0],
            "插秧后保持浅水层促进返青": [0.0, 1.0],
            "打农药怎么弄": [1.0, 0.0],
        }
    )
    retriever = RagRetriever(docs, embedding=embedding)
    assert retriever.uses_semantic is True

    hits = retriever.search("打农药怎么弄", top_k=1)
    assert hits, "语义召回应能命中词面不重合的条目"
    assert hits[0].title == "稻瘟病防治"


def test_embedding_failure_falls_back_to_bm25():
    docs = [
        {"title": "稻瘟病防治", "source": "s", "content": "稻瘟病在水稻破口前施药预防"},
        {"title": "插秧水层", "source": "s", "content": "插秧后保持浅水层促进返青"},
    ]
    retriever = RagRetriever(docs, embedding=_BrokenEmbedding())
    assert retriever.uses_semantic is False  # 初始化失败已降级
    hits = retriever.search("稻瘟病怎么防治", top_k=1)
    assert hits and hits[0].title == "稻瘟病防治"
