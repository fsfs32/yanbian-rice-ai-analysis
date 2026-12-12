"""吉林省分市州产量数据：CSV 单一数据源。

为什么单独抽一层：
- 扩到全省后，数据条数会随市州、年份增长，继续硬编码在 `data_source.py` 里
  既难维护，也无法让「地图」和「问答工具」共用同一份口径；
- 这里只做「读 CSV → 返回带类型的记录」，不掺任何业务判断；
- 缺值（如白山市未单列稻谷）以空字符串入表、读出来是 ``None``，
  调用方必须显式处理，避免用 0 或估算值把图表填满。

数据替换方式：改这张 CSV 即可，字段保持 `level / region_code / region_name /
short_name / year / yield_wan_t / note`。新增年份就追加行，无需改代码。
"""
from __future__ import annotations

import csv
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

# 数据来源：各市州《国民经济和社会发展统计公报》，全省产量取省统计局口径。
# 白山市只公布谷物合计，未单列稻谷，故 yield 为空，不参与排名与合计。
SOURCE = "吉林省统计局：各市州《2025年国民经济和社会发展统计公报》"

# 八市州合计与全省口径的差额（白山等未单列部分），页面上必须显式说明
PROVINCE_NOTE = (
    "全省产量为省统计局口径；白山市公报只公布谷物合计（24.94 万吨），未单列稻谷，"
    "因此地图上标为「未公布」，不计入八市州合计。"
)

_DATA_FILE = Path(__file__).resolve().parent.parent / "data" / "jilin_rice.csv"


@dataclass(frozen=True)
class RegionYield:
    """一条分地区产量记录；``yield_wan_t`` 为 None 表示官方未公布。"""

    level: str
    code: str
    name: str
    short_name: str
    year: int
    yield_wan_t: float | None
    note: str

    @property
    def published(self) -> bool:
        """是否已公布产量（False 时图表必须显示为「未公布」而不是 0）。"""
        return self.yield_wan_t is not None


def _parse_float(raw: str | None) -> float | None:
    text = (raw or "").strip()
    if not text:
        return None
    return float(text)


@lru_cache(maxsize=1)
def load_regions() -> tuple[RegionYield, ...]:
    """读取并缓存全部地区记录（进程内只读一次）。"""
    if not _DATA_FILE.exists():
        raise FileNotFoundError(f"缺少地区数据文件：{_DATA_FILE}")

    rows: list[RegionYield] = []
    with _DATA_FILE.open("r", encoding="utf-8-sig", newline="") as handle:
        for raw in csv.DictReader(handle):
            rows.append(
                RegionYield(
                    level=(raw.get("level") or "").strip(),
                    code=(raw.get("region_code") or "").strip(),
                    name=(raw.get("region_name") or "").strip(),
                    short_name=(raw.get("short_name") or raw.get("region_name") or "").strip(),
                    year=int((raw.get("year") or "0").strip()),
                    yield_wan_t=_parse_float(raw.get("yield_wan_t")),
                    note=(raw.get("note") or "").strip(),
                )
            )
    return tuple(rows)


def province_yield(year: int) -> float | None:
    """全省产量（万吨）；没有该年份的官方数据时返回 None。"""
    for row in load_regions():
        if row.level == "province" and row.year == year:
            return row.yield_wan_t
    return None


def city_yields(year: int) -> list[RegionYield]:
    """按市州返回指定年份的记录，含未公布项，顺序与 CSV 一致。"""
    return [row for row in load_regions() if row.level == "city" and row.year == year]


def available_years() -> list[int]:
    """已有分市州数据的年份（目前仅 2025 年）。"""
    return sorted({row.year for row in load_regions() if row.level == "city"})


def published_total(year: int) -> float:
    """已公布市州的产量合计（八市州 661.31 万吨）。"""
    return round(sum(row.yield_wan_t or 0.0 for row in city_yields(year)), 2)
