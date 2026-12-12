"""演示模式（未配置 LLM_API_KEY）应答测试。

核心断言：问题与回答必须对得上——不能再用一张固定的产量趋势图回答病虫害问题。
"""
from __future__ import annotations

import asyncio

from app.schemas import AskRequest
from app.services.agent import AnalysisAgent
from app.services.data_source import InMemoryRiceDataSource
from app.services.demo import DemoAnswerer
from app.services.rag import KNOWLEDGE_DOCUMENTS, RagRetriever
from app.tools import build_tool_registry


class _NoLlm:
    """演示模式下不允许触碰大模型，被调用即失败。"""

    async def chat(self, *args, **kwargs):  # noqa: ANN002, ANN003
        raise AssertionError("演示模式不应调用大模型")


def _agent() -> AnalysisAgent:
    data = InMemoryRiceDataSource()
    retriever = RagRetriever(KNOWLEDGE_DOCUMENTS)
    return AnalysisAgent(
        _NoLlm(),  # type: ignore[arg-type]
        build_tool_registry(data, retriever),
        demo=DemoAnswerer(data, retriever),
    )


def _answer(question: str):
    return asyncio.run(_agent().analyze(AskRequest(question=question)))


def test_knowledge_question_gets_knowledge_answer() -> None:
    result = _answer("稻瘟病怎么防治?")

    assert result.response.demo is True
    assert result.response.labels == []  # 知识问答不出图
    assert "稻瘟病" in result.response.summary
    assert "施药" in result.response.summary
    assert "病虫害" in (result.response.source or "")
    # 绝不能把产量趋势当成答案
    assert "倒 U 型" not in result.response.summary
    assert "万吨" not in result.response.summary


def test_trend_question_states_missing_data_instead_of_faking() -> None:
    """延边逐年序列已清空：趋势问题必须如实说明，不能凭空画一条曲线。"""
    result = _answer("2016 到 2025 年产量趋势")

    assert result.response.labels == []
    assert "还没有补进数据表" in result.response.summary
    assert "各市州产量对比" in result.response.summary


def test_city_question_uses_city_axis() -> None:
    result = _answer("各市州产量对比")

    assert result.response.chart_config.x_field.value == "city"
    # 延边州 2025 年数据待补，只剩七个市州进入对比
    assert len(result.response.labels) == 7
    assert "延边州" not in result.response.labels
    assert "白城" in result.response.summary
    assert "待补" in result.response.summary


def test_greeting_gets_text_only() -> None:
    result = _answer("你好")

    assert result.response.labels == []
    assert "助手" in result.response.summary


def test_out_of_scope_question_states_boundary() -> None:
    result = _answer("今天天气怎么样")

    assert result.response.labels == []
    assert "不在我的资料范围内" in result.response.summary


def test_subsidy_question_keeps_application_details() -> None:
    result = _answer("稻谷补贴怎么申请")

    assert result.response.labels == []
    assert "补贴" in result.response.summary
    assert "申报" in result.response.summary


def test_revenue_question_explains_missing_series() -> None:
    result = _answer("稻谷产值怎么估算的")

    assert result.response.labels == []
    assert "2.6" in result.response.summary
    assert "补进数据表" in result.response.summary


def test_stream_emits_steps_deltas_and_result() -> None:
    async def collect():
        events = []
        async for event in _agent().analyze_stream(AskRequest(question="稻瘟病怎么防治?")):
            events.append(event)
        return events

    events = asyncio.run(collect())

    assert events[0]["type"] == "step"
    assert any(event["type"] == "delta" for event in events)
    assert events[-1]["type"] == "result"
    assert events[-1]["response"].demo is True
    joined = "".join(event["text"] for event in events if event["type"] == "delta")
    assert "稻瘟病" in joined
