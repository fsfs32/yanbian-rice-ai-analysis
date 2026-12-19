"""演示模式应答器共享的常量与纯函数（供 demo.py 与 demo_city.py 复用）。"""
from __future__ import annotations

import re

from ..schemas import AskResponse, ChartConfig, ChartType, Field

# 按句切分（保留句末标点）
_SENTENCE_SPLIT = re.compile(r"(?<=[。！？])")

# 检索得分低于该值视为「没有命中」，避免用不相关片段硬答
_KNOWLEDGE_SCORE_FLOOR = 5.5


def text_answer(summary: str) -> AskResponse:
    """构造「纯文字回答」：labels/values 为空，来源留空，只靠演示模式标记。"""
    return AskResponse(
        chart_config=ChartConfig(
            chart_type=ChartType.LINE,
            x_field=Field.YEAR,
            y_field=Field.YIELD,
            title="",
        ),
        labels=[],
        values=[],
        summary=summary,
        # 寒暄 / 边界说明没有数据出处，来源留空
        source=None,
        demo=True,
    )
