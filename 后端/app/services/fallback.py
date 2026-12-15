"""模型没出图时的确定性兜底：补图、地区一致性闸门与「答案归属」判定。

把兜底从编排器（``AnalysisAgent``）里拆出来，是因为两件事不该混在一起：
编排器负责「调用模型与工具」，这里负责「模型没给出结构化答案时怎么办」。

判定用**结构化信号**（``ModelOutcome.submitted``：模型是否按契约通过
``submit_answer`` / JSON 提交过），不再依赖「开头 60 字里有没有『我需要』」
这类关键词猜测——模型换个说法就漏判，正常回答也可能被误杀。
"""
from __future__ import annotations

from dataclasses import dataclass

from ..core.logging import logger
from ..schemas import AskRequest, AskResponse
from . import region_data
from .demo import DemoAnswerer

# 地区闸门拒绝兜底时给用户的诚实说明（不硬造答案）
HONEST_NOTE = (
    "这个问题需要按该市州的逐年数据核对。"
    "可以问「各市州产量对比」或换一种更具体的问法。"
)


@dataclass(frozen=True)
class ModelOutcome:
    """模型本轮输出的结构化程度。

    ``submitted`` 表示模型是否按契约通过 ``submit_answer``（或等价 JSON）提交了
    结构化答案。未提交时 summary 来自它的自由文本——多轮工具调用中途停下时，
    这段文字往往只是「我接下来要查…」的独白，不能当答案展示。
    """

    submitted: bool


def maybe_fallback(
    request: AskRequest,
    response: AskResponse,
    *,
    fallback: DemoAnswerer | None,
    outcome: ModelOutcome,
) -> AskResponse:
    """模型没出图时，用确定性引擎补一张图（仅对数据类问题生效）。

    这不是「绕过模型」：模型正常产出图表时本方法直接返回原响应、完全不介入。
    只有当模型多轮后仍未提交有效 labels/values（常见于第三方代理的
    Function Calling 不稳定）时，才按同一份数据源、同一套口径重新组织图表，
    保证「用户永远看得到图」。

    纯知识类问题（如稻病防治）本就不该出图：此时兜底引擎返回的同样是纯文字，
    直接沿用模型原文，不会被硬塞一张无关的图。
    """
    if fallback is None or request.csv is not None:
        return response
    if response.labels:
        return response  # 模型已给出图表，无需兜底

    try:
        stub = fallback.answer(request)
    except Exception:  # noqa: BLE001  兜底自身失败绝不能影响主链路
        logger.exception("fallback engine failed; keep model response")
        return response
    stub_response = stub.response
    if not stub_response.labels:
        # 兜底引擎也认为此题不出图（纯知识/政策类），保留模型的文字结论
        return response

    # 地区一致性闸门：兜底引擎如果给的图与问题点名的市州对不上，
    # 就是「问通化、给延边」的张冠李戴，比不出图更糟。宁可只给文字 + 诚实说明。
    if not region_matches(request.question, stub_response):
        summary = (response.summary or "").strip()
        if not outcome.submitted or not summary:
            # 未按契约提交 → 自由文本可能只是思考独白，换成诚实说明
            summary = HONEST_NOTE
        return response.model_copy(update={"summary": summary})

    # 数据类问题：用兜底图表数据。
    # 模型按契约提交过才保留它的结论；没提交（自由文本/独白）就用兜底的干净结论。
    model_summary = (response.summary or "").strip()
    summary = model_summary if outcome.submitted and model_summary else stub_response.summary
    return stub_response.model_copy(update={"summary": summary})


def region_matches(question: str, stub: AskResponse) -> bool:
    """问题的目标地区是否与兜底图表一致。

    兜底引擎会按问题里点名的市州出图；若点名的市州没有出现在兜底结果的
    标题/小结里，判为不匹配，调用方应放弃兜底，避免张冠李戴。
    """
    mentioned = {
        spec.short_name
        for spec in region_data.JILIN_CITIES
        if spec.short_name in question or spec.name in question
    }
    if not mentioned:
        return True  # 没点名具体市州（如「产量趋势」），可用兜底
    if mentioned == {"延边州"}:
        return True  # 问的就是延边，兜底直接支持

    haystack = " ".join(
        [
            stub.chart_config.title if stub.chart_config else "",
            stub.summary or "",
        ]
    )
    return any(name in haystack for name in mentioned)
