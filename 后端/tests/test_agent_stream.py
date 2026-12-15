"""流式编排（analyze_stream）的确定性测试：用假流式 LLM 回放真实事件协议。"""
from __future__ import annotations

import asyncio
import json
from collections.abc import AsyncIterator
from typing import Any

from app.schemas import AskRequest
from app.services.agent import AnalysisAgent
from app.services.data_source import InMemoryRiceDataSource
from app.services.demo import DemoAnswerer
from app.services.rag import KNOWLEDGE_DOCUMENTS, RagRetriever
from app.tools import build_tool_registry


class FakeStreamLlm:
    """按轮次回放 chat_stream 事件；不发起任何网络请求。"""

    def __init__(self, rounds: list[list[dict[str, Any]]]) -> None:
        self._rounds = rounds
        self.calls = 0

    async def chat_stream(
        self, messages: list[dict[str, Any]], *, tools: Any = None
    ) -> AsyncIterator[dict[str, Any]]:
        events = self._rounds[self.calls]
        self.calls += 1
        for event in events:
            yield event

    async def chat(self, *args: Any, **kwargs: Any) -> dict[str, Any]:
        raise AssertionError("本测试不应触发非流式 chat 调用")


def _tool_round(name: str, arguments: dict[str, Any], call_id: str = "call_1") -> list[dict]:
    raw = json.dumps(arguments, ensure_ascii=False)
    return [
        {"type": "tool_start", "index": 0, "id": call_id, "name": name},
        {"type": "tool_args", "index": 0, "chunk": raw},
        {
            "type": "done",
            "tool_calls": [
                {"id": call_id, "type": "function", "function": {"name": name, "arguments": raw}}
            ],
            "usage": {"prompt_tokens": 10, "completion_tokens": 5, "total_tokens": 15},
        },
    ]


def _text_round(text: str) -> list[dict]:
    return [{"type": "text", "text": text}, {"type": "done", "tool_calls": []}]


def _agent(llm: FakeStreamLlm) -> AnalysisAgent:
    data = InMemoryRiceDataSource()
    retriever = RagRetriever(KNOWLEDGE_DOCUMENTS)
    return AnalysisAgent(
        llm,  # type: ignore[arg-type]
        build_tool_registry(data, retriever),
        fallback=DemoAnswerer(data, retriever),
    )


async def _collect(agent: AnalysisAgent, question: str) -> list[dict[str, Any]]:
    return [event async for event in agent.analyze_stream(AskRequest(question=question))]


def test_stream_multi_round_tool_then_submit_answer() -> None:
    """真实模型路径：第 1 轮查数据、第 2 轮 submit_answer → 出图 + 轨迹 + 用量。"""
    submit_payload = {
        "chart_config": {
            "chart_type": "bar",
            "x_field": "city",
            "y_field": "yield",
            "title": "2025 年各市州产量对比",
        },
        "labels": ["白城市", "长春市"],
        "values": [189.18, 141.68],
        "summary": "2025 年白城市最高，为 189.18 万吨。",
        "source": "吉林省统计局",
    }
    llm = FakeStreamLlm(
        [
            _tool_round("query_cities", {"year": 2025}),
            _tool_round("submit_answer", submit_payload, call_id="call_2"),
        ]
    )
    events = asyncio.run(_collect(_agent(llm), "2025 年各市州产量对比"))

    kinds = [e["type"] for e in events]
    assert "step" in kinds and "delta" in kinds and "result" in kinds
    result = next(e for e in events if e["type"] == "result")
    assert result["response"].labels == ["白城市", "长春市"]
    assert result["response"].summary == "2025 年白城市最高，为 189.18 万吨。"
    assert result["usage"]["total_tokens"] == 30  # 两轮累计

    step_titles = [s.title for s in result["steps"]]
    assert any("查询数据（第 1 轮）" in t for t in step_titles)
    assert "数据核对" in step_titles


def test_stream_free_text_monologue_falls_back_to_clean_chart() -> None:
    """模型只吐独白（无工具调用）→ 兜底补图且用干净结论，不把独白当答案。"""
    llm = FakeStreamLlm([_text_round("我需要先查一下 2025 年的数据，让我再查询。")])
    events = asyncio.run(_collect(_agent(llm), "2016 到 2025 年产量趋势"))

    result = next(e for e in events if e["type"] == "result")
    assert result["response"].labels, "兜底应补出真实数据图表"
    assert "我需要" not in (result["response"].summary or "")
