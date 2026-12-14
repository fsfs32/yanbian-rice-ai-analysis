"""Pydantic 数据模型。

本文件是「前端 ↔ 后端」契约在服务端的唯一权威定义，字段名、枚举取值
必须与前端 `src/types/index.ts` 与 `src/utils/validateAskResponse.ts`
保持严格一致。任何字段改动都可能导致前端运行时校验失败。
"""
from __future__ import annotations

from enum import Enum
from typing import Literal

from pydantic import (
    BaseModel,
    ConfigDict,
    field_validator,
    model_validator,
)
from pydantic import Field as PydanticField


# ---------------------------------------------------------------------------
# 枚举白名单（与前端 CHART_TYPES / FIELDS 一一对应，禁止增减）
# ---------------------------------------------------------------------------
class ChartType(str, Enum):
    """图表类型：折线 / 柱状 / 散点 / 组合（柱+折线双轴）。"""

    LINE = "line"
    BAR = "bar"
    SCATTER = "scatter"
    COMBO = "combo"


class Field(str, Enum):
    """坐标轴字段：年份 / 产量 / 产值（revenue 对应产值估算）。"""
    CITY = "city"

    YEAR = "year"
    YIELD = "yield"
    REVENUE = "revenue"


class StepPhase(str, Enum):
    """Agent 执行阶段（与前端 StepPhase 白名单一致，用于可解释分析）。"""

    UNDERSTANDING = "understanding"
    QUERYING = "querying"
    COMPUTING = "computing"
    RENDERING = "rendering"


# ---------------------------------------------------------------------------
# 请求体
# ---------------------------------------------------------------------------
class ChatTurn(BaseModel):
    """多轮对话中的一轮，供指代消解使用。"""

    role: Literal["user", "assistant"]
    content: str


class CsvAttachment(BaseModel):
    """上传的 CSV 附件（前端已解析为结构化数据）。"""

    model_config = ConfigDict(extra="forbid")

    file_name: str
    headers: list[str]
    rows: list[list[str]]


class AskRequest(BaseModel):
    """POST /api/ask 请求体。

    「是否携带 csv 字段」决定后端走「文件分析」还是「普通问答」分支。
    """

    model_config = ConfigDict(extra="forbid")

    question: str = PydanticField(..., min_length=1, max_length=500, description="用户问题")
    history: list[ChatTurn] = PydanticField(default_factory=list, description="多轮上下文")
    session_id: str | None = PydanticField(default=None, description="会话标识")

    @field_validator("history")
    @classmethod
    def _trim_history(cls, value: list[ChatTurn]) -> list[ChatTurn]:
        """只保留最近 6 轮对话。

        历史上限有两个作用：防止客户端塞入超长上下文把 token 撑爆，
        也保证服务端的延迟与成本可控。超出部分直接截断而不报错，
        对前端更友好。
        """
        return value[-6:] if len(value) > 6 else value
    csv: CsvAttachment | None = PydanticField(default=None, description="上传的 CSV，存在即文件分析场景")


# ---------------------------------------------------------------------------
# 响应体
# ---------------------------------------------------------------------------
class ChartConfig(BaseModel):
    """图表配置，枚举取值受前端白名单约束。"""

    model_config = ConfigDict(extra="forbid")

    chart_type: ChartType
    x_field: Field
    y_field: Field
    y2_field: Field | None = PydanticField(default=None, description="组合图第二序列字段")
    title: str = PydanticField(..., max_length=80)


class UsageInfo(BaseModel):
    """单次问答的模型用量。

    token 数来自上游返回的 usage 字段；金额只是按配置单价折算的参考值，
    真实计费以上游账单为准，所以这里叫「估算」。
    """

    prompt_tokens: int = 0
    completion_tokens: int = 0
    total_tokens: int = 0
    calls: int = 0
    estimated_cost_cny: float | None = None


class AskResponse(BaseModel):
    """POST /api/ask 标准响应。"""

    model_config = ConfigDict(extra="forbid")

    chart_config: ChartConfig
    labels: list[str | int]
    values: list[float]
    values2: list[float] | None = PydanticField(default=None, description="组合图第二序列，须与 values 等长")
    summary: str = PydanticField(..., max_length=800)
    source: str | None = PydanticField(default=None, description="数据来源，展示于图表底部")
    followups: list[str] = PydanticField(
        default_factory=list,
        description="推荐追问（最多 3 条），前端渲染成可点击的继续提问入口",
    )

    usage: UsageInfo | None = PydanticField(
        default=None,
        description="本次问答的模型 token 用量，用于成本观测",
    )

    demo: bool = PydanticField(
        default=False,
        description="是否为演示模式回答（未配置 LLM_API_KEY 时由内置数据/知识库生成）",
    )

    @model_validator(mode="after")
    def _normalize_followups(self) -> AskResponse:
        """清洗追问：去空、去重、限长、最多 3 条。

        不在这里做长度强校验 —— 模型多给几条不该让整次回答失败。
        """
        cleaned: list[str] = []
        for item in self.followups:
            text = str(item).strip()
            if text and text not in cleaned:
                cleaned.append(text[:40])
        self.followups = cleaned[:3]
        return self

    @model_validator(mode="after")
    def _validate_series(self) -> AskResponse:
        """跨字段校验：labels 与 values 等长；values2 若存在须与 values 等长。"""
        if len(self.labels) != len(self.values):
            raise ValueError("labels 与 values 长度必须一致")

        if self.values2 is not None and len(self.values2) != len(self.values):
            raise ValueError("values2 若存在，长度必须与 values 一致")

        # 组合图必须有第二序列
        if self.chart_config.chart_type is ChartType.COMBO:
            if self.values2 is None or self.chart_config.y2_field is None:
                raise ValueError("chart_type=combo 时必须提供 values2 与 y2_field")

        return self

    @classmethod
    def text_only(cls, summary: str, source: str | None = "AI 分析") -> AskResponse:
        """构造「纯文字回答」：labels/values 为空数组，前端据此只渲染文字不出图。"""
        return cls(
            chart_config=ChartConfig(
                chart_type=ChartType.LINE,
                x_field=Field.YEAR,
                y_field=Field.YIELD,
                title="分析",
            ),
            labels=[],
            values=[],
            summary=summary,
            source=source,
        )

# ---------------------------------------------------------------------------
# 一张图（地图看板）数据：GET /api/regions
# ---------------------------------------------------------------------------
class RegionYieldItem(BaseModel):
    """单个市州的产量条目。

    ``yield_wan_t=None`` 表示官方未公布（如白山市未单列稻谷），
    前端必须画成「未公布」，不能当 0 处理。
    """

    model_config = ConfigDict(extra="forbid")

    name: str = PydanticField(..., description="展示名（延边州）")
    official_name: str = PydanticField(..., description="行政全称（延边朝鲜族自治州），用于匹配地图边界")
    code: str = PydanticField(..., description="行政区划代码")
    yield_wan_t: float | None = PydanticField(default=None, description="产量（万吨），None 表示未公布")
    published: bool = PydanticField(..., description="官方是否公布稻谷产量")
    rank: int | None = PydanticField(default=None, description="按产量降序的排名，未公布为 None")
    share_pct: float | None = PydanticField(default=None, description="占全省产量的百分比")
    note: str = PydanticField(default="", description="口径备注")
    drillable: bool = PydanticField(
        default=False, description="是否有县级边界、可以下钻到县（仅市州级有意义）"
    )


class RegionTrendPoint(BaseModel):
    """重点案例（延边州）的逐年产量点，用于看板上的趋势小图。"""

    year: int
    yield_wan_t: float


class RegionsResponse(BaseModel):
    """地图看板的只读数据契约（不经过大模型，数字全部来自数据源）。"""

    model_config = ConfigDict(extra="forbid")

    year: int
    unit: str = "万吨"
    province_yield: float | None = PydanticField(default=None, description="全省产量，None 表示未收录")
    published_total: float = PydanticField(..., description="已公布市州的合计（八市州）")
    cities: list[RegionYieldItem]
    trend_region: str = "延边州"
    trend: list[RegionTrendPoint] = PydanticField(default_factory=list)
    source: str
    note: str


class CountiesResponse(BaseModel):
    """某个市州下辖县的下钻数据；尚未录入时 ``counties`` 为空数组。"""

    model_config = ConfigDict(extra="forbid")

    parent_code: str
    parent_name: str
    year: int
    unit: str = "万吨"
    counties: list[RegionYieldItem] = PydanticField(default_factory=list)
    available_years: list[int] = PydanticField(
        default_factory=list, description="该市州已录入县级数据的年份（升序）"
    )
    drillable: bool = PydanticField(..., description="是否已有县级边界、可在地图上展示")
    source: str
    note: str


class YearsResponse(BaseModel):
    """地图看板可选择的年份（来自 CSV 中已有的分市州数据）。"""

    model_config = ConfigDict(extra="forbid")

    years: list[int]
    default: int | None = PydanticField(default=None, description="默认年份（最新一年）")
    source: str


class AnomalyItem(BaseModel):
    """一条产量异常。规则在服务层用确定性算法计算，不由模型判定。"""

    model_config = ConfigDict(extra="forbid")

    code: str = PydanticField(..., description="行政区划代码")
    name: str = PydanticField(..., description="市州展示名")
    year: int = PydanticField(..., description="异常指向的年份")
    kind: str = PydanticField(
        ..., description="异常类型：drop=单年骤降，slide=连续下滑，decline=低于峰值"
    )
    level: str = PydanticField(..., description="风险等级：high / medium / low")
    value: float = PydanticField(..., description="该年产量（万吨）")
    change_pct: float = PydanticField(..., description="相对基准的变化百分比")
    detail: str = PydanticField(..., description="一句话事实描述，不含推测")


class AnomaliesResponse(BaseModel):
    """GET /api/regions/anomalies：全量市州的异常预警清单。"""

    model_config = ConfigDict(extra="forbid")

    items: list[AnomalyItem]
    total: int = PydanticField(..., description="异常条数")
    by_level: dict[str, int] = PydanticField(
        default_factory=dict, description="各等级条数统计，如 {'high': 2, 'medium': 4, 'low': 2}"
    )
    source: str
    note: str


# ---------------------------------------------------------------------------
# 拍照识别病虫害
# ---------------------------------------------------------------------------
class DiagnoseRequest(BaseModel):
    """POST /api/diagnose 请求体：图片以 base64 传输，避免 multipart 依赖。"""

    model_config = ConfigDict(extra="forbid")

    image_base64: str = PydanticField(
        ...,
        min_length=32,
        max_length=8_000_000,
        description="图片的 base64（可带 data URL 前缀），前端已压缩到 1280px 内",
    )
    mime_type: Literal["image/jpeg", "image/png", "image/webp"] = PydanticField(
        default="image/jpeg", description="图片 MIME 类型"
    )


class DiagnoseResponse(BaseModel):
    """视觉模型初筛结果 + 知识库防治要点。

    status=uncertain 时表示图片不足以判断（模糊、非水稻、症状不典型或置信度低），
    前端必须显示「需人工复核」，不得把它当成确诊。
    """

    model_config = ConfigDict(extra="forbid")

    status: Literal["ok", "uncertain"]
    disease: str = PydanticField(..., max_length=32, description="疑似病害/虫害名称")
    confidence: float = PydanticField(..., ge=0, le=1, description="视觉模型初筛置信度")
    severity: Literal["轻", "中", "重", "不确定"]
    evidence: list[str] = PydanticField(default_factory=list, description="图片中可见的症状依据")
    advice: list[str] = PydanticField(default_factory=list, description="来自知识库的防治要点原文")
    knowledge_source: str = PydanticField(default="", description="防治要点的出处")
    uncertain_reason: str | None = PydanticField(default=None, description="无法确定时的原因")
    model: str = PydanticField(..., description="实际使用的视觉模型名")
    disclaimer: str = PydanticField(..., description="固定的风险提示")


# ---------------------------------------------------------------------------
# SSE 事件
# ---------------------------------------------------------------------------
class SseDelta(BaseModel):
    """流式增量事件：前端收到后逐字渲染。"""

    delta: str


class AgentStep(BaseModel):
    """可解释执行轨迹：前端「AI 分析流程」面板据此展示真实推理步骤。"""

    phase: StepPhase
    title: str
    detail: str


class SseDone(BaseModel):
    """流结束标记（实际以字面量 `[DONE]` 发送，此处仅作文档化声明）。"""

    pass
