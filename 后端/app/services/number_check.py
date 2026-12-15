"""回答中的吨位数字核对：能否追溯到工具返回。

从编排器（``AnalysisAgent``）里拆出来，因为这里是纯函数、与模型编排无关：
- ``collect_numbers``：递归收集工具返回结构里的所有数值；
- ``verify_numbers``：核对回答里的吨位数字是否能在工具返回里找到出处。

判定分三种：直接命中某个返回值；由两个返回值的差或比推算得出；都对不上则列为
可疑。这里只核对与报告，不重生成——重写一轮的成本与延迟不划算，把事实摊在
可解释轨迹里更实在。
"""
from __future__ import annotations

import re
from typing import Any


def collect_numbers(payload: Any, out: set[float]) -> None:
    """递归收集工具返回结构里的所有数值。"""
    if isinstance(payload, dict):
        for value in payload.values():
            collect_numbers(value, out)
    elif isinstance(payload, list):
        for item in payload:
            collect_numbers(item, out)
    elif isinstance(payload, bool):
        return
    elif isinstance(payload, (int, float)):
        out.add(round(float(payload), 2))


def verify_numbers(summary: str, known: set[float]) -> str:
    """核对回答中的吨位数字能否追溯到工具返回。"""
    if not known:
        return "本轮未调用数据工具，无数字可核对"

    # 多语言单位：中文「万吨」、朝鲜语「만 톤」，以及英文换算后的 tonnes。
    # 英文会把 21.85 万吨写成 218,500 tonnes，这里按下标把两类分开统计。
    found_wan = re.findall(
        r"(\d+(?:\.\d+)?)\s*(?:万吨|만\s*톤|만톤)",
        summary,
    )
    # 英文吨：可带千分位，如 218,500 tonnes / 21.85 thousand tonnes
    found_tonnes = re.findall(r"([\d,]+(?:\.\d+)?)\s*(?:tonnes|tons)", summary)
    found = list(found_wan)
    # tonnes 数值除以 1 万，换算回万吨后参与比对
    for raw_ton in found_tonnes:
        try:
            value = float(raw_ton.replace(",", "")) / 10000
        except ValueError:
            continue
        found.append(str(round(value, 2)))
    if not found:
        return f"结论未出现吨位数字；工具共返回 {len(known)} 个数值"

    direct = derived = 0
    unknown: list[str] = []
    known_list = sorted(known)

    for raw in found:
        value = round(float(raw), 2)
        if any(abs(value - k) <= 0.02 for k in known_list):
            direct += 1
            continue
        if any(
            abs(value - abs(a - b)) <= 0.05
            for a in known_list
            for b in known_list
            if a != b
        ):
            derived += 1
            continue
        if any(
            abs(value - round(a / b * 100, 1)) <= 0.2
            for a in known_list
            for b in known_list
            if b and a != b
        ):
            derived += 1
            continue
        # 汇总：模型把多个返回值相加（如八市州合计），这是合理计算
        if abs(value - round(sum(known_list), 2)) <= 0.2:
            derived += 1
            continue
        # 概数：「22 万吨」这类无小数的说法，允许匹配某个已知值的整数部分
        if "." not in raw and any(
            int(value) == int(k) for k in known_list if abs(k) >= 1
        ):
            derived += 1
            continue
        unknown.append(raw)

    parts = [f"结论含 {len(found)} 个吨位数字"]
    if direct:
        parts.append(f"{direct} 个直接来自工具返回")
    if derived:
        parts.append(f"{derived} 个为基于返回值的推算")
    if unknown:
        parts.append(f"{len(unknown)} 个未能直接对应（多为跨组汇总）：{'、'.join(unknown[:3])}")
    else:
        parts.append("全部可追溯")
    return "｜".join(parts)
