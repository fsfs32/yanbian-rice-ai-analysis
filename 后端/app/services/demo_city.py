"""市州数据类回答：点名市州匹配、单市逐年产量、各市州对比、减产成因兜底。

从 DemoAnswerer 里拆出，因为它与「知识类回答」「意图判断」职责不同：
- 数据类市州回答只依赖内置数据源 + 知识库（做成因兜底），不碰大模型；
- 拆出来后 DemoAnswerer 只负责「意图分流 + 知识类回答」，各司其职。
"""
from __future__ import annotations

import re
from typing import Any

from ..schemas import AskResponse, ChartConfig, ChartType, Field
from . import region_data
from .demo_common import _KNOWLEDGE_SCORE_FLOOR, _SENTENCE_SPLIT, text_answer
from .rag import RagRetriever

# 分析类提问（问原因 / 要建议）：兜底不能只念数据，要结合知识库给排查方向
_ANALYSIS_INTENT = re.compile(
    r"为什么|为何|原因|怎么回事|建议|怎么办|应对|措施|怎么防|怎么治|如何应对|如何防"
)

# 减产排查用到的通用农技主题（主题词用于从命中文档里挑相关句子）
_CAUSE_TOPICS: tuple[tuple[str, str], ...] = (
    ("低温冷害", "低温 冷害 水层"),
    ("病虫害", "稻瘟病 防治 用药"),
    ("施肥管理", "施肥 氮肥 钾肥"),
)


def match_city(question: str) -> Any:
    """识别问题点名的市州（用全称或简称匹配九市州名录）。"""
    for spec in region_data.JILIN_CITIES:
        if spec.short_name in question or spec.name in question:
            return spec
    return None


def cause_and_advice(retriever: RagRetriever, docs: dict[str, dict[str, str]]) -> list[str]:
    """用知识库组织「可能的减产因素 + 应对要点」（分析类问题的兜底）。

    措辞必须克制：这是通用农技知识（低温冷害防御、病虫害防治、水层管理等），
    不能断言就是该市当年实际原因。只给出「排查方向 + 应对参考」，
    并注明需结合当年统计公报与农情核实，不做因果定论。
    """
    blocks: list[str] = []
    sources: list[str] = []
    for label, query in _CAUSE_TOPICS:
        hits = retriever.search(query, 3)
        if not hits or hits[0].score < _KNOWLEDGE_SCORE_FLOOR:
            continue
        top = hits[0]
        content = (docs.get(top.title) or {}).get("content") or top.content
        sentences = [s.strip() for s in _SENTENCE_SPLIT.split(content) if s.strip()]
        keywords = query.split()
        picked = [s for s in sentences if any(k in s for k in keywords)]
        excerpt = ""
        for sentence in picked or sentences:
            if excerpt and len(excerpt) + len(sentence) > 90:
                break
            excerpt += sentence
            if len(excerpt) >= 90:
                break
        if not excerpt:
            continue
        blocks.append(f"{label}：{excerpt}")
        sources.append(f"《{top.title}》")

    if not blocks:
        return []

    lines = [
        "可能的减产因素与应对要点（通用农技知识，具体成因需结合当年统计公报与农情核实）："
    ]
    lines.extend(f"{i}. {block}" for i, block in enumerate(blocks, 1))
    lines.append("来源：" + "、".join(dict.fromkeys(sources)))
    return lines


def answer_single_city(
    name: str,
    code: str,
    question: str,
    *,
    retriever: RagRetriever,
    docs: dict[str, dict[str, str]],
) -> tuple[AskResponse, str, str]:
    """某个市州的逐年产量（真实数据出图），并识别明显骤降/连降。"""
    rows = region_data.series(code)
    if len(rows) < 2:
        return (
            text_answer(f"{name}的逐年产量数据尚未录入，暂时画不出趋势。"),
            "查询数据",
            f"查询内置数据源：{name}逐年产量（无数据）",
        )

    labels: list[str | int] = [row.year for row in rows]
    values = [round(row.yield_wan_t or 0.0, 2) for row in rows]

    # 找最大单年跌幅，作为结论里的重点（如通化 2020 −31.2%）
    worst_drop: tuple[int, float, float, float] | None = None
    for prev, cur in zip(rows, rows[1:], strict=False):
        if not prev.yield_wan_t or cur.yield_wan_t is None:
            continue
        change = (cur.yield_wan_t - prev.yield_wan_t) / prev.yield_wan_t * 100
        if worst_drop is None or change < worst_drop[3]:
            worst_drop = (cur.year, prev.yield_wan_t, cur.yield_wan_t, change)

    first, last = values[0], values[-1]
    parts = [
        f"{name} {labels[0]}—{labels[-1]} 年稻谷产量从 {first:.2f} 万吨变为 {last:.2f} 万吨。"
    ]
    if worst_drop and worst_drop[3] <= -5:
        y, pv, cv, change = worst_drop
        parts.append(
            f"其中 {y} 年降幅最明显：由上年 {pv:.2f} 万吨降至 {cv:.2f} 万吨"
            f"（{change:.1f}%）。"
        )
    peak = max(rows, key=lambda row: row.yield_wan_t or 0.0)
    if peak.year != labels[-1]:
        parts.append(
            f"历史峰值为 {peak.year} 年 {peak.yield_wan_t:.2f} 万吨，"
            f"当前较峰值 {(last - (peak.yield_wan_t or 0)) / (peak.yield_wan_t or 1) * 100:+.1f}%。"
        )
    if _ANALYSIS_INTENT.search(question):
        advice = cause_and_advice(retriever, docs)
        if advice:
            parts.extend(advice)
            parts.append(
                "另外，播种面积变化、统计口径修订等非农技因素也会造成年度数据波动，"
                "建议对照当年市州统计公报核实。"
            )
        else:
            parts.append(
                "公开数据只提供年度产量，具体成因（低温冷害、病害、面积调减、统计口径修订等）"
                "需结合当年公报与农情核实，这里不做主观推测。"
            )

    response = AskResponse(
        chart_config=ChartConfig(
            chart_type=ChartType.LINE,
            x_field=Field.YEAR,
            y_field=Field.YIELD,
            title=f"{name} 稻谷产量 {labels[0]}—{labels[-1]}",
        ),
        labels=labels,
        values=values,
        summary="\n".join(parts),
        source="吉林省统计局：各市州《国民经济和社会发展统计公报》及《吉林统计年鉴》",
        followups=[f"{name}产量为什么变化", "各市州产量对比", "白山市为什么没有单列稻谷"],
        demo=True,
    )
    return response, "查询数据", f"查询内置数据源：{name}逐年产量（{len(rows)} 个年度）"


def answer_cities(data_source: Any) -> tuple[AskResponse, str, str]:
    """各市州 2025 年稻谷产量对比（真实数据出图）。"""
    payload = data_source.query_cities(2025)
    cities = payload.get("cities") or []
    labels = [item["name"] for item in cities]
    values = [round(float(item["yield"]), 2) for item in cities]
    if not cities:
        return (
            text_answer("该年份暂无官方公布的分市州产量数据（已收录 2016—2025 年）。"),
            "查询数据",
            "查询内置数据源：分市州产量（无数据）",
        )

    top_name = labels[0]
    top_value = values[0]
    yanbian_rank = labels.index("延边州") + 1 if "延边州" in labels else None
    tail = (
        f"延边州为 {values[labels.index('延边州')]:.2f} 万吨，排在第 {yanbian_rank} 位。"
        if yanbian_rank
        else ""
    )
    summary = (
        f"2025 年吉林省各市州稻谷产量中，{top_name}最高，为 {top_value:.2f} 万吨；"
        f"{tail}"
        "白山市公报只公布谷物合计、未单列稻谷，未纳入本次对比。"
    )
    response = AskResponse(
        chart_config=ChartConfig(
            chart_type=ChartType.BAR,
            x_field=Field.CITY,
            y_field=Field.YIELD,
            title="2025 年吉林省各市州稻谷产量对比",
        ),
        labels=labels,
        values=values,
        summary=summary,
        source="吉林省统计局：各市州《国民经济和社会发展统计公报》（2025 年）",
        followups=["各市州产量差距有多大", "产量最高的市是哪个", "白山市为什么没有单列稻谷"],
        demo=True,
    )
    return response, "查询数据", f"查询内置数据源：2025 年 {len(cities)} 个市州产量"
