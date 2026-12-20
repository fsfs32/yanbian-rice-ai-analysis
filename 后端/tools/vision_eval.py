#!/usr/bin/env python
"""在带标签的水稻图片集上评估视觉初筛。

清单格式（JSON 数组，图片路径相对于清单所在目录）：
    [
      {"image": "samples/rice_blast_01.jpg", "expected": "稻瘟病"},
      {"image": "samples/not_rice_01.jpg", "expected": "uncertain"}
    ]

expected 填白名单中的病名，或 uncertain（应当拒识 / 无法判断）。
仓库不附带带标签图片数据集；本脚本只提供可复现的评测入口，不会伪造准确率。

用法（在后端目录下）：
    .venv\\Scripts\\python.exe tools/vision_eval.py --manifest samples/manifest.json
    .venv\\Scripts\\python.exe tools/vision_eval.py --manifest samples/manifest.json --dry-run
    .venv\\Scripts\\python.exe tools/vision_eval.py --manifest samples/manifest.json --out result.json
"""
from __future__ import annotations

import argparse
import asyncio
import base64
import json
import mimetypes
import sys
from dataclasses import dataclass
from pathlib import Path
from typing import Any

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.core.config import settings  # noqa: E402
from app.services.diagnose import (  # noqa: E402
    SUPPORTED_DISEASES,
    DiagnoseService,
    canonical_disease,
)

VALID_EXPECTED = set(SUPPORTED_DISEASES) | {"uncertain"}
ALLOWED_MIME = {"image/jpeg", "image/png", "image/webp"}


@dataclass(frozen=True)
class Sample:
    image: Path
    expected: str


def load_manifest(manifest_path: Path) -> list[Sample]:
    """读取并校验清单；路径与标签错误尽早暴露，避免跑题。"""
    # Windows 记事本 / PowerShell 生成的 UTF-8 文件可能带 BOM
    raw = json.loads(manifest_path.read_text(encoding="utf-8-sig"))
    if not isinstance(raw, list) or not raw:
        raise ValueError("清单必须是非空 JSON 数组")
    base = manifest_path.parent
    samples: list[Sample] = []
    for index, item in enumerate(raw):
        if not isinstance(item, dict):
            raise ValueError(f"第 {index + 1} 条不是对象")
        image = item.get("image")
        expected = item.get("expected")
        if not isinstance(image, str) or not image.strip():
            raise ValueError(f"第 {index + 1} 条缺少 image")
        if expected not in VALID_EXPECTED:
            raise ValueError(
                f"第 {index + 1} 条 expected={expected!r} 不在白名单或 uncertain 中"
            )
        path = (base / image).resolve()
        if not path.is_file():
            raise ValueError(f"图片不存在：{path}")
        if path.suffix.lower() not in {".jpg", ".jpeg", ".png", ".webp"}:
            raise ValueError(f"不支持的图片扩展名：{path}")
        samples.append(Sample(path, expected))
    return samples


def _mime(path: Path) -> str:
    mime = mimetypes.guess_type(path.name)[0]
    if mime not in ALLOWED_MIME:
        raise ValueError(f"无法判断图片 MIME 类型：{path}")
    return mime


async def evaluate(service: DiagnoseService, samples: list[Sample]) -> list[dict[str, Any]]:
    results: list[dict[str, Any]] = []
    for sample in samples:
        raw = sample.image.read_bytes()
        try:
            response = await service.diagnose(
                base64.b64encode(raw).decode("ascii"),
                _mime(sample.image),
            )
            predicted = (
                "uncertain"
                if response.status == "uncertain"
                else (canonical_disease(response.disease) or response.disease)
            )
            results.append(
                {
                    "image": str(sample.image),
                    "expected": sample.expected,
                    "status": response.status,
                    "predicted": predicted,
                    "confidence": response.confidence,
                    "raw_disease": response.disease,
                    "model": response.model,
                    "error": None,
                }
            )
        except Exception as exc:  # noqa: BLE001  单张图片失败不应中断整批评测
            results.append(
                {
                    "image": str(sample.image),
                    "expected": sample.expected,
                    "status": "error",
                    "predicted": None,
                    "confidence": None,
                    "raw_disease": None,
                    "model": settings.vision_model,
                    "error": str(exc)[:300],
                }
            )
    return results


def summarize(results: list[dict[str, Any]]) -> dict[str, Any]:
    ok_results = [r for r in results if r["status"] != "error"]
    errors = len(results) - len(ok_results)
    disease = [r for r in ok_results if r["expected"] != "uncertain"]
    uncertain = [r for r in ok_results if r["expected"] == "uncertain"]

    disease_correct = sum(
        1 for r in disease if r["status"] == "ok" and r["predicted"] == r["expected"]
    )
    disease_abstain = sum(1 for r in disease if r["status"] == "uncertain")
    disease_answered = len(disease) - disease_abstain
    uncertain_correct = sum(1 for r in uncertain if r["status"] == "uncertain")
    overall_correct = disease_correct + uncertain_correct
    total = len(results)

    def ratio(numerator: int, denominator: int) -> float | None:
        return round(numerator / denominator * 100, 1) if denominator else None

    by_expected: dict[str, dict[str, Any]] = {}
    confusion: dict[str, dict[str, int]] = {}
    for label in sorted({r["expected"] for r in ok_results}):
        subset = [r for r in ok_results if r["expected"] == label]
        correct = sum(
            1
            for r in subset
            if (r["status"] == "uncertain" if label == "uncertain" else (
                r["status"] == "ok" and r["predicted"] == label
            ))
        )
        abstain = sum(1 for r in subset if r["status"] == "uncertain")
        by_expected[label] = {
            "total": len(subset),
            "correct": correct,
            "accuracy_pct": ratio(correct, len(subset)),
            "abstain": abstain,
            "abstain_rate_pct": ratio(abstain, len(subset)),
        }
        buckets = confusion.setdefault(label, {})
        for r in subset:
            key = str(r["predicted"])
            buckets[key] = buckets.get(key, 0) + 1

    return {
        "total": total,
        "errors": errors,
        "overall_accuracy_pct": ratio(overall_correct, total),
        "disease_total": len(disease),
        "disease_correct": disease_correct,
        "disease_top1_accuracy_pct": ratio(disease_correct, len(disease)),
        "disease_answered": disease_answered,
        "disease_abstain": disease_abstain,
        "disease_abstain_rate_pct": ratio(disease_abstain, len(disease)),
        "disease_answered_accuracy_pct": ratio(
            disease_correct, disease_answered
        ),
        "uncertain_total": len(uncertain),
        "uncertain_correct": uncertain_correct,
        "uncertain_abstain_rate_pct": ratio(uncertain_correct, len(uncertain)),
        "by_expected": by_expected,
        "confusion": confusion,
    }


async def main_async(
    service: DiagnoseService, samples: list[Sample], out: Path | None
) -> int:
    results = await evaluate(service, samples)
    for item in results:
        if item["error"]:
            print(f"ERROR  {item['image']}  {item['error']}")
        else:
            mark = "OK " if (
                (item["expected"] == "uncertain" and item["status"] == "uncertain")
                or (
                    item["expected"] != "uncertain"
                    and item["status"] == "ok"
                    and item["predicted"] == item["expected"]
                )
            ) else "MISS"
            print(
                f"{mark}  {Path(item['image']).name:<28} 期望={item['expected']:<8} "
                f"实际={item['predicted']} (confidence={item['confidence']})"
            )

    summary = summarize(results)
    print("-" * 78)
    print(json.dumps(summary, ensure_ascii=False, indent=2))
    if out is not None:
        payload = {"summary": summary, "results": results}
        out.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
        print(f"已写入：{out}")
    return 0


def main() -> int:
    parser = argparse.ArgumentParser(description="带标签水稻图片集的视觉初筛评测")
    parser.add_argument("--manifest", required=True, type=Path, help="JSON 清单路径")
    parser.add_argument("--dry-run", action="store_true", help="只校验清单和路径，不调用模型")
    parser.add_argument("--out", type=Path, default=None, help="可选：输出逐图结果 JSON")
    args = parser.parse_args()

    try:
        samples = load_manifest(args.manifest)
    except (OSError, ValueError, json.JSONDecodeError) as exc:
        print(f"清单校验失败：{exc}", file=sys.stderr)
        return 2

    if args.dry_run:
        print(f"清单校验通过：{len(samples)} 张图片")
        return 0
    if not settings.vision_api_key.strip():
        print("未配置 VISION_API_KEY，无法调用视觉模型评测。", file=sys.stderr)
        return 2

    service = DiagnoseService()
    return asyncio.run(main_async(service, samples, args.out))


if __name__ == "__main__":
    raise SystemExit(main())
