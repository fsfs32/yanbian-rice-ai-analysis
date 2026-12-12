// 地图看板数据请求：GET /api/regions
// 与 askApi 一样只做「发请求 + 错误归一化」，不做任何业务计算
import type { RegionsResponse } from '../types';
import { HttpError, NetworkError, TimeoutError } from '../utils/normalizeError';

const API_BASE_URL: string = import.meta.env.VITE_API_BASE_URL ?? 'http://127.0.0.1:8000';
const TIMEOUT_MS = 8000;

/**
 * 拉取地图看板数据（市州产量、排名、占比与延边州趋势）。
 * 失败时抛 HttpError / NetworkError / TimeoutError，由调用方决定降级方式。
 */
export async function fetchRegions(
  year: number,
  signal?: AbortSignal,
): Promise<RegionsResponse> {
  const controller = new AbortController();
  const onExternalAbort = () => controller.abort();
  signal?.addEventListener('abort', onExternalAbort);
  const timeoutId = setTimeout(() => controller.abort(), TIMEOUT_MS);

  try {
    let response: Response;
    try {
      response = await fetch(`${API_BASE_URL}/api/regions?year=${year}`, {
        method: 'GET',
        signal: controller.signal,
      });
    } catch {
      if (controller.signal.aborted) throw new TimeoutError();
      throw new NetworkError();
    }

    if (!response.ok) throw new HttpError(response.status);
    return (await response.json()) as RegionsResponse;
  } finally {
    clearTimeout(timeoutId);
    signal?.removeEventListener('abort', onExternalAbort);
  }
}
