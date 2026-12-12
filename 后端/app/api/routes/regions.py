"""一张图看板数据接口：GET /api/regions。

定位：这是「看地图」用的只读接口，不经过大模型 —— 地图上的每个色块都必须能
追溯到统计数据，而不是模型生成的数字。问答链路仍走 `POST /api/ask`。

为什么单独开一个接口，而不是让前端把数据写死：
- 地图与问答共用同一个 ``DataSource``，口径只有一份，避免两处数字打架
  （例如地图写 661.31、问答说 682.65，评审一问就露馅）；
- 以后接真实数据库 / 统计局 API 时，只换 DataSource 实现，前端不用动。

说明：这里重新实例化一个 ``InMemoryRiceDataSource`` 是安全的 —— CSV 的读取在
``services/region_data.py`` 里做了进程级缓存，不会再产生文件 IO。
"""
from __future__ import annotations

from fastapi import APIRouter, Query

from ...schemas import RegionTrendPoint, RegionYieldItem, RegionsResponse
from ...services.data_source import InMemoryRiceDataSource
from ...services import region_data

router = APIRouter(prefix="/api", tags=["regions"])

_datasource = InMemoryRiceDataSource()


@router.get("/regions", response_model=RegionsResponse)
async def regions(
    year: int = Query(default=2025, ge=2016, le=2100, description="年份，目前仅 2025 年有分市州数据"),
) -> RegionsResponse:
    """返回地图所需的市州产量、占比与排名，附延边州逐年趋势。"""
    payload = _datasource.query_region_yields(year)
    province = payload.get("province")

    cities: list[RegionYieldItem] = []
    for item in payload.get("cities", []):
        value = item.get("yield")
        share = round(value / province * 100, 2) if value is not None and province else None
        cities.append(
            RegionYieldItem(
                name=item["name"],
                official_name=item["official_name"],
                code=item["code"],
                yield_wan_t=value,
                published=bool(item["published"]),
                rank=item.get("rank"),
                share_pct=share,
                note=item.get("note", ""),
            )
        )

    # 重点案例：延边州逐年产量（真实数据，用于看板上的趋势小图）
    trend_rows = _datasource.query_yield(2016, 2025).get("rows", [])
    trend = [
        RegionTrendPoint(year=int(row["year"]), yield_wan_t=float(row["yield"]))
        for row in trend_rows
    ]

    return RegionsResponse(
        year=int(year),
        province_yield=province,
        published_total=float(payload.get("published_total") or 0.0),
        cities=cities,
        trend=trend,
        source=str(payload.get("source") or region_data.SOURCE),
        note=str(payload.get("note") or region_data.PROVINCE_NOTE),
    )
