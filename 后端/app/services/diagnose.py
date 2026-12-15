"""拍照识别水稻病虫害：视觉模型初筛 + 知识库防治建议。

流程：
1. 前端压缩后的照片以 base64 data URL 交给视觉模型，要求按固定 JSON 输出；
2. 服务端做白名单归一化：非水稻、症状不明、置信度低于 0.5 一律降级为 uncertain；
3. 只有初筛命中时才检索本地知识库，把防治要点原文透出，避免模型编造农药剂量。

图片只在本进程内转码后转发给视觉服务，不落盘、不写日志。
"""
from __future__ import annotations

import base64
import binascii
import json
import re
from dataclasses import dataclass
from typing import Any, Literal

import httpx

from ..core.config import settings
from ..core.exceptions import AppError, LlmError, LlmTimeoutError
from ..schemas import DiagnoseResponse
from .rag import KNOWLEDGE_DOCUMENTS, RagRetriever

DISCLAIMER = (
    "AI 图像初筛仅供辅助判断，不替代农技人员现场诊断；"
    "用药请遵循当地植保部门指导与农药标签，不要仅凭照片自行混配。"
)

# 只允许这些病虫害出现在结论里；不在名单内的输出一律视为「无法确定」
SUPPORTED_DISEASES: tuple[str, ...] = (
    "稻瘟病",
    "纹枯病",
    "稻曲病",
    "白叶枯病",
    "胡麻叶斑病",
    "恶苗病",
    "二化螟",
    "稻飞虱",
    "稻纵卷叶螟",
    "稻蝗",
)

_ALIASES: dict[str, str] = {
    "叶瘟": "稻瘟病",
    "穗颈瘟": "稻瘟病",
    "节瘟": "稻瘟病",
    "纹枯": "纹枯病",
    "白叶枯": "白叶枯病",
    "胡麻斑": "胡麻叶斑病",
    "胡麻叶斑": "胡麻叶斑病",
    "恶苗": "恶苗病",
    "钻心虫": "二化螟",
    "飞虱": "稻飞虱",
    "卷叶螟": "稻纵卷叶螟",
    "纵卷叶螟": "稻纵卷叶螟",
    "蝗虫": "稻蝗",
}

# 用映射把 str 收窄为字面量类型（动态 JSON 字段无法直接断言）
_SEVERITIES: dict[str, Literal["轻", "中", "重", "不确定"]] = {
    "轻": "轻",
    "中": "中",
    "重": "重",
    "不确定": "不确定",
}

_SENTENCE_RE = re.compile(r"[^。！？]+[。！？]")

_UNCERTAIN_ADVICE: tuple[str, ...] = (
    "换一张更清晰的照片：顺光拍摄，对焦在病斑或虫体，画面包含病健交界和整片叶。",
    "摘取典型病叶或虫体，带到当地农技推广站 / 植保站现场复核。",
    "不要仅凭照片自行混配农药；确认病虫害种类后再按标签用药。",
)

_SYSTEM_PROMPT = """你是水稻病虫害图像初筛助手，只服务吉林省延边州的水稻种植场景。
只依据图片中可见的症状判断，不要根据季节、地区或常见病先验猜测。

只能从下列标签中选择最接近的一个：
稻瘟病（叶瘟）、稻瘟病（穗颈瘟）、纹枯病、稻曲病、白叶枯病、胡麻叶斑病、恶苗病、二化螟、稻飞虱、稻纵卷叶螟、稻蝗、其他病虫害、非水稻或无法判断。

若图片模糊、不是水稻、症状不足以判断，或把握不足，status 必须为 "uncertain"。
严格输出一个 JSON 对象，不要 Markdown 代码块，不要额外文字：
{"status":"ok 或 uncertain","disease":"标签","confidence":0到1的小数,"severity":"轻 或 中 或 重 或 不确定","evidence":["图片中可见的症状，最多3条"],"uncertain_reason":"无法确定时的原因，否则空字符串"}

要求：
- evidence 只写图片里看得到的事实（病斑形状/颜色/位置、虫体、危害状），不写推测；
- confidence 低于 0.5 时 status 必须为 uncertain；
- 不输出农药名称、剂量或治疗方案（防治建议由知识库提供）。"""


@dataclass(frozen=True)
class VisionAssessment:
    """归一化后的初筛结论（未附知识库建议）。"""

    status: Literal["ok", "uncertain"]
    disease: str
    canonical: str | None
    confidence: float
    severity: Literal["轻", "中", "重", "不确定"]
    evidence: list[str]
    uncertain_reason: str | None


def canonical_disease(raw: str) -> str | None:
    """把模型输出的病名映射到白名单；不在白名单内返回 None。"""
    text = (raw or "").strip()
    if not text:
        return None
    for disease in SUPPORTED_DISEASES:
        if disease in text:
            return disease
    for alias, disease in _ALIASES.items():
        if alias in text:
            return disease
    return None


def parse_vision_json(text: str) -> dict[str, Any]:
    """从模型输出里提取 JSON 对象，容忍 ```json 代码块包裹。"""
    cleaned = (text or "").strip()
    cleaned = re.sub(r"^```(?:json)?\s*", "", cleaned, flags=re.IGNORECASE)
    cleaned = re.sub(r"\s*```$", "", cleaned)
    start, end = cleaned.find("{"), cleaned.rfind("}")
    if start < 0 or end <= start:
        raise ValueError("模型输出中没有 JSON 对象")
    payload = json.loads(cleaned[start : end + 1])
    if not isinstance(payload, dict):
        raise ValueError("模型输出的 JSON 不是对象")
    return payload


def _clean_list(value: Any, *, limit: int) -> list[str]:
    if not isinstance(value, list):
        return []
    items: list[str] = []
    for entry in value:
        text = str(entry).strip()
        if text and text not in items:
            items.append(text[:120])
        if len(items) >= limit:
            break
    return items


def _disease_sentences(content: str, disease: str) -> list[str]:
    """只保留与病名相关的完整句子，避免展示被切片截断的半句话。"""
    keys = {disease} | {alias for alias, target in _ALIASES.items() if target == disease}
    return [
        sentence.strip()
        for sentence in _SENTENCE_RE.findall(content)
        if sentence.strip() and any(key in sentence for key in keys)
    ]


def _as_confidence(value: Any) -> float:
    try:
        number = float(value)
    except (TypeError, ValueError):
        return 0.0
    return round(min(max(number, 0.0), 1.0), 3)


def assess_payload(payload: dict[str, Any]) -> VisionAssessment:
    """把视觉模型的原始 JSON 归一化为可展示、可兜底的结论。"""
    raw_disease = str(payload.get("disease") or "").strip()[:32]
    canonical = canonical_disease(raw_disease)
    confidence = _as_confidence(payload.get("confidence"))
    evidence = _clean_list(payload.get("evidence"), limit=3)
    severity = _SEVERITIES.get(str(payload.get("severity") or "").strip(), "不确定")
    model_status = str(payload.get("status") or "").strip().lower()
    reason = str(payload.get("uncertain_reason") or "").strip()[:160] or None

    if canonical is None:
        return VisionAssessment(
            status="uncertain",
            disease="无法确定",
            canonical=None,
            confidence=confidence,
            severity="不确定",
            evidence=evidence,
            uncertain_reason=reason or "图片中的症状不在当前支持的水稻病虫害范围内",
        )

    if confidence < 0.5 or model_status == "uncertain":
        return VisionAssessment(
            status="uncertain",
            disease=raw_disease or canonical,
            canonical=canonical,
            confidence=confidence,
            severity="不确定",
            evidence=evidence,
            uncertain_reason=reason or "图片信息不足，初筛置信度偏低",
        )

    return VisionAssessment(
        status="ok",
        disease=raw_disease or canonical,
        canonical=canonical,
        confidence=confidence,
        severity=severity,
        evidence=evidence,
        uncertain_reason=None,
    )


def _sniff_mime(raw: bytes) -> str | None:
    """按文件头判断真实图片类型，防止把任意二进制伪装成图片转发给模型。"""
    if raw.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if raw.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if len(raw) > 12 and raw[:4] == b"RIFF" and raw[8:12] == b"WEBP":
        return "image/webp"
    return None


def prepare_image(image_base64: str, mime_type: str) -> tuple[bytes, str, str]:
    """校验并还原图片，返回 (原始字节, 真实 MIME, data URL)。"""
    value = image_base64.strip()
    declared = mime_type
    if value.startswith("data:"):
        header, _, value = value.partition(",")
        match = re.match(r"data:([\w/+.-]+);base64", header)
        if match:
            declared = match.group(1)
    if declared not in {"image/jpeg", "image/png", "image/webp"}:
        raise AppError("仅支持 JPG / PNG / WebP 图片", code="INVALID_IMAGE", status_code=422)
    try:
        raw = base64.b64decode(value, validate=True)
    except (binascii.Error, ValueError) as exc:
        raise AppError("图片数据不合法，请重新选择", code="INVALID_IMAGE", status_code=422) from exc
    if not raw:
        raise AppError("图片为空，请重新选择", code="INVALID_IMAGE", status_code=422)
    if len(raw) > 5 * 1024 * 1024:
        raise AppError("图片过大（超过 5MB），请压缩后重试", code="IMAGE_TOO_LARGE", status_code=413)

    actual = _sniff_mime(raw)
    if actual is None:
        raise AppError("无法识别图片格式，请换一张 JPG / PNG 图片", code="INVALID_IMAGE", status_code=422)
    encoded = base64.b64encode(raw).decode("ascii")
    return raw, actual, f"data:{actual};base64,{encoded}"


class DiagnoseService:
    """视觉初筛 + 本地知识库防治建议。"""

    def __init__(self, retriever: RagRetriever | None = None) -> None:
        self._retriever = retriever or RagRetriever(KNOWLEDGE_DOCUMENTS)

    async def diagnose(self, image_base64: str, mime_type: str) -> DiagnoseResponse:
        _, _, data_url = prepare_image(image_base64, mime_type)
        raw_text = await self._call_vision(data_url)
        try:
            payload = parse_vision_json(raw_text)
        except (ValueError, json.JSONDecodeError) as exc:
            raise LlmError("视觉模型返回格式异常，请重新识别") from exc

        assessment = assess_payload(payload)
        advice, source = self._advice(assessment)
        return DiagnoseResponse(
            status=assessment.status,
            disease=assessment.disease,
            confidence=assessment.confidence,
            severity=assessment.severity,
            evidence=assessment.evidence,
            advice=advice,
            knowledge_source=source,
            uncertain_reason=assessment.uncertain_reason,
            model=settings.vision_model,
            disclaimer=DISCLAIMER,
        )

    def _advice(self, assessment: VisionAssessment) -> tuple[list[str], str]:
        """初筛命中时用 BM25 检索知识库原文；未命中时给可执行的复核步骤。"""
        if assessment.status != "ok" or assessment.canonical is None:
            return list(_UNCERTAIN_ADVICE), ""

        hits = [hit for hit in self._retriever.search(f"{assessment.canonical} 防治", top_k=4) if hit.score >= 0.5]
        if not hits:
            return (
                [f"知识库暂无「{assessment.canonical}」的专项条目，请咨询当地农技推广站或植保站。"],
                "",
            )

        advice: list[str] = []
        sources: list[str] = []
        for hit in hits:
            picked = _disease_sentences(hit.content, assessment.canonical)
            if not picked:
                continue
            text = "".join(picked)
            if text not in advice:
                advice.append(text)
            if hit.source not in sources:
                sources.append(hit.source)
            if len(advice) >= 2:
                break

        if not advice:
            # 命中片段里没有完整的相关句子时，退回第一条并截到最后一个句号/分号
            text = hits[0].content.strip()
            cut = max(text.rfind("。"), text.rfind("；"))
            if cut > 0:
                text = text[: cut + 1]
            return [text], hits[0].source

        return advice[:2], "；".join(sources)

    async def _call_vision(self, data_url: str) -> str:
        if not settings.vision_api_key.strip():
            raise AppError(
                "未配置视觉模型密钥：请在 后端/.env 中填写 VISION_API_KEY（参考 .env.example）",
                code="VISION_NOT_CONFIGURED",
                status_code=503,
            )

        payload: dict[str, Any] = {
            "model": settings.vision_model,
            "messages": [
                {"role": "system", "content": _SYSTEM_PROMPT},
                {
                    "role": "user",
                    "content": [
                        {"type": "text", "text": "请按约定格式识别这张水稻照片。"},
                        {"type": "image_url", "image_url": {"url": data_url}},
                    ],
                },
            ],
            "temperature": 0.1,
            "max_tokens": 600,
        }
        url = f"{settings.vision_base_url.rstrip('/')}/chat/completions"
        headers = {
            "Authorization": f"Bearer {settings.vision_api_key}",
            "Content-Type": "application/json",
        }

        try:
            async with httpx.AsyncClient(timeout=settings.vision_timeout_seconds) as client:
                response = await client.post(url, json=payload, headers=headers)
        except httpx.TimeoutException as exc:
            raise LlmTimeoutError("图片识别超时，请稍后重试") from exc
        except httpx.HTTPError as exc:
            raise LlmError("视觉模型连接失败，请稍后重试") from exc

        if response.status_code in (401, 403):
            raise AppError(
                "视觉模型鉴权失败或模型未开通，请检查 VISION_API_KEY 与账户额度",
                code="VISION_UNAVAILABLE",
                status_code=503,
            )
        if response.status_code == 429:
            raise AppError(
                "识别请求过于频繁，请稍后再试",
                code="VISION_RATE_LIMITED",
                status_code=429,
            )
        if response.status_code >= 400:
            raise LlmError(f"视觉模型返回错误 {response.status_code}")

        try:
            content = response.json()["choices"][0]["message"]["content"]
        except (ValueError, KeyError, IndexError, TypeError) as exc:
            raise LlmError("视觉模型返回格式异常，请重新识别") from exc

        if isinstance(content, list):
            content = "".join(
                str(part.get("text", ""))
                for part in content
                if isinstance(part, dict) and part.get("type") == "text"
            )
        if not isinstance(content, str) or not content.strip():
            raise LlmError("视觉模型没有返回识别结果，请重新识别")
        return content
