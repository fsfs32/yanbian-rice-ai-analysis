// 看板纯函数测试：排名、差距、趋势与「未公布」的显示规则
import { describe, expect, it } from 'vitest';
import type { RegionYieldItem } from '../../types';
import { buildRankRows, formatShare, formatWan, gapToPrevious, trendChange } from '../regionInsight';
import { levelColor, toShortName, UNPUBLISHED_COLOR } from '../mapTheme';

const cities: RegionYieldItem[] = [
  {
    name: '长春市',
    official_name: '长春市',
    code: '220100',
    yield_wan_t: 141.68,
    published: true,
    rank: 2,
    share_pct: 20.75,
    note: '',
  },
  {
    name: '白城市',
    official_name: '白城市',
    code: '220800',
    yield_wan_t: 189.18,
    published: true,
    rank: 1,
    share_pct: 27.71,
    note: '',
  },
  {
    name: '白山市',
    official_name: '白山市',
    code: '220600',
    yield_wan_t: null,
    published: false,
    rank: null,
    share_pct: null,
    note: '未单列稻谷',
  },
];

describe('buildRankRows', () => {
  it('按产量降序排列，未公布项排在最后且没有名次', () => {
    const rows = buildRankRows(cities);

    expect(rows.map((row) => row.name)).toEqual(['白城市', '长春市', '白山市']);
    expect(rows[0].rank).toBe(1);
    expect(rows[0].barPct).toBe(100);
    expect(rows[2].rank).toBeNull();
    expect(rows[2].published).toBe(false);
    expect(rows[2].barPct).toBe(0);
  });
});

describe('gapToPrevious', () => {
  it('返回与上一名的差距', () => {
    const rows = buildRankRows(cities);

    expect(gapToPrevious(rows, '长春市')).toEqual({ target: '白城市', gap: 47.5 });
    expect(gapToPrevious(rows, '白城市')).toBeNull();
    expect(gapToPrevious(rows, '白山市')).toBeNull();
  });
});

describe('formatWan / formatShare', () => {
  it('未公布不显示 0', () => {
    expect(formatWan(null)).toBe('未公布');
    expect(formatWan(189.18)).toBe('189.18');
    expect(formatShare(null)).toBe('');
    expect(formatShare(27.71)).toBe('27.7%');
  });
});

describe('trendChange', () => {
  it('计算起止年份与绝对/相对变化', () => {
    const change = trendChange([
      { year: 2016, yield_wan_t: 17.4 },
      { year: 2021, yield_wan_t: 25.22 },
      { year: 2025, yield_wan_t: 21.85 },
    ]);

    expect(change).toEqual({ from: 2016, to: 2025, delta: 4.45, pct: 25.6 });
  });

  it('数据不足两点返回 null', () => {
    expect(trendChange([{ year: 2025, yield_wan_t: 21.85 }])).toBeNull();
  });
});

describe('mapTheme', () => {
  it('产量落进对应色阶，未公布返回浅灰', () => {
    expect(levelColor(null)).toBe(UNPUBLISHED_COLOR);
    expect(levelColor(14.34)).toBe('#eef4e4');
    expect(levelColor(21.85)).toBe('#d5e6bd');
    expect(levelColor(99.5)).toBe('#aecd85');
    expect(levelColor(141.68)).toBe('#83ab5c');
    expect(levelColor(189.18)).toBe('#5b8c3e');
  });

  it('行政全称转成界面短名', () => {
    expect(toShortName('延边朝鲜族自治州')).toBe('延边州');
    expect(toShortName('长春市')).toBe('长春市');
  });
});
