import { describe, expect, it } from 'vitest';
import type { RegionYieldItem } from '../../types';
import { buildRegionMapOption } from '../mapOption';

const yushu: RegionYieldItem = {
  name: '榆树市',
  official_name: '榆树市',
  code: '220182',
  yield_wan_t: 53.6562,
  published: true,
  rank: null,
  share_pct: 38.1,
  note: '',
};

const nanguan: RegionYieldItem = {
  name: '南关区',
  official_name: '南关区',
  code: '220102',
  yield_wan_t: null,
  published: false,
  rank: null,
  share_pct: null,
  note: '2021 年起按市辖区合计公布',
};

function seriesData(items: RegionYieldItem[]) {
  const option = buildRegionMapOption(
    items,
    null,
    true,
    'jilin-220100',
    '100%',
    '全市',
    true,
  );
  return (option.series as { data: Record<string, unknown>[] }[])[0].data;
}

describe('buildRegionMapOption', () => {
  it('县级 tooltip 使用所属市州的占比口径', () => {
    const option = buildRegionMapOption(
      [yushu],
      null,
      true,
      'jilin-220100',
      '100%',
      '全市',
    );
    const formatter = (option.tooltip as { formatter: (param: { name: string }) => string })
      .formatter;

    const html = formatter({ name: '榆树市' });
    expect(html).toContain('占全市 38.1%');
    expect(html).not.toContain('占全省');
  });

  it('选中与悬停态保留产量色阶，不落到 ECharts 默认金色', () => {
    const [published, unpublished] = seriesData([yushu, nanguan]);
    const selected = published.select as { itemStyle: { areaColor: string } };
    const hovered = published.emphasis as { itemStyle: { areaColor: string } };
    const gray = unpublished.select as { itemStyle: { areaColor: string } };

    expect(selected.itemStyle.areaColor).toBe('#aecd85');
    expect(hovered.itemStyle.areaColor).toBe('#aecd85');
    expect(gray.itemStyle.areaColor).toBe('#eceef0');
  });

  it('县级标签显示产量，未公布区域仍只显示名称', () => {
    const [published, unpublished] = seriesData([yushu, nanguan]);

    expect(published.label).toMatchObject({ formatter: '榆树市\n53.7' });
    expect(unpublished.label).toMatchObject({ color: '#2f3438' });
    expect(unpublished.label).not.toHaveProperty('formatter');
  });
});
