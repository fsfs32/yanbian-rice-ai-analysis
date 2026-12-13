"""拍照识别病虫害：白名单归一化、兜底策略与接口契约测试。"""
from __future__ import annotations

import base64

import pytest
from fastapi.testclient import TestClient

from app.core.config import settings
from app.core.exceptions import AppError
from app.main import app
from app.services.diagnose import (
    DiagnoseService,
    _disease_sentences,
    assess_payload,
    canonical_disease,
    parse_vision_json,
    prepare_image,
)

client = TestClient(app)

PNG_BYTES = b"\x89PNG\r\n\x1a\n" + b"\x00" * 64
PNG_B64 = base64.b64encode(PNG_BYTES).decode("ascii")


def test_canonical_disease_maps_aliases_and_rejects_unknown() -> None:
    assert canonical_disease("稻瘟病（叶瘟）") == "稻瘟病"
    assert canonical_disease("穗颈瘟") == "稻瘟病"
    assert canonical_disease("稻纵卷叶螟") == "稻纵卷叶螟"
    assert canonical_disease("非水稻或无法判断") is None
    assert canonical_disease("其他病虫害") is None


def test_parse_vision_json_tolerates_markdown_fence() -> None:
    payload = parse_vision_json(
        '```json\n{"status":"ok","disease":"纹枯病","confidence":0.7}\n```'
    )
    assert payload["disease"] == "纹枯病"


def test_low_confidence_is_downgraded_to_uncertain() -> None:
    result = assess_payload(
        {
            "status": "ok",
            "disease": "稻瘟病（叶瘟）",
            "confidence": 0.42,
            "severity": "中",
            "evidence": ["叶片有梭形病斑"],
        }
    )
    assert result.status == "uncertain"
    assert result.severity == "不确定"
    assert result.disease == "稻瘟病（叶瘟）"


def test_non_rice_image_is_not_forced_into_a_diagnosis() -> None:
    result = assess_payload(
        {
            "status": "uncertain",
            "disease": "非水稻或无法判断",
            "confidence": 0.2,
            "severity": "不确定",
            "evidence": [],
            "uncertain_reason": "画面中没有水稻叶片",
        }
    )
    assert result.status == "uncertain"
    assert result.disease == "无法确定"
    assert result.canonical is None


def test_advice_sentences_stay_on_topic_and_complete() -> None:
    content = "稻瘟病（叶瘟）：破口前施药。纹枯病：病丛率达 20% 时防治。稻飞虱可用吡蚜"
    assert _disease_sentences(content, "稻瘟病") == ["稻瘟病（叶瘟）：破口前施药。"]


def test_prepare_image_rejects_non_image_bytes() -> None:
    with pytest.raises(AppError) as exc:
        prepare_image(base64.b64encode(b"not an image" * 10).decode("ascii"), "image/jpeg")
    assert exc.value.status_code == 422


def test_prepare_image_uses_sniffed_mime() -> None:
    _, mime, data_url = prepare_image(PNG_B64, "image/jpeg")
    assert mime == "image/png"
    assert data_url.startswith("data:image/png;base64,")


def test_diagnose_without_vision_key_returns_actionable_error(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(settings, "vision_api_key", "")
    response = client.post(
        "/api/diagnose",
        json={"image_base64": PNG_B64, "mime_type": "image/png"},
    )
    assert response.status_code == 503
    body = response.json()
    assert body["error"]["code"] == "VISION_NOT_CONFIGURED"
    assert "VISION_API_KEY" in body["error"]["message"]


def test_diagnose_returns_knowledge_grounded_advice(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(settings, "vision_api_key", "test-key")

    async def fake_call(self: DiagnoseService, data_url: str) -> str:
        return (
            '{"status":"ok","disease":"稻瘟病（叶瘟）","confidence":0.86,'
            '"severity":"中","evidence":["叶片可见梭形病斑，中央灰白"],'
            '"uncertain_reason":""}'
        )

    monkeypatch.setattr(DiagnoseService, "_call_vision", fake_call)
    response = client.post(
        "/api/diagnose",
        json={"image_base64": PNG_B64, "mime_type": "image/png"},
    )
    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "ok"
    assert body["disease"] == "稻瘟病（叶瘟）"
    assert body["confidence"] == 0.86
    assert body["advice"]
    assert "稻瘟病" in "".join(body["advice"])
    assert "农业农村" in body["knowledge_source"]
    assert "不替代" in body["disclaimer"]


def test_diagnose_invalid_image_is_rejected(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(settings, "vision_api_key", "test-key")
    response = client.post(
        "/api/diagnose",
        json={
            "image_base64": base64.b64encode(b"definitely not an image" * 10).decode("ascii"),
            "mime_type": "image/jpeg",
        },
    )
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "INVALID_IMAGE"
