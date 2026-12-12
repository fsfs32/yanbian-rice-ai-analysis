// 地图标签锚点：ECharts 只用 GeoJSON 的 properties.cp 作为区域标签位置，
// 缺省时退回外接矩形中心。官方数据的 cp 多为市政府驻地，往往贴着边界；
// 县级数据没有 cp，畸形区域（长条、环状）的矩形中心甚至落在区域外。
// 这里改算「区域内部的视觉中心」，保证文字落在色块里。

interface GeoFeatureLike {
  properties?: { cp?: number[] } & Record<string, unknown>;
  geometry?: {
    type?: string;
    coordinates?: unknown;
  };
}

type Ring = number[][];

/** 取出每个面（Polygon / MultiPolygon）的外环 */
function outerRings(feature: GeoFeatureLike): Ring[] {
  const geometry = feature.geometry;
  if (!geometry) return [];

  if (geometry.type === 'Polygon') {
    const outer = (geometry.coordinates as Ring[] | undefined)?.[0];
    return outer ? [outer] : [];
  }

  if (geometry.type === 'MultiPolygon') {
    return ((geometry.coordinates as Ring[][] | undefined) ?? [])
      .map((polygon) => polygon[0])
      .filter((outer) => outer.length > 0);
  }

  return [];
}

/** 鞋带公式求面积，用于在 MultiPolygon 里挑主体那块 */
function ringArea(ring: Ring): number {
  let sum = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    sum += ring[j][0] * ring[i][1] - ring[i][0] * ring[j][1];
  }
  return Math.abs(sum) / 2;
}

/** 射线法判断点是否在环内 */
function pointInRing(x: number, y: number, ring: Ring): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const xi = ring[i][0];
    const yi = ring[i][1];
    const xj = ring[j][0];
    const yj = ring[j][1];
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

function distanceToSegment(
  x: number,
  y: number,
  ax: number,
  ay: number,
  bx: number,
  by: number,
): number {
  const dx = bx - ax;
  const dy = by - ay;
  const lengthSq = dx * dx + dy * dy;
  if (lengthSq === 0) return Math.hypot(x - ax, y - ay);
  const t = Math.max(0, Math.min(1, ((x - ax) * dx + (y - ay) * dy) / lengthSq));
  return Math.hypot(x - (ax + t * dx), y - (ay + t * dy));
}

/** 点到环边界的最短距离；越大的点越「远离边界」，适合放标签 */
function distanceToRing(x: number, y: number, ring: Ring): number {
  let min = Infinity;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    min = Math.min(min, distanceToSegment(x, y, ring[j][0], ring[j][1], ring[i][0], ring[i][1]));
  }
  return min;
}

const GRID_STEPS = 12;
const REFINE_STEPS = 7;

/**
 * 在环内找离边界最远的点（近似「极点」）。
 * 先按包围盒粗扫，再在最优网格点附近细化两轮；对地图标签足够，
 * 比求重心更稳——重心落在凹形区域外时会出问题。
 */
export function findInteriorPoint(ring: Ring): [number, number] {
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  for (const [x, y] of ring) {
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }

  const centerX = (minX + maxX) / 2;
  const centerY = (minY + maxY) / 2;
  let bestX = centerX;
  let bestY = centerY;
  let bestScore = pointInRing(centerX, centerY, ring)
    ? distanceToRing(centerX, centerY, ring)
    : -Infinity;

  let stepX = (maxX - minX) / GRID_STEPS;
  let stepY = (maxY - minY) / GRID_STEPS;

  for (let round = 0; round < 3; round++) {
    const steps = round === 0 ? GRID_STEPS : REFINE_STEPS;
    const startX = round === 0 ? minX : bestX - (stepX * (REFINE_STEPS - 1)) / 2;
    const startY = round === 0 ? minY : bestY - (stepY * (REFINE_STEPS - 1)) / 2;

    for (let ix = 0; ix < steps; ix++) {
      for (let iy = 0; iy < steps; iy++) {
        const x = startX + ix * stepX;
        const y = startY + iy * stepY;
        if (x < minX || x > maxX || y < minY || y > maxY) continue;
        if (!pointInRing(x, y, ring)) continue;
        const score = distanceToRing(x, y, ring);
        if (score > bestScore) {
          bestScore = score;
          bestX = x;
          bestY = y;
        }
      }
    }

    stepX /= 4;
    stepY /= 4;
  }

  return [bestX, bestY];
}

/**
 * 给每个 feature 写入 properties.cp（ECharts 认这个字段作为标签锚点）。
 * MultiPolygon 取面积最大的那块，避免锚点落到飞地或细长分支上。
 */
export function assignLabelCenters(geoJson: unknown): void {
  const features = (geoJson as { features?: GeoFeatureLike[] } | null)?.features ?? [];

  for (const feature of features) {
    const rings = outerRings(feature);
    if (rings.length === 0) continue;

    let mainRing = rings[0];
    let mainArea = ringArea(mainRing);
    for (const ring of rings.slice(1)) {
      const area = ringArea(ring);
      if (area > mainArea) {
        mainRing = ring;
        mainArea = area;
      }
    }

    const [x, y] = findInteriorPoint(mainRing);
    feature.properties = feature.properties ?? {};
    feature.properties.cp = [x, y];
  }
}
