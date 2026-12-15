"""一张图数据接口与口径测试。

这里守的是「数字不能打架」：地图、问答工具、页面合计必须来自同一份 CSV，
且「未公布」必须原样透出（None），不能被 0 顶替。
"""
from __future__ import annotations

from fastapi.testclient import TestClient

from app.main import app
from app.services import region_data
from app.services.data_source import CITY_YIELD_2025, InMemoryRiceDataSource

client = TestClient(app)


def test_regions_returns_all_nine_cities_with_unpublished_ones() -> None:
    response = client.get("/api/regions")

    assert response.status_code == 200
    body = response.json()
    assert body["year"] == 2025
    assert body["province_yield"] == 682.65
    assert len(body["cities"]) == 9

    # 白山市 2025 年公报只公布谷物合计，未单列稻谷
    baishan = next(item for item in body["cities"] if item["name"] == "白山市")
    assert baishan["published"] is False
    assert baishan["yield_wan_t"] is None
    assert baishan["rank"] is None
    assert baishan["share_pct"] is None
    assert "未单列稻谷" in baishan["note"]

    # 延边州已有 2016—2025 年官方数据，必须正常上榜
    yanbian = next(item for item in body["cities"] if item["name"] == "延边州")
    assert yanbian["published"] is True
    assert yanbian["yield_wan_t"] == 21.85
    assert yanbian["official_name"] == "延边朝鲜族自治州"


def test_regions_rank_and_share_follow_the_published_order() -> None:
    body = client.get("/api/regions").json()
    published = [item for item in body["cities"] if item["published"]]

    assert len(published) == 8
    assert [item["rank"] for item in published] == list(range(1, 9))
    assert published[0]["name"] == "白城市"
    assert published[0]["yield_wan_t"] == 189.18
    assert published[0]["share_pct"] == 27.71
    assert published[-1]["name"] == "辽源市"
    # 已公布市州的占比之和 = 661.31 / 682.65
    assert round(sum(item["share_pct"] or 0.0 for item in published), 1) == 96.9


def test_regions_trend_covers_ten_years_of_yanbian_series() -> None:
    body = client.get("/api/regions").json()

    assert body["trend_region"] == "延边州"
    assert [point["year"] for point in body["trend"]] == list(range(2016, 2026))
    assert body["trend"][0]["yield_wan_t"] == 17.3511
    assert body["trend"][-1]["yield_wan_t"] == 21.85
    assert body["published_total"] == 661.31


def test_regions_returns_historical_years_with_their_own_unpublished_cells() -> None:
    body = client.get("/api/regions", params={"year": 2018}).json()

    assert body["year"] == 2018
    assert body["province_yield"] == 646.32
    published = {item["name"]: item["yield_wan_t"] for item in body["cities"] if item["published"]}
    unpublished = {item["name"] for item in body["cities"] if not item["published"]}
    assert published["长春市"] == 142.141
    assert published["吉林市"] == 98.7272
    assert published["白山市"] == 0.5281
    assert unpublished == set()
    assert body["published_total"] == 646.32

    # 2019 年通化公报数据自相矛盾，改用统计年鉴终值
    body_2019 = client.get("/api/regions", params={"year": 2019}).json()
    tonghua = next(item for item in body_2019["cities"] if item["name"] == "通化市")
    assert tonghua["published"] is True
    assert tonghua["yield_wan_t"] == 61.171
    assert "统计年鉴" in tonghua["note"]
    assert body_2019["published_total"] == 657.17

    # 2020 年九个市州全部有值；当年梅河口市改为省直管，不计入通化市
    body_2020 = client.get("/api/regions", params={"year": 2020}).json()
    assert all(item["published"] for item in body_2020["cities"])
    assert body_2020["published_total"] == 644.97


def test_regions_years_endpoint_lists_available_range() -> None:
    body = client.get("/api/regions/years").json()

    assert body["years"] == list(range(2016, 2026))
    assert body["default"] == 2025
    assert "统计公报" in body["source"]


def test_regions_rejects_years_outside_the_dataset() -> None:
    assert client.get("/api/regions", params={"year": 2015}).status_code == 422


def test_map_and_tool_share_the_same_numbers() -> None:
    """地图接口与 query_cities 工具必须口径一致，否则问答会自己打自己。"""
    tool_payload = InMemoryRiceDataSource().query_cities(2025)
    api_payload = client.get("/api/regions").json()

    tool_numbers = {item["name"]: item["yield"] for item in tool_payload["cities"]}
    api_numbers = {
        item["name"]: item["yield_wan_t"] for item in api_payload["cities"] if item["published"]
    }
    assert tool_numbers == api_numbers == CITY_YIELD_2025


def test_region_csv_is_single_source_of_truth() -> None:
    rows = region_data.load_regions()

    assert {row.level for row in rows} == {"province", "city", "county"}
    assert region_data.available_years() == list(range(2016, 2026))
    assert region_data.published_total(2025) == 661.31
    assert len(region_data.series(region_data.YANBIAN_CODE)) == 10


def test_city_registry_covers_nine_regions() -> None:
    """市州名录必须覆盖九个行政区，缺数据的市州不能从地图上消失。"""
    assert len(region_data.JILIN_CITIES) == 9
    codes = {spec.code for spec in region_data.JILIN_CITIES}
    assert codes == {row.code for row in region_data.city_yields(2025)}


def test_counties_pending_year_is_explicit_and_still_drillable() -> None:
    """2025 年县级年鉴尚未出版：返回空图 + 明确说明，但下钻入口保留。

    九市州都已录入 2016—2024 年县级数据，不能因为最新一年还没公布就把入口关掉。
    """
    body = client.get("/api/regions/counties", params={"parent": "220100"}).json()

    assert body["parent_code"] == "220100"
    assert body["parent_name"] == "长春市"
    assert body["counties"] == []
    assert body["available_years"] == list(range(2016, 2025))
    assert body["drillable"] is True
    assert "2025 年县级产量待《吉林统计年鉴》公布" in body["note"]
    assert "2016—2024" in body["note"]

    city = next(
        item for item in client.get("/api/regions").json()["cities"] if item["name"] == "长春市"
    )
    assert city["drillable"] is True


def test_all_cities_are_drillable_in_historical_years() -> None:
    for code in region_data.DRILLABLE_CITY_CODES:
        body = client.get(
            "/api/regions/counties", params={"parent": code, "year": 2024}
        ).json()
        assert body["drillable"] is True
        assert len(body["counties"]) > 0


def test_county_sums_never_exceed_city_totals() -> None:
    """县级数据录入后，已公布县合计不得超过所属市州产量。"""
    for year in range(2016, 2025):
        city_values = {
            row.code: row.yield_wan_t
            for row in region_data.city_yields(year)
            if row.yield_wan_t is not None
        }
        for code, city_value in city_values.items():
            total = sum(
                row.yield_wan_t or 0.0
                for row in region_data.counties(code, year)
                if row.yield_wan_t is not None
            )
            assert total <= city_value + 0.001, (year, code, total, city_value)


def test_county_notes_explain_aggregation_and_transfers() -> None:
    """市辖区按合计公布、开发区单列、公主岭/梅河口隶属变化都要有明确说明。"""
    jilin_2024 = client.get(
        "/api/regions/counties", params={"parent": "220200", "year": 2024}
    ).json()
    districts = [item for item in jilin_2024["counties"] if item["name"].endswith("区")]
    assert len(districts) == 4
    assert all(item["published"] is False for item in districts)
    assert all("市辖区合计" in item["note"] for item in districts)

    changchun_2019 = client.get(
        "/api/regions/counties", params={"parent": "220100", "year": 2019}
    ).json()
    gongzhuling = next(item for item in changchun_2019["counties"] if item["name"] == "公主岭市")
    assert gongzhuling["published"] is False
    assert "计入四平市" in gongzhuling["note"]

    changchun_2020 = client.get(
        "/api/regions/counties", params={"parent": "220100", "year": 2020}
    ).json()
    gongzhuling_2020 = next(
        item for item in changchun_2020["counties"] if item["name"] == "公主岭市"
    )
    assert gongzhuling_2020["published"] is True

    siping_2019 = client.get(
        "/api/regions/counties", params={"parent": "220300", "year": 2019}
    ).json()
    assert "公主岭" in siping_2019["note"]

    tonghua_2020 = client.get(
        "/api/regions/counties", params={"parent": "220500", "year": 2020}
    ).json()
    meihekou = next(item for item in tonghua_2020["counties"] if item["name"] == "梅河口市")
    assert meihekou["published"] is False
    assert "省直管县" in meihekou["note"]


def test_counties_rejects_unknown_parent() -> None:
    response = client.get("/api/regions/counties", params={"parent": "999999"})

    assert response.status_code == 400
    assert response.json()["error"]["code"] == "UNKNOWN_REGION"


def test_csv_supports_county_rows_with_parent_code() -> None:
    """九市州都已有县级边界和历年数据；当年未公布时返回空数组而不是估算值。"""
    assert region_data.counties("220100", 2025) == []
    assert region_data.has_county_data("220100") is True
    assert region_data.DRILLABLE_CITY_CODES == (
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


def test_yanbian_counties_match_city_total_and_expose_unpublished_cells() -> None:
    """延边州八县 2016—2024 年合计必须与州级值一致；2025 年未公布的县不能补数。"""
    body = client.get(
        "/api/regions/counties", params={"parent": "222400", "year": 2024}
    ).json()

    assert body["drillable"] is True
    assert len(body["counties"]) == 8
    assert round(sum(item["yield_wan_t"] for item in body["counties"]), 2) == 21.93
    assert body["counties"][0]["name"] == "珲春市"

    yanbian_city = next(
        item
        for item in client.get("/api/regions", params={"year": 2024}).json()["cities"]
        if item["name"] == "延边州"
    )
    assert yanbian_city["drillable"] is True

    body_2025 = client.get(
        "/api/regions/counties", params={"parent": "222400", "year": 2025}
    ).json()
    unpublished = {item["name"] for item in body_2025["counties"] if not item["published"]}
    assert unpublished == {"珲春市", "龙井市"}
    for item in body_2025["counties"]:
        if not item["published"]:
            assert "待统计年鉴公布" in item["note"]


def test_anomalies_endpoint_returns_graded_items() -> None:
    """异常接口：返回分级清单，高等级排在前面，含等级统计。"""
    body = client.get("/api/regions/anomalies").json()

    assert body["total"] == len(body["items"])
    assert body["total"] >= 1
    levels = [item["level"] for item in body["items"]]
    order = {"high": 0, "medium": 1, "low": 2}
    assert levels == sorted(levels, key=lambda x: order[x])
    assert sum(body["by_level"].values()) == body["total"]


def test_anomalies_include_real_tonghua_drop() -> None:
    """通化 2020 年骤降是真实数据里的硬信号，必须被识别。"""
    items = client.get("/api/regions/anomalies").json()["items"]
    hits = [i for i in items if i["name"] == "通化市" and i["kind"] == "drop"]
    assert hits, "应识别出通化单年骤降"
    assert hits[0]["year"] == 2020
    assert hits[0]["change_pct"] <= -15


def test_anomalies_exclude_small_base_cities() -> None:
    """白山市稻谷基数极小，百分比失真，不应进预警清单。"""
    items = client.get("/api/regions/anomalies").json()["items"]
    assert all(i["name"] != "白山市" for i in items)


def test_anomaly_rules_are_deterministic() -> None:
    """同一份数据两次调用必须得到完全一致的清单（可复现、可追问）。"""
    from app.services import anomaly

    first = [(i.code, i.year, i.kind, i.change_pct) for i in anomaly.detect_anomalies()]
    second = [(i.code, i.year, i.kind, i.change_pct) for i in anomaly.detect_anomalies()]
    assert first == second


def test_detect_anomalies_cached_returns_independent_list() -> None:
    """异常扫描结果有缓存，但每次返回新列表，调用方修改不会污染缓存。"""
    from app.services import anomaly

    first = anomaly.detect_anomalies()
    second = anomaly.detect_anomalies()
    assert first == second
    assert first is not second  # 新 list，避免调用方改到缓存
    first.clear()
    assert anomaly.detect_anomalies(), "清空返回值不应影响缓存"
