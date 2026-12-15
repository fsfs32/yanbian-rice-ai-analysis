"""市州产量异常检测：把「哪年哪个地区出了问题」从逐年数据里算出来。

为什么单独一层、而不是交给大模型判断：
- 异常判定必须可复现、可解释——同样的数据必须得到同样的清单，评审要能追问
  「为什么通化被标为高风险」。模型适合解释原因，不适合决定「有没有异常」；
- 规则写成纯函数，直接吃 ``region_data`` 的逐年序列，便于单测覆盖边界。

三条规则（与看板预警区一一对应）：
1. ``drop``    单年同比骤降：相邻两年跌幅 ≥ ``DROP_THRESHOLD_PCT``（高）
2. ``slide``   连续下滑：连续 ≥ ``SLIDE_MIN_YEARS`` 年同比下降（中）
3. ``decline`` 长期偏离：最新一年低于历史峰值 ≥ ``PEAK_DECLINE_PCT``（低）

同一市州可能同时命中多条，全部保留——它们回答的是不同问题
（「哪一年崩了」「是不是一直在跌」「现在比最好的时候差多少」）。
"""
from __future__ import annotations

from dataclasses import dataclass
from functools import lru_cache

from . import region_data

# 单年同比跌幅达到该值即视为「骤降」（高风险）
DROP_THRESHOLD_PCT = 15.0
# 连续同比下降达到该年数即视为「持续下滑」（中风险）
SLIDE_MIN_YEARS = 3
# 连续下滑区间的累计跌幅达到该比例才算问题：连跌多年但只跌 3% 属正常波动，报了没人看
SLIDE_MIN_TOTAL_PCT = 10.0
# 最新一年低于历史峰值达到该比例即视为「长期偏离」（低风险）
PEAK_DECLINE_PCT = 20.0
# 绝对量门槛：产量长期低于该值的市州（如白山市稻谷基数极小）不做百分比预警，
# 小基数下百分比会被放大成噪音，误导判断；只做展示、不进预警清单
MIN_MEANINGFUL_YIELD = 2.0

# 等级排序权重：数字越小越靠前（高→中→低）
LEVEL_ORDER = {"high": 0, "medium": 1, "low": 2}
LEVEL_LABEL = {"high": "高", "medium": "中", "low": "低"}
KIND_LABEL = {"drop": "单年骤降", "slide": "连续下滑", "decline": "低于峰值"}


@dataclass(frozen=True)
class Anomaly:
    """一条产量异常记录。

    ``year`` 是该异常「指向」的年份：骤降指骤降发生年，连续下滑指末年，
    长期偏离指最新年。``detail`` 是一句可直接展示的事实，不含推测。
    """

    code: str
    name: str
    year: int
    kind: str
    level: str
    value: float
    change_pct: float
    detail: str


def _serie_by_city() -> dict[str, list[region_data.RegionYield]]:
    """按市州代码分组的逐年序列（已剔除未公布年份）。"""
    grouped: dict[str, list[region_data.RegionYield]] = {}
    for spec in region_data.JILIN_CITIES:
        rows = region_data.series(spec.code)
        if rows:
            grouped[spec.code] = rows
    return grouped


def _is_meaningful(rows: list[region_data.RegionYield]) -> bool:
    """该市州的产量量级是否足以让百分比有意义（小基数百分比会失真）。"""
    peak = max((row.yield_wan_t or 0.0) for row in rows)
    return peak >= MIN_MEANINGFUL_YIELD


def _detect_drops(code: str, name: str, rows: list[region_data.RegionYield]) -> list[Anomaly]:
    """规则一：相邻两年同比跌幅 ≥ 阈值。"""
    found: list[Anomaly] = []
    for prev, cur in zip(rows, rows[1:], strict=False):
        if prev.yield_wan_t is None or cur.yield_wan_t is None or not prev.yield_wan_t:
            continue
        change = (cur.yield_wan_t - prev.yield_wan_t) / prev.yield_wan_t * 100
        if change <= -DROP_THRESHOLD_PCT:
            found.append(
                Anomaly(
                    code=code,
                    name=name,
                    year=cur.year,
                    kind="drop",
                    level="high",
                    value=cur.yield_wan_t,
                    change_pct=round(change, 1),
                    detail=(
                        f"{cur.year} 年产量 {cur.yield_wan_t:.2f} 万吨，"
                        f"较 {prev.year} 年下降 {abs(change):.1f}%"
                    ),
                )
            )
    return found


def _detect_slides(code: str, name: str, rows: list[region_data.RegionYield]) -> list[Anomaly]:
    """规则二：连续 ≥ N 年同比下降，报最近一段连续下滑。"""
    if len(rows) < SLIDE_MIN_YEARS + 1:
        return []

    # streak 记录当前连续下滑区间的起点下标
    best: tuple[int, int] | None = None
    start = 0
    for i in range(1, len(rows)):
        prev_val = rows[i - 1].yield_wan_t
        cur_val = rows[i].yield_wan_t
        falling = prev_val is not None and cur_val is not None and cur_val < prev_val
        if falling:
            if i - 1 == start:
                start = i - 1
        else:
            if i - start >= SLIDE_MIN_YEARS:
                if best is None or i - start > best[1] - best[0]:
                    best = (start, i)
            start = i
    # 收尾：末尾仍在下滑
    if len(rows) - start >= SLIDE_MIN_YEARS:
        if best is None or len(rows) - start > best[1] - best[0]:
            best = (start, len(rows))

    if best is None:
        return []

    start, end = best
    years = end - start  # 下滑跨越的年数（相邻跌了 years 次）
    last = rows[end - 1]
    first = rows[start]
    if not first.yield_wan_t or last.yield_wan_t is None:
        return []
    total_change = (last.yield_wan_t - first.yield_wan_t) / first.yield_wan_t * 100
    # 连跌多年但累计跌幅很小（如 -0.7%）属正常波动，不报
    if total_change > -SLIDE_MIN_TOTAL_PCT:
        return []
    return [
        Anomaly(
            code=code,
            name=name,
            year=last.year,
            kind="slide",
            level="medium",
            value=last.yield_wan_t,
            change_pct=round(total_change, 1),
            detail=(
                f"{first.year}—{last.year} 年连续 {years} 年下降，"
                f"累计 {(last.yield_wan_t - first.yield_wan_t):+.2f} 万吨"
            ),
        )
    ]


def _detect_declines(code: str, name: str, rows: list[region_data.RegionYield]) -> list[Anomaly]:
    """规则三：最新一年明显低于历史峰值（且当前不是峰值年本身）。"""
    latest = rows[-1]
    if latest.yield_wan_t is None:
        return []
    peak = max(rows, key=lambda row: row.yield_wan_t or 0.0)
    if peak.yield_wan_t is None or not peak.yield_wan_t or peak.year == latest.year:
        return []
    change = (latest.yield_wan_t - peak.yield_wan_t) / peak.yield_wan_t * 100
    if change > -PEAK_DECLINE_PCT:
        return []
    return [
        Anomaly(
            code=code,
            name=name,
            year=latest.year,
            kind="decline",
            level="low",
            value=latest.yield_wan_t,
            change_pct=round(change, 1),
            detail=(
                f"{latest.year} 年 {latest.yield_wan_t:.2f} 万吨，"
                f"低于 {peak.year} 年峰值 {peak.yield_wan_t:.2f} 万吨（{change:.1f}%）"
            ),
        )
    ]


@lru_cache(maxsize=1)
def _detect_all() -> tuple[Anomaly, ...]:
    """扫描并缓存的实现（CSV 只读一次，结果不随时间变化）。"""
    grouped = _serie_by_city()
    result: list[Anomaly] = []
    for spec in region_data.JILIN_CITIES:
        rows = grouped.get(spec.code)
        # 少于两年或量级过小（如白山市稻谷基数极小）不参与百分比预警，
        # 小基数下 0.3→0.27 会被算成 -10%，属噪音而非生产问题
        if not rows or len(rows) < 2 or not _is_meaningful(rows):
            continue
        result.extend(_detect_drops(spec.code, spec.short_name, rows))
        result.extend(_detect_slides(spec.code, spec.short_name, rows))
        result.extend(_detect_declines(spec.code, spec.short_name, rows))

    result.sort(key=lambda item: (LEVEL_ORDER.get(item.level, 9), item.change_pct))
    return tuple(result)


def detect_anomalies() -> list[Anomaly]:
    """扫描全部市州，返回按「等级 → 跌幅」排序的异常清单。

    结果基于只读 CSV、进程内不会变化，故缓存；返回新 list 避免调用方改到缓存。
    """
    return list(_detect_all())
