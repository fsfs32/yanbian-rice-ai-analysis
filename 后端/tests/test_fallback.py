"""兜底模块单元测试：结构化判定（ModelOutcome）与地区一致性闸门。"""
from __future__ import annotations

from app.schemas import AskRequest, AskResponse
from app.services import fallback as fb
from app.services.data_source import InMemoryRiceDataSource
from app.services.demo import DemoAnswerer
from app.services.rag import KNOWLEDGE_DOCUMENTS, RagRetriever


def _answerer() -> DemoAnswerer:
    return DemoAnswerer(InMemoryRiceDataSource(), RagRetriever(KNOWLEDGE_DOCUMENTS))


def _text_only(summary: str) -> AskResponse:
    return AskResponse.text_only(summary)


def test_no_fallback_engine_returns_response_untouched() -> None:
    response = _text_only("模型自己的回答")
    out = fb.maybe_fallback(
        AskRequest(question="2016 到 2025 年产量趋势"),
        response,
        fallback=None,
        outcome=fb.ModelOutcome(submitted=False),
    )
    assert out is response


def test_model_with_chart_not_interfered() -> None:
    response = AskResponse(
        chart_config={"chart_type": "bar", "x_field": "city", "y_field": "yield", "title": "模型图"},
        labels=["长春市"],
        values=[141.68],
        summary="模型出图了",
        source="AI 分析",
    )
    out = fb.maybe_fallback(
        AskRequest(question="各市州产量对比"),
        response,
        fallback=_answerer(),
        outcome=fb.ModelOutcome(submitted=True),
    )
    assert out is response
    assert out.summary == "模型出图了"


def test_submitted_model_summary_is_kept_when_fallback_fills_chart() -> None:
    """模型按契约提交过（submitted=True）但没图：补图，同时保留模型结论。"""
    response = _text_only("模型认真写出来的结论")
    out = fb.maybe_fallback(
        AskRequest(question="2016 到 2025 年产量趋势"),
        response,
        fallback=_answerer(),
        outcome=fb.ModelOutcome(submitted=True),
    )
    assert out.labels, "应补上图"
    assert out.summary == "模型认真写出来的结论"


def test_unsubmitted_free_text_is_replaced_by_stub_summary() -> None:
    """未按契约提交（自由文本，可能是思考独白）：图表与结论都用兜底的。"""
    response = _text_only("我需要先查询一下就断了")
    out = fb.maybe_fallback(
        AskRequest(question="2016 到 2025 年产量趋势"),
        response,
        fallback=_answerer(),
        outcome=fb.ModelOutcome(submitted=False),
    )
    assert out.labels, "应补上图"
    assert "我需要" not in out.summary
    assert "年稻谷产量" in out.summary or "万吨" in out.summary


def test_region_gate_rejects_wrong_city_chart() -> None:
    """问题点名了某市州、兜底却画了别的区域 → 放弃兜底，不张冠李戴。"""
    yanbian = AskResponse(
        chart_config={"chart_type": "line", "x_field": "year", "y_field": "yield",
                      "title": "延边州 稻谷产量 2016—2025"},
        labels=[2016, 2017],
        values=[17.35, 18.0],
        summary="延边州 2016—2017 年稻谷产量",
        source="统计公报",
    )

    class _YanbianOnlyFallback:
        @staticmethod
        def answer(_request: object) -> object:
            class _Stub:
                response = yanbian

            return _Stub()

    response = _text_only("我需要先查一下")
    out = fb.maybe_fallback(
        AskRequest(question="通化市为什么产量下降"),
        response,
        fallback=_YanbianOnlyFallback(),  # type: ignore[arg-type]
        outcome=fb.ModelOutcome(submitted=False),
    )
    assert out.labels == []
    assert out.summary == fb.HONEST_NOTE


def test_region_matches_unit() -> None:
    stub = AskResponse(
        chart_config={"chart_type": "line", "x_field": "year", "y_field": "yield",
                      "title": "通化市 稻谷产量 2016—2025"},
        labels=[2025],
        values=[38.2],
        summary="通化市 2025 年产量 38.20 万吨",
        source="统计公报",
    )
    assert fb.region_matches("2016 到 2025 年产量趋势", stub) is True  # 未点名地区
    assert fb.region_matches("延边州产量走势", stub) is True  # 问延边
    assert fb.region_matches("通化市为什么下降", stub) is True  # 兜底覆盖通化
    assert fb.region_matches("四平市为什么下降", stub) is False  # 兜底没覆盖四平
