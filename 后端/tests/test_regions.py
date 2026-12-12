"""一张图数据接口与口径测试。

这里守的是「数字不能打架」：地图、问答工具、页面合计必须来自同一份 CSV，
且「未公布」必须原样透出（None），不能被 0 顶替。
"""
from __future__ import annotations

from fastapi.testclient import TestClient

from app.main import app
from app.services.data_source import CITY_YIELD_2025, InMemoryRiceDataSource
from app.services import region_data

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
    assert body["trend"][0]["yield_wan_t"] == 17.4
    assert body["trend"][-1]["yield_wan_t"] == 21.85
    assert body["published_total"] == 661.31


def test_regions_returns_historical_years_with_their_own_unpublished_cells() -> None:
    body = client.get("/api/regions", params={"year": 2018}).json()

    assert body["year"] == 2018
    assert body["province_yield"] == 646.32
    published = {item["name"]: item["yield_wan_t"] for item in body["cities"] if item["published"]}
    unpublished = {item["name"] for item in body["cities"] if not item["published"]}
    assert published["长春市"] == 142.10
    assert unpublished == {"吉林市", "白山市"}
    assert body["published_total"] == 546.99

    # 2019 年通化公报数据自相矛盾，未采信，同样标为「未公布」
    body_2019 = client.get("/api/regions", params={"year": 2019}).json()
    tonghua = next(item for item in body_2019["cities"] if item["name"] == "通化市")
    assert tonghua["published"] is False
    assert "未采信" in tonghua["note"]

    # 2020 年九个市州全部有值
    body_2020 = client.get("/api/regions", params={"year": 2020}).json()
    assert all(item["published"] for item in body_2020["cities"])
    assert body_2020["published_total"] == 645.01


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

    assert {row.level for row in rows} == {"province", "city"}
    assert region_data.available_years() == list(range(2016, 2026))
    assert region_data.published_total(2025) == 661.31
    assert len(region_data.series(region_data.YANBIAN_CODE)) == 10


def test_city_registry_covers_nine_regions() -> None:
    """市州名录必须覆盖九个行政区，缺数据的市州不能从地图上消失。"""
    assert len(region_data.JILIN_CITIES) == 9
    codes = {spec.code for spec in region_data.JILIN_CITIES}
    assert codes == {row.code for row in region_data.city_yields(2025)}


def test_counties_empty_state_is_explicit() -> None:
    """县级数据还没录入：必须返回空数组 + 说明，不能拿市级数字摊到县里。"""
    body = client.get("/api/regions/counties", params={"parent": "220100"}).json()

    assert body["parent_code"] == "220100"
    assert body["parent_name"] == "长春市"
    assert body["counties"] == []
    assert body["drillable"] is True
    assert "尚未录入" in body["note"]


def test_counties_marks_cities_without_boundary_as_not_drillable() -> None:
    body = client.get("/api/regions/counties", params={"parent": "220500"}).json()

    assert body["parent_name"] == "通化市"
    assert body["drillable"] is False


def test_counties_rejects_unknown_parent() -> None:
    response = client.get("/api/regions/counties", params={"parent": "999999"})

    assert response.status_code == 400
    assert response.json()["error"]["code"] == "UNKNOWN_REGION"


def test_csv_supports_county_rows_with_parent_code() -> None:
    """格式已就绪：县行带 parent_code 就能被 counties() 读到（当前为空是数据未录入）。"""
    assert region_data.counties("220100", 2025) == []
    assert region_data.DRILLABLE_CITY_CODES == ("220100", "220200", "220700", "220800")
