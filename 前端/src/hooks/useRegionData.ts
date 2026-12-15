// 地图看板的远程数据：可选年份、某年市州产量、异常预警。
// 三个只读 GET 各自可中止：切换年份 / 卸载页面时旧请求作废，不回写过期数据。
import { useEffect, useState, type Dispatch, type SetStateAction } from 'react';
import { fetchAnomalies, fetchAvailableYears, fetchRegions } from '../api/regions';
import type { AnomaliesResponse, RegionsResponse } from '../types';

/** 后端不可用时的兜底年份：与后端默认年份保持一致 */
export const FALLBACK_YEAR = 2025;

export interface RegionDataState {
  data: RegionsResponse | null;
  failed: boolean;
  anomalies: AnomaliesResponse | null;
  anomaliesFailed: boolean;
  years: number[];
  year: number | null;
  setYear: Dispatch<SetStateAction<number | null>>;
}

export function useRegionData(): RegionDataState {
  const [data, setData] = useState<RegionsResponse | null>(null);
  const [failed, setFailed] = useState(false);
  const [anomalies, setAnomalies] = useState<AnomaliesResponse | null>(null);
  const [anomaliesFailed, setAnomaliesFailed] = useState(false);
  const [years, setYears] = useState<number[]>([]);
  const [year, setYear] = useState<number | null>(null);

  // 年份列表来自后端 CSV，新增年份后无需改前端
  useEffect(() => {
    const controller = new AbortController();
    let alive = true;

    void fetchAvailableYears(controller.signal)
      .then((payload) => {
        if (!alive) return;
        setYears(payload.years);
        setYear(payload.default ?? payload.years[payload.years.length - 1] ?? FALLBACK_YEAR);
      })
      .catch(() => {
        if (alive) setYear(FALLBACK_YEAR);
      });

    return () => {
      alive = false;
      controller.abort();
    };
  }, []);

  useEffect(() => {
    if (year === null) return;
    const controller = new AbortController();
    let alive = true;

    void fetchRegions(year, controller.signal)
      .then((payload) => {
        if (!alive) return;
        setData(payload);
        setFailed(false);
      })
      .catch(() => {
        if (alive) setFailed(true);
      });

    return () => {
      alive = false;
      controller.abort();
    };
  }, [year]);

  // 异常预警：与年份无关（扫的是全部历史年份），进入页面拉一次即可
  useEffect(() => {
    const controller = new AbortController();
    let alive = true;

    void fetchAnomalies(controller.signal)
      .then((payload) => {
        if (!alive) return;
        setAnomalies(payload);
        setAnomaliesFailed(false);
      })
      .catch(() => {
        if (alive) setAnomaliesFailed(true);
      });

    return () => {
      alive = false;
      controller.abort();
    };
  }, []);

  return { data, failed, anomalies, anomaliesFailed, years, year, setYear };
}
