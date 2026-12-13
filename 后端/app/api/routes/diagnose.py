"""拍照识别病虫害接口：POST /api/diagnose。

图片以 JSON + base64 传输（前端已压缩到 1280px、JPEG），避免引入 multipart 依赖；
返回视觉模型初筛结论 + 知识库防治要点，图片不落盘。
"""
from __future__ import annotations

from fastapi import APIRouter

from ...schemas import DiagnoseRequest, DiagnoseResponse
from ...services.diagnose import DiagnoseService

router = APIRouter(prefix="/api", tags=["diagnose"])

_service = DiagnoseService()


@router.post("/diagnose", response_model=DiagnoseResponse)
async def diagnose(request: DiagnoseRequest) -> DiagnoseResponse:
    return await _service.diagnose(request.image_base64, request.mime_type)
