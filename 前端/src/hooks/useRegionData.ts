// 地图看板的远程数据：可选年份、某年市州产量、异常预警。
// 三个只读 GET 交给 TanStack Query：缓存、去重、失效、请求取消都由它负责，
// 切换年份即改变 queryKey，旧请求自动作废、不回写过期数据。
import { useEffect, useState, type Dispatch, type SetStateAction } from 'react';
import { useQuery } from '@tanstack/react-query';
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

// 年份列表与异常预警与年份无关、数据稳定，缓存 5 分钟避免重复请求
const STALE_TIME_MS = 5 * 60 * 1000;

export function useRegionData(): RegionDataState {
  const [year, setYear] = useState<number | null>(null);

  const yearsQuery = useQuery({
    queryKey: ['regions', 'years'],
    queryFn: ({ signal }) => fetchAvailableYears(signal),
    staleTime: STALE_TIME_MS,
  });

  const anomaliesQuery = useQuery({
    queryKey: ['regions', 'anomalies'],
    queryFn: ({ signal }) => fetchAnomalies(signal),
    staleTime: STALE_TIME_MS,
  });

  // 年份默认值：年份列表到达后落到默认/最新；列表请求失败则兜底年份
  useEffect(() => {
    if (year !== null) return;
    if (yearsQuery.data) {
      const payload = yearsQuery.data;
      setYear(payload.default ?? payload.years[payload.years.length - 1] ?? FALLBACK_YEAR);
    } else if (yearsQuery.isError) {
      setYear(FALLBACK_YEAR);
    }
  }, [year, yearsQuery.data, yearsQuery.isError]);

  const regionsQuery = useQuery({
    queryKey: ['regions', 'byYear', year],
    queryFn: ({ signal }) => fetchRegions(year as number, signal),
    enabled: year !== null,
    staleTime: STALE_TIME_MS,
  });

  return {
    data: regionsQuery.data ?? null,
    failed: regionsQuery.isError,
    anomalies: anomaliesQuery.data ?? null,
    anomaliesFailed: anomaliesQuery.isError,
    years: yearsQuery.data?.years ?? [],
    year,
    setYear,
  };
}
