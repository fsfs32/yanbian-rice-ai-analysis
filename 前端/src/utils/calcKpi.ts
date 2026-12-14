// KPI 纯函数计算：合计、最新值、最高值年份、年均值，全部由 labels / values 实时计算，不写死

export interface KpiResult {
  /** 各数值相加（仅在「同一年份、不同地区」时才有意义，年份序列请勿用） */
  total: number;
  /** 序列最后一项（年份序列即最新一年产量） */
  latest: number;
  /** 序列最后一项对应的标签（年份序列即最新年份） */
  latestLabel: string | number;
  /** 最高产量对应年份 */
  maxYear: string | number;
  /** 最高产量（万吨） */
  maxValue: number;
  /** 年均产量（万吨） */
  avg: number;
}

export function calcKpi(labels: (string | number)[], values: number[]): KpiResult {
  const total = values.reduce((sum, v) => sum + v, 0);

  let maxValue = Number.NEGATIVE_INFINITY;
  let maxIndex = 0;
  values.forEach((v, i) => {
    if (v > maxValue) {
      maxValue = v;
      maxIndex = i;
    }
  });

  const avg = values.length > 0 ? total / values.length : 0;
  const lastIndex = values.length - 1;
  const latest = lastIndex >= 0 ? values[lastIndex] : 0;
  const latestLabel = lastIndex >= 0 ? labels[lastIndex] : '';

  return { total, latest, latestLabel, maxYear: labels[maxIndex], maxValue, avg };
}

/** 千分位格式化数字 */
export function formatNumber(value: number): string {
  return Math.round(value).toLocaleString('zh-CN');
}

/** 数值格式化：默认按万吨（产量口径），产值等其它口径可传入单位 */
export function formatWan(wanTons: number, unit = '万吨'): string {
  return `${wanTons.toFixed(1)} ${unit}`;
}
