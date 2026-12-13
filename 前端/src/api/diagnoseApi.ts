// 拍照识别 API：只请求本机后端 /api/diagnose，前端不接触任何模型 Key
import type { DiagnosisResult } from '../types';

const API_BASE_URL: string = import.meta.env.VITE_API_BASE_URL ?? 'http://127.0.0.1:8000';
const TIMEOUT_MS = 60000;

export type DiagnoseOutcome =
  | { ok: true; data: DiagnosisResult }
  | { ok: false; message: string };

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result ?? '');
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(new Error('READ_FAILED'));
    reader.readAsDataURL(blob);
  });
}

export async function diagnoseImage(image: Blob, signal?: AbortSignal): Promise<DiagnoseOutcome> {
  const controller = new AbortController();
  const onAbort = () => controller.abort();
  signal?.addEventListener('abort', onAbort);
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);

  try {
    let imageBase64: string;
    try {
      imageBase64 = await blobToBase64(image);
    } catch {
      return { ok: false, message: '无法读取图片，请重新选择' };
    }

    let response: Response;
    try {
      response = await fetch(`${API_BASE_URL}/api/diagnose`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          image_base64: imageBase64,
          mime_type: image.type || 'image/jpeg',
        }),
        signal: controller.signal,
      });
    } catch {
      return {
        ok: false,
        message: controller.signal.aborted ? '识别超时，请重试' : '网络连接失败，请检查网络后重试',
      };
    }

    if (!response.ok) {
      let message =
        response.status === 413 ? '图片过大，请重新拍摄或换一张' : '识别失败，请稍后重试';
      try {
        const body = (await response.json()) as { error?: { message?: string } };
        if (body.error?.message) message = body.error.message;
      } catch {
        // 非 JSON 错误体时保留状态码提示
      }
      return { ok: false, message };
    }

    try {
      const data = (await response.json()) as DiagnosisResult;
      if (typeof data.disease !== 'string' || typeof data.status !== 'string') {
        return { ok: false, message: '识别结果解析失败，请重试' };
      }
      return { ok: true, data };
    } catch {
      return { ok: false, message: '识别结果解析失败，请重试' };
    }
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
}
