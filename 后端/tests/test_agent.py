"""Agent 编排单元测试（用假 LLM 验证完整流水线，不依赖真实 API）。"""
from __future__ import annotations

import asyncio
import json

from app.schemas import AskRequest
from app.services.agent import AnalysisAgent
from app.services.data_source import InMemoryRiceDataSource
from app.tools import build_tool_registry


class FakeLlm:
    """按调用顺序返回预设响应，记录调用次数。"""

    def __init__(self, responses: list[dict]) -> None:
        self._responses = responses
        self.calls = 0

    async def chat(self, messages, *, tools=None, temperature=None) -> dict:
        response = self._responses[self.calls]
        self.calls += 1
        return response


def _submit(content: dict) -> dict:
    return {
        "choices": [
            {
                "message": {
                    "content": "",
                    "tool_calls": [
                        {
                            "id": "call_1",
                            "type": "function",
                            "function": {
                                "name": "submit_answer",
                                "arguments": json.dumps(content, ensure_ascii=False),
                            },
                        }
                    ],
                }
            }
        ]
    }


def _run(request: AskRequest, llm: FakeLlm):
    agent = AnalysisAgent(llm, build_tool_registry(InMemoryRiceDataSource()))
    return asyncio.run(agent.analyze(request))


def test_text_only_direct_submit_single_call() -> None:
    llm = FakeLlm(
        [
            _submit(
                {
                    "chart_config": {
                        "chart_type": "line",
                        "x_field": "year",
                        "y_field": "yield",
                        "title": "分析",
                    },
                    "labels": [],
                    "values": [],
                    "summary": "提高产量的建议……",
                    "source": "AI 分析",
                }
            )
        ]
    )
    result = _run(AskRequest(question="怎么提高产量？"), llm)

    assert result.response.labels == []
    assert llm.calls == 1
    assert [s.phase.value for s in result.steps] == ["understanding", "computing"]


def test_data_query_then_answer_two_calls() -> None:
    first = {
        "choices": [
            {
                "message": {
                    "content": "",
                    "tool_calls": [
                        {
                            "id": "call_1",
                            "type": "function",
                            "function": {
                                "name": "query_yield",
                                "arguments": json.dumps(
                                    {"start_year": 2000, "end_year": 2001}
                                ),
                            },
                        }
                    ],
                }
            }
        ]
    }
    second = _submit(
        {
            "chart_config": {
                "chart_type": "line",
                "x_field": "year",
                "y_field": "yield",
                "title": "趋势",
            },
            "labels": [2000, 2001],
            "values": [205000, 210000],
            "summary": "上升",
            "source": "统计局",
        }
    )
    llm = FakeLlm([first, second])
    result = _run(AskRequest(question="2000 到 2001 年产量"), llm)

    assert llm.calls == 2
    assert result.response.labels == [2000, 2001]
    assert [s.phase.value for s in result.steps] == [
        "understanding",
        "querying",
        "computing",
        "rendering",
    ]


def _run_with_fallback(request: AskRequest, llm):
    """带降级引擎的 Agent：模拟真实模型失败时用确定性引擎补图。"""
    from app.services.demo import DemoAnswerer
    from app.services.rag import KNOWLEDGE_DOCUMENTS, RagRetriever

    data = InMemoryRiceDataSource()
    retriever = RagRetriever(KNOWLEDGE_DOCUMENTS)
    agent = AnalysisAgent(
        llm,
        build_tool_registry(data, retriever),
        fallback=DemoAnswerer(data, retriever),
    )
    return asyncio.run(agent.analyze(request))


def test_fallback_fills_chart_when_model_returns_empty() -> None:
    """模型只吐文字没出图（数据类问题）时，兜底补一张图，labels 非空。"""
    chitchat = {
        "choices": [{"message": {"content": "正在查询延边州产量数据……", "tool_calls": []}}]
    }
    llm = FakeLlm([chitchat, chitchat])

    result = _run_with_fallback(AskRequest(question="2016 到 2025 年产量趋势"), llm)

    assert result.response.labels, "数据类问题应被兜底补齐图表"
    assert len(result.response.values) == len(result.response.labels)


def test_fallback_does_not_force_chart_for_knowledge_question() -> None:
    """知识类问题（稻瘟病防治）本不该出图，兜底不得硬塞图表。"""
    chitchat = {
        "choices": [{"message": {"content": "请查阅当地农技部门发布的防治指南。", "tool_calls": []}}]
    }
    llm = FakeLlm([chitchat, chitchat])

    result = _run_with_fallback(AskRequest(question="稻瘟病怎么防治"), llm)

    assert result.response.labels == [], "知识类问题不应被兜底塞图"


def test_fallback_keeps_model_answer_when_chart_present() -> None:
    """模型已正常出图时，兜底完全不介入，保留模型自己的数据。"""
    llm = FakeLlm(
        [
            _submit(
                {
                    "chart_config": {
                        "chart_type": "bar",
                        "x_field": "city",
                        "y_field": "yield",
                        "title": "对比",
                    },
                    "labels": ["长春市"],
                    "values": [141.68],
                    "summary": "长春市 141.68 万吨",
                    "source": "统计公报",
                }
            )
        ]
    )

    result = _run_with_fallback(AskRequest(question="各市州产量对比"), llm)

    assert result.response.labels == ["长春市"]
    assert result.response.values == [141.68]


def test_fallback_rejects_wrong_region_chart() -> None:
    """问通化却模型没出图时，不能套用延边趋势图（张冠李戴），改为只给文字。"""
    chitchat = {
        "choices": [
            {"message": {"content": "通化市近年产量有所下降，具体原因需结合当年农情核实。", "tool_calls": []}}
        ]
    }
    llm = FakeLlm([chitchat, chitchat])

    result = _run_with_fallback(AskRequest(question="通化市为什么产量下降"), llm)

    # 问通化：可以出图，但必须是通化自己的逐年数据，绝不能张冠李戴成延边
    assert result.response.labels, "问通化应能用通化真实数据兜底出图"
    assert "延边" not in (result.response.summary or ""), "回答里不应出现延边"
    title = result.response.chart_config.title if result.response.chart_config else ""
    assert "通化" in title, "图表标题应指向通化"


def test_fallback_allows_yanbian_chart() -> None:
    """问延边（兜底引擎擅长的地区）时，兜底应正常补图。"""
    chitchat = {
        "choices": [{"message": {"content": "正在查询延边产量……", "tool_calls": []}}]
    }
    llm = FakeLlm([chitchat, chitchat])

    result = _run_with_fallback(AskRequest(question="延边州 2016 到 2025 年产量趋势"), llm)

    assert result.response.labels, "问延边应能兜底出图"


def test_fallback_replaces_monologue_with_clean_summary() -> None:
    """模型只吐「我需要…让我再查…」独白时，兜底应用干净结论，不把过程当答案。"""
    monologue = {
        "choices": [
            {"message": {"content": "我需要对比近年产量变化，让我再查询2021到2024年的数据。", "tool_calls": []}}
        ]
    }
    llm = FakeLlm([monologue, monologue])

    result = _run_with_fallback(AskRequest(question="2016 到 2025 年产量趋势"), llm)

    assert result.response.labels, "应兜底出图"
    assert "我需要" not in (result.response.summary or ""), "不应把思考独白当答案"
    assert "让我" not in (result.response.summary or "")
