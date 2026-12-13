// 地图视图（展示组件）：只负责注册地图、渲染 option 与转发点击/双击
// 单击 = 选中，双击 = 下钻（由父组件判断该市州是否已录入县级数据）
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import ReactEChartsCore from 'echarts-for-react/lib/core';
import * as echarts from 'echarts/core';
import { MapChart as EChartsMapChart } from 'echarts/charts';
import { TooltipComponent, VisualMapComponent } from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';
import type { RegionYieldItem } from '../../types';
import { toShortName } from '../../utils/mapTheme';
import { mergeRegionItems } from '../../utils/regionInsight';
import { MAP_ASPECT_SCALE, buildRegionMapOption, fitMapLayoutSize } from '../../utils/mapOption';
import { assignLabelCenters } from '../../utils/geoLabel';

echarts.use([EChartsMapChart, TooltipComponent, VisualMapComponent, CanvasRenderer]);

type GeoJson = Parameters<typeof echarts.registerMap>[1];

interface RegisteredMap {
  names: string[];
  /** 地图的显示宽高比（已乘 aspectScale），用于按真实比例计算 layoutSize */
  aspect: number;
}

/** 地图只注册一次：多个组件实例、多张地图并发挂载时各自缓存 */
const registry = new Map<string, Promise<RegisteredMap>>();

interface BoundingBox {
  minX: number;
  maxX: number;
  minY: number;
  maxY: number;
}

/** 递归收集 GeoJSON 所有坐标点，算出经纬度包围盒 */
function collectPoints(node: unknown, box: BoundingBox): void {
  if (!Array.isArray(node)) return;
  if (typeof node[0] === 'number' && typeof node[1] === 'number') {
    const x = node[0];
    const y = node[1];
    box.minX = Math.min(box.minX, x);
    box.maxX = Math.max(box.maxX, x);
    box.minY = Math.min(box.minY, y);
    box.maxY = Math.max(box.maxY, y);
    return;
  }
  for (const child of node) collectPoints(child, box);
}

/**
 * 从边界数据算显示宽高比。
 * 全省约 1.5:1，但县级差异很大（吉林市接近方形），写死比例会让地图撑出容器。
 */
function geoVisualAspect(geoJson: GeoJson): number {
  const box: BoundingBox = { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity };
  const features = (
    geoJson as unknown as {
      features?: {
        geometry?: { coordinates?: unknown; geometries?: { coordinates?: unknown }[] };
      }[];
    }
  ).features;

  for (const feature of features ?? []) {
    collectPoints(feature.geometry?.coordinates, box);
    for (const child of feature.geometry?.geometries ?? []) {
      collectPoints(child.coordinates, box);
    }
  }

  const width = box.maxX - box.minX;
  const height = box.maxY - box.minY;
  if (!(width > 0) || !(height > 0)) return 1.5;
  return (width / height) * MAP_ASPECT_SCALE;
}

/** 地图里有哪些区域名（GeoJSON 的 properties.name），用于给没录入数据的区域补「未公布」 */
function ensureMapRegistered(mapName: string, geoUrl: string): Promise<RegisteredMap> {
  const cached = registry.get(mapName);
  if (cached) return cached;

  const task = fetch(geoUrl)
    .then((response) => {
      if (!response.ok) throw new Error(`地图边界加载失败：${response.status}`);
      return response.json() as Promise<GeoJson>;
    })
    .then((geoJson) => {
      // 官方 cp 多是市政府驻地、县级数据没有 cp，先换成区域内部的视觉中心再注册，
      // 否则标签会贴边或落到色块外
      assignLabelCenters(geoJson);
      echarts.registerMap(mapName, geoJson);
      const names = (geoJson as unknown as { features?: { properties?: { name?: string } }[] })
        .features;
      return {
        names: (names ?? [])
          .map((feature) => feature.properties?.name ?? '')
          .filter((name) => name.length > 0),
        aspect: geoVisualAspect(geoJson),
      };
    })
    .catch((error: unknown) => {
      registry.delete(mapName);
      throw error;
    });

  registry.set(mapName, task);
  return task;
}

interface MapChartProps {
  /** 已录入的产量数据；GeoJSON 里有、这里没有的区域会自动补成「未公布」 */
  items: RegionYieldItem[];
  /** 当前选中的区域短名，null 表示未选 */
  selected: string | null;
  onSelect: (name: string) => void;
  /** 双击区域：已录入县级数据的市州进入县级视图 */
  onDrill?: (name: string) => void;
  mapName: string;
  geoUrl: string;
  /** 边界加载完成后回调区域名列表，供右侧排名在无数据时也能列出区域 */
  onRegionsLoaded?: (names: string[]) => void;
  /** 未录入数据的区域使用的提示文案 */
  missingNote: string;
  /** 占比分母的层级名称：省级「全省」、县级「全市 / 全州」 */
  scopeLabel?: string;
  /** 县级视图在区域名下方显示产量，弥补浅色档位难分辨 */
  showValues?: boolean;
}

const MapChart = memo(function MapChart({
  items,
  selected,
  onSelect,
  onDrill,
  mapName,
  geoUrl,
  onRegionsLoaded,
  missingNote,
  scopeLabel = '全省',
  showValues = false,
}: MapChartProps) {
  // 记录「哪张地图已经注册好了」：切换省份/县级地图时，注册完成前不能渲染图表，
  // 否则 ECharts 会先拿着未注册的地图名去渲染，直接抛「Map xxx not exists」
  const [readyMap, setReadyMap] = useState<string | null>(null);
  const [failedMap, setFailedMap] = useState<string | null>(null);
  const [names, setNames] = useState<string[]>([]);
  // 当前地图的显示宽高比：省级约 1.5，县级各不相同，据此计算画布内的地图尺寸
  const [mapAspect, setMapAspect] = useState(1.5);
  // 实测画布尺寸：吉林是东西向长条，只有按容器实际宽高算尺寸才能真正铺满，
  // 写死百分比时要么上下留白、要么撑出画布被裁掉
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const [canvas, setCanvas] = useState({ width: 0, height: 0 });

  useEffect(() => {
    const element = wrapRef.current;
    if (!element) return;
    const observer = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect) setCanvas({ width: rect.width, height: rect.height });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    let alive = true;
    setReadyMap(null);
    setFailedMap(null);
    void ensureMapRegistered(mapName, geoUrl)
      .then(({ names: featureNames, aspect }) => {
        if (!alive) return;
        setNames(featureNames);
        setMapAspect(aspect);
        setReadyMap(mapName);
        onRegionsLoaded?.(featureNames);
      })
      .catch(() => {
        if (alive) setFailedMap(mapName);
      });
    return () => {
      alive = false;
    };
  }, [mapName, geoUrl, onRegionsLoaded]);

  // 边界里有、数据里没有的区域，补一条「未公布」，避免默认色误导成「有产量」
  const merged = useMemo(
    () => mergeRegionItems(names, items, missingNote),
    [items, names, missingNote],
  );

  // layoutSize 的单位取决于地图宽高比：≥ 1 时是宽度，< 1 时是高度（ECharts 内部规则）。
  // 必须用当前地图的真实比例算，不能按省级地图写死，否则县级地图会撑出容器。
  const layoutSize = useMemo(() => {
    const { width, height } = canvas;
    if (width < 40 || height < 40) return '108%';
    return fitMapLayoutSize(width, height, mapAspect);
  }, [canvas, mapAspect]);

  const option = useMemo(
    () =>
      buildRegionMapOption(
        merged,
        selected,
        true,
        mapName,
        layoutSize,
        scopeLabel,
        showValues,
      ),
    [merged, selected, mapName, layoutSize, scopeLabel, showValues],
  );

  // 外层容器始终渲染，ResizeObserver 才能在加载态阶段就量到尺寸
  const content =
    failedMap === mapName ? (
      <div className="flex h-full min-h-[260px] flex-col items-center justify-center gap-1 rounded-[10px] bg-soft px-6 text-center">
        <p className="text-[13.5px] text-text-body">地图边界数据加载失败</p>
        <p className="text-[12px] text-text-faint">
          请确认 public/geo 下的边界文件存在，刷新后重试
        </p>
      </div>
    ) : readyMap !== mapName ? (
      <div className="flex h-full min-h-[260px] items-center justify-center rounded-[10px] bg-soft">
        <div className="flex flex-col items-center gap-2">
          <div className="flex gap-1.5" aria-hidden="true">
            <span className="h-2 w-8 animate-pulse rounded-full bg-border-strong" />
            <span className="h-2 w-12 animate-pulse rounded-full bg-border-strong [animation-delay:120ms]" />
            <span className="h-2 w-6 animate-pulse rounded-full bg-border-strong [animation-delay:240ms]" />
          </div>
          <span className="text-[12.5px] text-text-faint">正在加载地图…</span>
        </div>
      </div>
    ) : (
      <ReactEChartsCore
        echarts={echarts}
        option={option}
        notMerge
        lazyUpdate
        onEvents={{
          click: (params: { name?: string }) => {
            if (params.name) onSelect(toShortName(params.name));
          },
          dblclick: (params: { name?: string }) => {
            if (params.name && onDrill) onDrill(toShortName(params.name));
          },
        }}
        style={{ height: '100%', width: '100%' }}
      />
    );

  return (
    <div ref={wrapRef} role="img" aria-label="稻谷产量分级设色地图" className="h-full w-full">
      {content}
    </div>
  );
});

export default MapChart;
