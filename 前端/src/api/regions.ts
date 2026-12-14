// 地图看板数据请求：/api/regions 与 /api/regions/counties
// 与 askApi 一样只做「发请求 + 错误归一化」，不做任何业务计算
import type {
  AnomaliesResponse,
  AvailableYearsResponse,
  CountiesResponse,
  RegionsResponse,
} from '../types';
import { HttpError, NetworkError, TimeoutError } from '../utils/normalizeError';

const API_BASE_URL: string = import.meta.env.VITE_API_BASE_URL ?? 'http://127.0.0.1:8000';
const TIMEOUT_MS = 8000;

/** 统一处理超时、网络错误与外部中止，两个接口共用 */
async function requestJson<T>(path: string, signal?: AbortSignal): Promise<T> {
  const controller = new AbortController();
  const onExternalAbort = () => controller.abort();
  signal?.addEventListener('abort', onExternalAbort);
  const timeoutId = setTimeout(() => controller.abort(), TIMEOUT_MS);

  try {
    let response: Response;
    try {
      response = await fetch(`${API_BASE_URL}${path}`, { method: 'GET', signal: controller.signal });
    } catch {
      if (controller.signal.aborted) throw new TimeoutError();
      throw new NetworkError();
    }

    if (!response.ok) throw new HttpError(response.status);
    return (await response.json()) as T;
  } finally {
    clearTimeout(timeoutId);
    signal?.removeEventListener('abort', onExternalAbort);
  }
}

/** 可选年份列表（来自后端 CSV 中已录入的年份） */
export function fetchAvailableYears(signal?: AbortSignal): Promise<AvailableYearsResponse> {
  return requestJson<AvailableYearsResponse>('/api/regions/years', signal);
}

/** 市州看板数据（产量、排名、占比与延边州趋势） */
export function fetchRegions(year: number, signal?: AbortSignal): Promise<RegionsResponse> {
  return requestJson<RegionsResponse>(`/api/regions?year=${year}`, signal);
}

/**
 * 某个市州下辖县的产量（下钻用）。
 * 县级数据还没录入时后端返回空数组 + 说明，前端据此展示「待录入」空态。
 */
export function fetchCounties(
  parentCode: string,
  year: number,
  signal?: AbortSignal,
): Promise<CountiesResponse> {
  return requestJson<CountiesResponse>(
    `/api/regions/counties?parent=${parentCode}&year=${year}`,
    signal,
  );
}

/**
 * 产量异常预警清单（由后端确定性规则算好，前端只负责展示与跳转追问）。
 */
export function fetchAnomalies(signal?: AbortSignal): Promise<AnomaliesResponse> {
  return requestJson<AnomaliesResponse>('/api/regions/anomalies', signal);
}
