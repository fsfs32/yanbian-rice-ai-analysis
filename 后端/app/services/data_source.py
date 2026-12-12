"""数据源抽象与内置实现。

真实数字只能来自数据源查询，禁止让 LLM 编造。这里用「抽象基类 + 内置示例实现」，
后续接入真实数据库 / 统计局 API 时，只需新增一个 DataSource 实现并注入，
工具层无需任何改动。
"""
from __future__ import annotations

from abc import ABC, abstractmethod
from typing import Any

from ..core.exceptions import ToolExecutionError
from . import region_data


# 2025 年吉林省各市州稻谷（水稻）产量，单位：万吨。
# 数据不再硬编码在这里，统一由 app/data/jilin_rice.csv 提供（见 services/region_data.py），
# 保证「地图」与「问答工具」读的是同一份口径。
# 白山市 2025 年未单列稻谷，不在字典里：
# 地图按名录把九个市州都画出来并标「未公布」，问答工具则不把该市放进对比结果。
CITY_YIELD_2025: dict[str, float] = {
    row.short_name: row.yield_wan_t
    for row in region_data.city_yields(2025)
    if row.yield_wan_t is not None
}


class DataSource(ABC):
    """数据源接口：负责提供延边州水稻产量与产值的真实数据。"""

    @abstractmethod
    def query_yield(self, start_year: int, end_year: int) -> dict[str, Any]:
        """查询年份区间的逐年产量与产值。"""

    @abstractmethod
    def query_statistics(self, field: str) -> dict[str, Any]:
        """对指定字段（yield / revenue）做描述性统计。"""

    @abstractmethod
    def query_cities(self, year: int = 2025) -> dict[str, Any]:
        """按市州查询吉林省稻谷产量（2016—2025 年有官方分市数据）。"""

    @abstractmethod
    def query_region_yields(self, year: int = 2025) -> dict[str, Any]:
        """按市州返回产量明细（含未公布项），供地图与问答共用。"""


class InMemoryRiceDataSource(DataSource):
    """内置数据源：分市州产量与延边州逐年序列，全部来自 `app/data/jilin_rice.csv`。

    - 分市州：2016—2025 年逐年数据（当年未公布的市州 → 显示「未公布」）
    - 逐年序列：延边州 2016—2025
    - revenue 为「稻谷产值估算」= 产量 × 粳稻均价约 2.6 元/公斤（0.26 亿元/万吨），
      官方公报无「销售额」口径，此处为估算值，已在数据来源中如实标注。
    后续接入真实数据库 / 统计局 API 时，替换本实现即可。
    """

    # 粳稻均价约 2.6 元/公斤折算：1 万吨 = 0.26 亿元
    _REVENUE_PER_WAN_T = 0.26

    def query_yield(self, start_year: int, end_year: int) -> dict[str, Any]:
        """延边州逐年产量与产值估算（数据来自 CSV，未补数据时返回空并说明）。"""
        rows = [
            {
                "year": row.year,
                "yield": row.yield_wan_t,
                "revenue": round((row.yield_wan_t or 0.0) * self._REVENUE_PER_WAN_T, 2),
            }
            for row in region_data.series(region_data.YANBIAN_CODE)
            if start_year <= row.year <= end_year
        ]
        if not rows:
            return {
                "rows": [],
                "message": (
                    f"区间 {start_year}—{end_year} 内无延边州产量数据"
                    f"（已收录 {region_data.available_years()[0]}—{region_data.available_years()[-1]} 年）"
                ),
            }
        return {"rows": rows}

    def query_statistics(self, field: str) -> dict[str, Any]:
        if field not in {"yield", "revenue"}:
            raise ToolExecutionError(f"不支持的统计字段：{field}")
        rows = self.query_yield(2016, 2025)["rows"]
        if not rows:
            return {
                "field": field,
                "count": 0,
                "message": "区间内无延边州逐年数据，无法计算统计指标",
            }
        series = [float(row[field]) for row in rows]
        n = len(series)
        return {
            "field": field,
            "count": n,
            "min": min(series),
            "max": max(series),
            "mean": round(sum(series) / n, 2),
            "trend": "上升" if series[-1] > series[0] else "下降",
        }


    def query_cities(self, year: int = 2025) -> dict[str, Any]:
        """返回按产量降序排列的各市州稻谷产量（问答工具用，口径与地图一致）。

        只给模型「已公布」的市州：未公布项没有数值，混进结果容易让模型
        编一个数出来；白山未单列这件事交给 note 如实说明。
        """
        payload = self.query_region_yields(year)
        payload["cities"] = [item for item in payload["cities"] if item["published"]]
        return payload

    def query_region_yields(self, year: int = 2025) -> dict[str, Any]:
        """按市州返回指定年份的产量，含「未公布」项。

        地图与问答共用这一个方法：published=False 的市州必须原样带出去，
        让前端画成「未公布」而不是 0，也让模型知道这里没有数据。
        """
        year = int(year)
        if year not in region_data.available_years():
            years = region_data.available_years()
            return {
                "year": year,
                "unit": "万吨",
                "cities": [],
                "province": None,
                "note": f"分市州数据已收录 {years[0]}—{years[-1]} 年，该年份没有官方公布的分市产量",
                "source": region_data.SOURCE,
            }

        rows = region_data.city_yields(year)
        published = sorted(
            (row for row in rows if row.published),
            key=lambda row: row.yield_wan_t or 0.0,
            reverse=True,
        )
        total = region_data.published_total(year)
        return {
            "year": year,
            "unit": "万吨",
            "province": region_data.province_yield(year),
            "published_total": total,
            "cities": [
                {
                    "name": row.short_name,
                    "official_name": row.name,
                    "code": row.code,
                    "yield": row.yield_wan_t,
                    "published": row.published,
                    "rank": index + 1,
                    "note": row.note,
                }
                for index, row in enumerate(published)
            ]
            + [
                {
                    "name": row.short_name,
                    "official_name": row.name,
                    "code": row.code,
                    "yield": None,
                    "published": False,
                    "rank": None,
                    "note": row.note,
                }
                for row in rows
                if not row.published
            ],
            "note": region_data.PROVINCE_NOTE,
            "source": region_data.SOURCE,
        }
