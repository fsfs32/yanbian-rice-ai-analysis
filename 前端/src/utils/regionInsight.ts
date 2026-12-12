// 地图看板的纯计算：排名行、差距、趋势变化、格式化的数字
// 全部是纯函数，便于单测，也保证「页面上的每个数字都是算出来的，不是抄的」
import type { RegionTrendPoint, RegionYieldItem } from '../types';
import { toShortName } from './mapTheme';

/**
 * 把「边界数据里的区域名」与「已录入的数据」对齐。
 * 边界里有、数据里没有的区域补一条未公布，避免默认填色被误读成有产量。
 */
export function mergeRegionItems(
  names: string[],
  items: RegionYieldItem[],
  missingNote: string,
): RegionYieldItem[] {
  const byOfficial = new Map(items.map((item) => [item.official_name, item]));
  return names.map(
    (name) =>
      byOfficial.get(name) ?? {
        name: toShortName(name),
        official_name: name,
        code: '',
        yield_wan_t: null,
        published: false,
        rank: null,
        share_pct: null,
        note: missingNote,
      },
  );
}

/** 排名列表里的一行 */
export interface RankRow {
  name: string;
  value: number | null;
  share: number | null;
  rank: number | null;
  /** 条形相对最高值的长度百分比（0—100），未公布为 0 */
  barPct: number;
  published: boolean;
}

/** 产量数字：保留两位小数；未公布时明确写「未公布」，不用 0 或「-」 */
export function formatWan(value: number | null): string {
  return value === null ? '未公布' : value.toFixed(2);
}

/** 占比文字：一位小数，缺值返回空串 */
export function formatShare(share: number | null): string {
  return share === null ? '' : `${share.toFixed(1)}%`;
}

/**
 * 构造排名行：已公布的按产量降序在前，未公布的按原顺序排在最后。
 * 未公布项不允许参与排名，避免出现「白山市第 9 名 0 万吨」这种误导。
 */
export function buildRankRows(cities: RegionYieldItem[]): RankRow[] {
  const published = cities
    .filter((city) => city.published && city.yield_wan_t !== null)
    .sort((a, b) => (b.yield_wan_t ?? 0) - (a.yield_wan_t ?? 0));
  const unpublished = cities.filter((city) => !city.published || city.yield_wan_t === null);
  const max = published[0]?.yield_wan_t ?? 0;

  return [...published, ...unpublished].map((city, index) => ({
    name: city.name,
    value: city.yield_wan_t,
    share: city.share_pct,
    rank: published.includes(city) ? index + 1 : null,
    barPct: city.yield_wan_t === null || max === 0 ? 0 : (city.yield_wan_t / max) * 100,
    published: city.published && city.yield_wan_t !== null,
  }));
}

/** 与上一名的差距（第 1 名返回 null）；未公布项返回 null */
export function gapToPrevious(rows: RankRow[], name: string): { target: string; gap: number } | null {
  const index = rows.findIndex((row) => row.name === name);
  if (index <= 0) return null;
  const current = rows[index];
  const previous = rows[index - 1];
  if (!current.published || current.value === null || previous.value === null) return null;
  return { target: previous.name, gap: Number((previous.value - current.value).toFixed(2)) };
}

/** 趋势首末变化：返回起止年份、绝对增量和百分比；不足两点返回 null */
export function trendChange(
  points: RegionTrendPoint[],
): { from: number; to: number; delta: number; pct: number } | null {
  if (points.length < 2) return null;
  const first = points[0];
  const last = points[points.length - 1];
  const delta = Number((last.yield_wan_t - first.yield_wan_t).toFixed(2));
  const pct = first.yield_wan_t === 0 ? 0 : Number(((delta / first.yield_wan_t) * 100).toFixed(1));
  return { from: first.year, to: last.year, delta, pct };
}
