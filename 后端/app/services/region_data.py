"""吉林省分市州产量数据：CSV 单一数据源。

为什么单独抽一层：
- 扩到全省后，数据条数会随市州、年份增长，继续硬编码在 `data_source.py` 里
  既难维护，也无法让「地图」和「问答工具」共用同一份口径；
- 这里只做「读 CSV → 返回带类型的记录」，不掺任何业务判断；
- 缺值（如白山市未单列稻谷）以空字符串入表、读出来是 ``None``，
  调用方必须显式处理，避免用 0 或估算值把图表填满。

数据替换方式：改这张 CSV 即可，字段保持 `level / region_code / region_name /
short_name / year / yield_wan_t / note / parent_code`。新增年份、补某个市州的
逐年序列、录入下辖县产量，都只是追加行，无需改代码。
（`parent_code` 只有 `level=county` 的行需要填，写所属市州的代码，如 220100。）
"""
from __future__ import annotations

import csv
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

# 数据来源：各市州《国民经济和社会发展统计公报》，全省产量取省统计局口径。
# 白山市 2025 年只公布谷物合计，未单列稻谷，故 yield 为空，不参与排名与合计。
SOURCE = "吉林省统计局：各市州《国民经济和社会发展统计公报》及《吉林统计年鉴》（2016—2025 年）"

# 全省口径与「已公布市州合计」的差额，页面上必须显式说明来源
PROVINCE_NOTE = (
    "全省产量为省统计局口径；2017 年起分市州采用《吉林统计年鉴》最终核实数。"
    "2016 年差额主要来自省属农场等未分市部分；2020 年起差额主要为省直管县梅河口市"
    "未计入通化市（2025 年白山市只公布谷物合计，也未计入）。"
    "公主岭市 2020 年由四平市划归长春市。当年未公布绝对量的市州标为「未公布」，"
    "不计入已公布合计。"
)

_DATA_FILE = Path(__file__).resolve().parent.parent / "data" / "jilin_rice.csv"

# 名录里有、但该年份 CSV 没有对应行的市州统一用这句话
MISSING_NOTE = "该年份暂无官方公布的产量数据"

# 延边州行政区划代码：逐年序列直接来自 CSV（2016—2025）
YANBIAN_CODE = "222400"

# 九市州均有县级边界（前端 public/geo/counties_<code>.json）；
# 具体某年是否有数据由 has_county_data() 判断，避免把「该年未公布」误判成「不能下钻」
DRILLABLE_CITY_CODES: tuple[str, ...] = (
    "220100",
    "220200",
    "220300",
    "220400",
    "220500",
    "220600",
    "220700",
    "220800",
    "222400",
)

# 县级数据尚未录入时，界面上统一用这句话
COUNTY_MISSING_NOTE = "县级产量尚未录入，录入后会自动出现在这里"


@dataclass(frozen=True)
class CitySpec:
    """吉林省九市州的固定名录。

    名录写在代码里、数据写在 CSV 里：一个市州「还没补数据」和「不是吉林省的市」
    是两件事，必须分得开 —— 地图要按名录把九个市州都画出来，没数据的标「未公布」，
    不能因为它没有行就从地图上消失。
    """

    code: str
    name: str
    short_name: str


JILIN_CITIES: tuple[CitySpec, ...] = (
    CitySpec("220100", "长春市", "长春市"),
    CitySpec("220200", "吉林市", "吉林市"),
    CitySpec("220300", "四平市", "四平市"),
    CitySpec("220400", "辽源市", "辽源市"),
    CitySpec("220500", "通化市", "通化市"),
    CitySpec("220600", "白山市", "白山市"),
    CitySpec("220700", "松原市", "松原市"),
    CitySpec("220800", "白城市", "白城市"),
    CitySpec("222400", "延边朝鲜族自治州", "延边州"),
)


@dataclass(frozen=True)
class RegionYield:
    """一条分地区产量记录；``yield_wan_t`` 为 None 表示官方未公布或数据待补。"""

    level: str
    code: str
    name: str
    short_name: str
    year: int
    yield_wan_t: float | None
    note: str
    # 仅 level=county 时填写：所属市州的行政区划代码
    parent_code: str = ""

    @property
    def published(self) -> bool:
        """是否有可用产量（False 时图表必须显示为「未公布」而不是 0）。"""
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
                    parent_code=(raw.get("parent_code") or "").strip(),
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
    """按九市州名录返回指定年份的记录。

    名录里有、CSV 里没有的市州会补成 ``yield_wan_t=None`` 的记录，
    保证地图上九个市州都在、缺数据的那块显示「未公布」。
    """
    rows = {
        (row.code, row.year): row
        for row in load_regions()
        if row.level == "city"
    }
    result: list[RegionYield] = []
    for spec in JILIN_CITIES:
        row = rows.get((spec.code, year))
        if row is None:
            result.append(
                RegionYield(
                    level="city",
                    code=spec.code,
                    name=spec.name,
                    short_name=spec.short_name,
                    year=year,
                    yield_wan_t=None,
                    note=MISSING_NOTE,
                )
            )
        else:
            result.append(row)
    return result


def series(code: str) -> list[RegionYield]:
    """某个市州的逐年序列（只取有数值的年份，按年份升序）。"""
    rows = [
        row
        for row in load_regions()
        if row.level == "city" and row.code == code and row.yield_wan_t is not None
    ]
    return sorted(rows, key=lambda row: row.year)


def counties(parent_code: str, year: int) -> list[RegionYield]:
    """某个市州下辖县的产量记录（按产量降序，未公布的排在后面）。

    县的数量与名称以边界数据为准（前端渲染时用 GeoJSON 的县名），
    这里只返回「CSV 里已经录入的县」——没录入就是空列表，不编造。
    """
    rows = [
        row
        for row in load_regions()
        if row.level == "county" and row.parent_code == parent_code and row.year == year
    ]
    return sorted(
        rows,
        key=lambda row: (row.yield_wan_t is None, -(row.yield_wan_t or 0.0), row.name),
    )


def available_years() -> list[int]:
    """已有分市州数据的年份（2016—2025），供前端年份选择器使用。"""
    return sorted({row.year for row in load_regions() if row.level == "city"})


def county_years(parent_code: str) -> list[int]:
    """某市州已有县级数据的年份（含只填了说明、没有数值的县区行）。"""
    return sorted(
        {
            row.year
            for row in load_regions()
            if row.level == "county" and row.parent_code == parent_code
        }
    )


def has_county_data(parent_code: str) -> bool:
    """该市州是否录入过任何年份的县级数据（决定能否下钻）。"""
    return bool(county_years(parent_code))


def county_pending_note(parent_code: str, year: int) -> str:
    """当年县级数据未公布、但其他年份已录入时的说明。"""
    years = county_years(parent_code)
    if not years:
        return COUNTY_MISSING_NOTE
    span = f"{years[0]}—{years[-1]}" if len(years) > 1 else str(years[0])
    return f"{year} 年县级产量待《吉林统计年鉴》公布，可切换到 {span} 年查看"


def published_total(year: int) -> float:
    """已公布市州的产量合计（当年未公布绝对量的市州不参与）。"""
    return round(sum(row.yield_wan_t or 0.0 for row in city_yields(year)), 2)
