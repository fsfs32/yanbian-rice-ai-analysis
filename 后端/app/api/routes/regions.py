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

from ...core.exceptions import AppError
from ...schemas import (
    AnomaliesResponse,
    AnomalyItem,
    CountiesResponse,
    RegionsResponse,
    RegionTrendPoint,
    RegionYieldItem,
    YearsResponse,
)
from ...services import anomaly, region_data
from ...services.data_source import InMemoryRiceDataSource

router = APIRouter(prefix="/api", tags=["regions"])

_datasource = InMemoryRiceDataSource()


def _county_note(parent_code: str, parent_name: str, year: int, has_items: bool) -> str:
    """县级视图的数据口径说明：既解释来源，也解释县区合计与全市的差额。"""
    if not has_items:
        return region_data.county_pending_note(parent_code, year)

    parts = [f"县产量来自《吉林统计年鉴》各市县表；占比以{parent_name} {year} 年产量为分母"]
    if year >= 2021:
        parts.append("市辖区按合计公布，未分列各区")
    elif parent_code in {"220100", "220200", "220300", "220500"}:
        parts.append("开发区在年鉴中单列，县区合计小于全市")
    if parent_code == "220100" and year <= 2019:
        parts.append("公主岭市当年计入四平市")
    elif parent_code == "220300" and year <= 2019:
        parts.append("全市合计含公主岭市")
    elif parent_code == "220500" and year <= 2019:
        parts.append("全市合计含梅河口市")
    elif parent_code == "220500" and year >= 2020:
        parts.append("梅河口市为省直管县，未计入全市")
    return "；".join(parts)


@router.get("/regions/counties", response_model=CountiesResponse)
async def counties(
    parent: str = Query(..., description="市州行政区划代码，如 220100"),
    year: int = Query(default=2025, ge=2016, le=2100),
) -> CountiesResponse:
    """某个市州下辖县的产量（下钻用）。

    县的数量与名称由前端按边界数据渲染，这里只返回 CSV 里**已录入**的县；
    没录入就返回空数组 + 说明，绝不为了让界面好看而填估算值。
    """
    spec = next((item for item in region_data.JILIN_CITIES if item.code == parent), None)
    if spec is None:
        raise AppError(f"未知市州代码：{parent}", code="UNKNOWN_REGION", status_code=400)

    city = next(
        (row for row in region_data.city_yields(year) if row.code == parent),
        None,
    )
    city_total = city.yield_wan_t if city else None

    items: list[RegionYieldItem] = []
    for row in region_data.counties(parent, year):
        share = (
            round(row.yield_wan_t / city_total * 100, 2)
            if row.yield_wan_t is not None and city_total
            else None
        )
        items.append(
            RegionYieldItem(
                name=row.short_name,
                official_name=row.name,
                code=row.code,
                yield_wan_t=row.yield_wan_t,
                published=row.published,
                rank=None,
                share_pct=share,
                note=row.note,
            )
        )

    # 九市州都有县级边界；只要录入过任一年份的县级数据就允许下钻。
    # 当年未公布时由 note 说明「待年鉴公布」，而不是把入口关掉。
    drillable = parent in region_data.DRILLABLE_CITY_CODES and region_data.has_county_data(parent)
    note = _county_note(parent, spec.short_name, int(year), bool(items))
    return CountiesResponse(
        parent_code=spec.code,
        parent_name=spec.short_name,
        year=int(year),
        counties=items,
        available_years=region_data.county_years(parent),
        drillable=drillable,
        source=region_data.SOURCE,
        note=note,
    )


@router.get("/regions/years", response_model=YearsResponse)
async def years() -> YearsResponse:
    """可选年份列表（来自 CSV 中已录入的分市州数据），供前端年份选择器使用。"""
    available = region_data.available_years()
    return YearsResponse(
        years=available,
        default=available[-1] if available else None,
        source=region_data.SOURCE,
    )


@router.get("/regions", response_model=RegionsResponse)
async def regions(
    year: int = Query(default=2025, ge=2016, le=2100, description="年份，已收录 2016—2025 年"),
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
                drillable=item["code"] in region_data.DRILLABLE_CITY_CODES
                and region_data.has_county_data(item["code"]),
            )
        )

    # 重点案例：延边州逐年产量（真实数据，用于看板上的趋势小图）
    available = region_data.available_years()
    trend_rows = _datasource.query_yield(available[0], available[-1]).get("rows", [])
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


@router.get("/regions/anomalies", response_model=AnomaliesResponse)
async def anomalies() -> AnomaliesResponse:
    """产量异常预警：扫描全部市州的逐年数据，返回分级异常清单。

    规则与阈值见 ``services/anomaly.py``：单年骤降 / 连续下滑 / 低于峰值。
    判定全部由确定性算法完成，模型不参与「有没有异常」的判断——
    保证同一份数据永远得到同一份清单，评审可复现、可追问。
    """
    items = anomaly.detect_anomalies()
    by_level: dict[str, int] = {"high": 0, "medium": 0, "low": 0}
    for item in items:
        by_level[item.level] = by_level.get(item.level, 0) + 1

    return AnomaliesResponse(
        items=[
            AnomalyItem(
                code=item.code,
                name=item.name,
                year=item.year,
                kind=item.kind,
                level=item.level,
                value=item.value,
                change_pct=item.change_pct,
                detail=item.detail,
            )
            for item in items
        ],
        total=len(items),
        by_level=by_level,
        source=region_data.SOURCE,
        note=(
            "预警基于历年统计公报的年度数据自动筛查，"
            "用于发现「哪一年、哪个市州出现明显异常」；"
            "单年骤降阈值 15%、连续下滑 3 年且累计跌幅 10%、低于历史峰值 20%。"
            "预警只指出问题，具体成因需结合当年气象与农情核实。"
        ),
    )
