// 地图看板数据请求：/api/regions、/api/regions/counties、/api/regions/anomalies
// 与 askApi 一样只做「发请求 + 错误归一化 + 网络类错误退避重试」，不做业务计算
import type {
  AnomaliesResponse,
  AvailableYearsResponse,
  CountiesResponse,
  RegionsResponse,
} from '../types';
import { HttpError, NetworkError, TimeoutError } from '../utils/normalizeError';

const API_BASE_URL: string = import.meta.env.VITE_API_BASE_URL ?? 'http://127.0.0.1:8000';
const TIMEOUT_MS = 8000;
// 这些接口都是只读 GET，可安全重试；网络抖动 / 超时时最多再试 2 次（300ms、600ms 退避）
const MAX_RETRIES = 2;
const BASE_BACKOFF_MS = 300;

/** 可被外部中止的等待 */
function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve();
      return;
    }
    const id = setTimeout(resolve, ms);
    signal?.addEventListener(
      'abort',
      () => {
        clearTimeout(id);
        resolve();
      },
      { once: true },
    );
  });
}

/** 单次请求：统一处理超时、网络错误与外部中止 */
async function requestOnce<T>(path: string, signal?: AbortSignal): Promise<T> {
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

/**
 * 只读接口的统一入口：网络错误 / 超时按退避重试，HTTP 错误与外部中止不重试。
 * 重试期间用户仍可切换年份——外部 signal 中止后立刻放弃剩余重试。
 */
async function requestJson<T>(path: string, signal?: AbortSignal): Promise<T> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= MAX_RETRIES; attempt += 1) {
    try {
      return await requestOnce<T>(path, signal);
    } catch (error) {
      lastError = error;
      const retryable = error instanceof NetworkError || error instanceof TimeoutError;
      if (!retryable || attempt === MAX_RETRIES || signal?.aborted) break;
      await sleep(BASE_BACKOFF_MS * 2 ** attempt, signal);
    }
  }
  throw lastError;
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
