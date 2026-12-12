// 地图标签锚点：官方 cp 常贴在边界、县级数据又没有 cp，这里锁住「锚点落在区域内部」
import { describe, expect, it } from 'vitest';
import { assignLabelCenters, findInteriorPoint } from '../geoLabel';

type Ring = number[][];

interface TestGeo {
  features: { properties: Record<string, unknown>; geometry?: unknown }[];
}

function contains(x: number, y: number, ring: Ring): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

const square = (x0: number, y0: number, x1: number, y1: number): Ring => [
  [x0, y0],
  [x1, y0],
  [x1, y1],
  [x0, y1],
  [x0, y0],
];

describe('地图标签锚点', () => {
  it('方形区域的锚点在正中', () => {
    const [x, y] = findInteriorPoint(square(0, 0, 10, 10));
    expect(x).toBeCloseTo(5, 0);
    expect(y).toBeCloseTo(5, 0);
  });

  it('凹形区域的外接矩形中心在区域外时，锚点仍落在区域内', () => {
    // U 形：外接矩形中心 (5,5) 落在中间缺口里
    const u: Ring = [
      [0, 0],
      [10, 0],
      [10, 10],
      [7, 10],
      [7, 3],
      [3, 3],
      [3, 10],
      [0, 10],
      [0, 0],
    ];
    const [x, y] = findInteriorPoint(u);
    expect(contains(5, 5, u)).toBe(false);
    expect(contains(x, y, u)).toBe(true);
  });

  it('MultiPolygon 取面积最大的主体，不会把标签放到飞地上', () => {
    const geo: TestGeo = {
      features: [
        {
          properties: { name: '测试区' },
          geometry: {
            type: 'MultiPolygon',
            coordinates: [[square(100, 100, 102, 102)], [square(0, 0, 10, 10)]],
          },
        },
      ],
    };
    assignLabelCenters(geo);
    const cp = geo.features[0].properties.cp as number[];
    expect(cp[0]).toBeCloseTo(5, 0);
    expect(cp[1]).toBeCloseTo(5, 0);
  });

  it('已有的 cp（市政府驻地）会被替换成区域中心', () => {
    const geo: TestGeo = {
      features: [
        {
          properties: { cp: [0.2, 0.2] },
          geometry: { type: 'Polygon', coordinates: [square(0, 0, 10, 10)] },
        },
      ],
    };
    assignLabelCenters(geo);
    const cp = geo.features[0].properties.cp as number[];
    expect(cp[0]).toBeCloseTo(5, 0);
    expect(cp[1]).toBeCloseTo(5, 0);
  });

  it('没有几何信息的 feature 不会抛错', () => {
    const geo: TestGeo = { features: [{ properties: { name: '空' } }] };
    expect(() => assignLabelCenters(geo)).not.toThrow();
  });
});
