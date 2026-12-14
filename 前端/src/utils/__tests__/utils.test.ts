// 前端纯函数单元测试：KPI 计算、单位显示、响应校验
// 这几块是「数据算错」与「结构与后端不一致」的高发地带，用测试锁住
import { describe, expect, it } from 'vitest';
import { calcKpi, formatNumber, formatWan } from '../calcKpi';
import { buildOption, FIELD_LABEL } from '../chartOption';
import { sampleSeries } from '../csvInsight';
import { fitMapLayoutSize } from '../mapOption';
import { getMockResponse } from '../mockData';
import { validateAskResponse } from '../validateAskResponse';

describe('calcKpi 指标计算', () => {
  it('按年份序列算出总量、峰值年份与均值', () => {
    const result = calcKpi(['2016', '2017', '2018'], [17.4, 19.7, 21.91]);
    expect(result.total).toBeCloseTo(59.01, 2);
    expect(result.maxYear).toBe('2018');
    expect(result.maxValue).toBeCloseTo(21.91, 2);
    expect(result.avg).toBeCloseTo(19.67, 2);
  });

  it('单元素时均值等于自身', () => {
    const result = calcKpi([2025], [21.85]);
    expect(result.maxYear).toBe(2025);
    expect(result.avg).toBeCloseTo(21.85, 2);
  });

  it('空序列不会抛错，均值归零', () => {
    const result = calcKpi([], []);
    expect(result.total).toBe(0);
    expect(result.avg).toBe(0);
  });

  it('年份乱序时仍能取到正确的峰值年份', () => {
    const result = calcKpi(['2025', '2021', '2016'], [21.85, 25.22, 17.4]);
    expect(result.maxYear).toBe('2021');
  });

  it('latest 取序列最后一项与年份（年份序列用于「最新年产量」卡片）', () => {
    const result = calcKpi([2016, 2017, 2025], [17.4, 19.7, 21.85]);
    expect(result.latest).toBeCloseTo(21.85, 2);
    expect(result.latestLabel).toBe(2025);
  });
});

describe('单位显示', () => {
  it('产量单位是万吨，与数据源口径一致', () => {
    // 数据源里的产量是 21.85 这类万吨数值；这里锁死标签，防止再写回「吨」
    expect(FIELD_LABEL.yield).toBe('产量（万吨）');
    expect(FIELD_LABEL.yield).not.toContain('产量（吨）');
  });

  it('产值单位是亿元', () => {
    expect(FIELD_LABEL.revenue).toBe('产值（亿元）');
    // 项目口径是「产量 × 均价」的产值估算，界面不能写成官方销售额
    expect(FIELD_LABEL.revenue).not.toContain('销售额');
  });

  it('万吨格式化保留一位小数', () => {
    expect(formatWan(21.85)).toBe('21.9 万吨');
    expect(formatWan(25.22)).toBe('25.2 万吨');
  });

  it('千分位格式化取整', () => {
    expect(formatNumber(12345.6)).toBe('12,346');
    expect(formatNumber(0)).toBe('0');
  });
});

describe('validateAskResponse 结构校验', () => {
  const valid = {
    chart_config: { chart_type: 'line', x_field: 'year', y_field: 'yield', title: '产量趋势' },
    labels: ['2016', '2017'],
    values: [17.4, 19.7],
    summary: '产量稳步上升',
  };

  it('合法响应能通过', () => {
    const result = validateAskResponse(valid);
    expect(result.ok).toBe(true);
  });

  it('缺少 summary 判定失败', () => {
    const rest: Record<string, unknown> = { ...valid };
    delete rest.summary;
    const result = validateAskResponse(rest);
    expect(result.ok).toBe(false);
  });

  it('非法图表类型判定失败', () => {
    const result = validateAskResponse({
      ...valid,
      chart_config: { ...valid.chart_config, chart_type: 'radar' },
    });
    expect(result.ok).toBe(false);
  });

  it('labels 与 values 长度不一致判定失败', () => {
    const result = validateAskResponse({ ...valid, labels: ['2016'], values: [17.4, 19.7] });
    expect(result.ok).toBe(false);
  });

  it('非对象输入判定失败', () => {
    expect(validateAskResponse(null).ok).toBe(false);
    expect(validateAskResponse('字符串').ok).toBe(false);
  });
});

describe('图表系列与数据抽稀', () => {
  it('单序列图的系列名跟随 Y 轴字段，产值图不会显示成产量', () => {
    const option = buildOption([2020, 2021], [4.5, 5.1], 'line', undefined, '产值（亿元）');
    const series = option.series as Array<{ name?: string }>;
    expect(series[0]?.name).toBe('产值（亿元）');
  });

  it('大文件抽稀到上限且保留首尾点', () => {
    const values = Array.from({ length: 5000 }, (_, i) => i);
    const labels = values.map((v) => String(v));
    const sampled = sampleSeries(labels, values, 500);
    expect(sampled.values).toHaveLength(500);
    expect(sampled.values[0]).toBe(0);
    expect(sampled.values[499]).toBe(4999);
  });
});

describe('地图尺寸按真实宽高比收敛在容器内', () => {
  const W = 900;
  const H = 500;

  /** 按 ECharts 规则把 layoutSize 还原成实际绘制宽高：比例 ≥ 1 时是宽度，< 1 时是高度 */
  const drawnSize = (size: number, aspect: number) =>
    aspect >= 1 ? { width: size, height: size / aspect } : { width: size * aspect, height: size };

  it.each([
    ['省级长条', 1.51],
    ['长春近似', 1.25],
    ['吉林市近方形', 0.93],
    ['松原更扁', 1.68],
    ['白城中等', 1.12],
  ])('%s 地图不超出容器', (_label, aspect) => {
    const { width, height } = drawnSize(fitMapLayoutSize(W, H, aspect), aspect);
    expect(width).toBeLessThanOrEqual(W);
    expect(height).toBeLessThanOrEqual(H);
  });

  it('宽地图仍尽量铺满高度', () => {
    const size = fitMapLayoutSize(W, H, 1.51);
    expect(drawnSize(size, 1.51).height).toBeGreaterThan(H * 0.9);
  });

  it('宽高比缺失时退回省级比例，不产生 NaN', () => {
    expect(fitMapLayoutSize(W, H, 0)).toBe(fitMapLayoutSize(W, H, 1.5));
  });
});

describe('演示兜底不与问题打架', () => {
  it('知识类问题不硬套产量趋势图', () => {
    const res = getMockResponse('稻瘟病怎么防治?');
    expect(res.labels).toHaveLength(0);
    expect(res.values).toHaveLength(0);
    expect(res.summary).toContain('演示模式');
    expect(res.summary).not.toContain('倒 U');
  });

  it('数据类问题仍按内置数据出图', () => {
    const res = getMockResponse('2016 到 2025 年产量趋势');
    expect(res.labels).toHaveLength(10);
    expect(res.values).toHaveLength(10);
    expect(res.summary).toContain('倒 U');
  });

  it('寒暄不进产量图', () => {
    const res = getMockResponse('你好');
    expect(res.labels).toHaveLength(0);
  });
});
