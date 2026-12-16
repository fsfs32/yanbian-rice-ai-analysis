"""唯一对外接口：POST /api/ask。

支持两种响应方式（依据请求头 Accept 自动协商）：
- `text/event-stream` → SSE 流式（先发 step 执行轨迹，再发 summary 增量，最后完整 AskResponse + [DONE]）
- 其它 → 普通 JSON

两种方式返回的数据结构一致，均为标准 `AskResponse`。
"""
from __future__ import annotations

import json
from collections.abc import AsyncIterator

from fastapi import APIRouter, Request
from fastapi.responses import JSONResponse, StreamingResponse

from ...core.config import settings
from ...core.exceptions import AppError
from ...core.logging import logger
from ...core.ratelimit import TokenBucketLimiter, client_key
from ...schemas import AskRequest
from ...services.agent import AnalysisAgent
from ...services.data_source import InMemoryRiceDataSource
from ...services.demo import DemoAnswerer
from ...services.embedding import EmbeddingClient
from ...services.llm import LlmClient
from ...services.rag import KNOWLEDGE_DOCUMENTS, RagRetriever
from ...tools import build_tool_registry

router = APIRouter(prefix="/api", tags=["ask"])

# 进程级单例（真实环境可注入依赖容器 / 连接池）
_data_source = InMemoryRiceDataSource()
# 配了 embedding_api_key 才启用语义召回；否则纯 BM25（离线可用）
_embedding = EmbeddingClient() if settings.embedding_api_key.strip() else None
_retriever = RagRetriever(KNOWLEDGE_DOCUMENTS, embedding=_embedding)
_tools = build_tool_registry(_data_source, _retriever)
_llm = LlmClient()
# 无密钥时全程走演示模式；有密钥时仅作为「模型失败补图」的降级引擎。
# 两种角色共用同一个确定性应答器，数据口径与工具一致，避免两套数字。
_demo_answerer = DemoAnswerer(_data_source, _retriever)
_demo = None if settings.llm_api_key.strip() else _demo_answerer
_agent = AnalysisAgent(_llm, _tools, demo=_demo, fallback=_demo_answerer)
# 按客户端 IP 的令牌桶：/api/ask 一次请求可触发多轮模型调用，无限流可被刷爆额度
_limiter = TokenBucketLimiter(
    per_minute=settings.rate_limit_per_minute,
    burst=settings.rate_limit_burst,
)


@router.post("/ask", response_model=None)
async def ask(request: AskRequest, raw: Request) -> JSONResponse | StreamingResponse:
    """核心接口：普通问答 / CSV 文件分析 / 流式输出三合一。"""
    if settings.rate_limit_enabled and not _limiter.allow(client_key(raw)):
        raise AppError(
            "请求过于频繁，请稍后再试",
            code="RATE_LIMITED",
            status_code=429,
        )

    accept = raw.headers.get("accept", "")

    if "text/event-stream" in accept:
        return StreamingResponse(
            _stream(request),
            media_type="text/event-stream",
            headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
        )

    result = await _agent.analyze(request)
    return JSONResponse(content=result.response.model_dump(exclude_none=True))


async def _stream(request: AskRequest) -> AsyncIterator[str]:
    """生成 SSE 事件流：执行轨迹 → 正文增量 → 最终结构化结果。"""
    try:
        async for event in _agent.analyze_stream(request):
            event_type = event.get("type")
            if event_type == "step":
                step = event["step"]
                yield f"data: {json.dumps({'step': step.model_dump()}, ensure_ascii=False)}\n\n"
            elif event_type == "delta":
                yield f"data: {json.dumps({'delta': event['text']}, ensure_ascii=False)}\n\n"
            elif event_type == "result":
                payload = event["response"].model_dump(exclude_none=True)
                usage = event.get("usage") or {}
                if usage.get("total_tokens"):
                    # 单价按 DeepSeek 公开定价折算，仅作量级参考
                    cost = (usage.get("prompt_tokens", 0) * 2 + usage.get("completion_tokens", 0) * 8) / 1_000_000
                    payload["usage"] = {**usage, "estimated_cost_cny": round(cost, 5)}
                yield f"data: {json.dumps(payload, ensure_ascii=False)}\n\n"
    except AppError as exc:
        # 业务错误（如未配置 API Key）：把具体原因透传给前端
        yield f"data: {json.dumps({'delta': exc.message}, ensure_ascii=False)}\n\n"
    except Exception:  # noqa: BLE001
        # 流式场景无法再返回错误状态码：记日志（便于排查真实 bug）后降级为文本提示
        logger.exception("stream ask failed")
        yield f"data: {json.dumps({'delta': '抱歉，AI 分析暂时不可用，请稍后重试。'}, ensure_ascii=False)}\n\n"

    yield "data: [DONE]\n\n"
