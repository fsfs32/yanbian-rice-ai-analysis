// 地图视图（展示组件）：只负责注册地图、渲染 option 与转发点击
// 边界数据从 public/geo/*.json 读取，随构建产物发布，离线也能显示
// 同一组件同时服务省级地图与县级下钻：传入不同的 mapName / geoUrl 即可
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import ReactEChartsCore from 'echarts-for-react/lib/core';
import * as echarts from 'echarts/core';
import { MapChart as EChartsMapChart } from 'echarts/charts';
import { TooltipComponent, VisualMapComponent } from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';
import type { RegionYieldItem } from '../../types';
import { toShortName } from '../../utils/mapTheme';
import { mergeRegionItems } from '../../utils/regionInsight';
import { buildRegionMapOption } from '../../utils/mapOption';

echarts.use([EChartsMapChart, TooltipComponent, VisualMapComponent, CanvasRenderer]);

type GeoJson = Parameters<typeof echarts.registerMap>[1];

/** 地图只注册一次：多个组件实例、多张地图并发挂载时各自缓存 */
const registry = new Map<string, Promise<string[]>>();

/** 地图里有哪些区域名（GeoJSON 的 properties.name），用于给没录入数据的区域补「未公布」 */
function ensureMapRegistered(mapName: string, geoUrl: string): Promise<string[]> {
  const cached = registry.get(mapName);
  if (cached) return cached;

  const task = fetch(geoUrl)
    .then((response) => {
      if (!response.ok) throw new Error(`地图边界加载失败：${response.status}`);
      return response.json() as Promise<GeoJson>;
    })
    .then((geoJson) => {
      echarts.registerMap(mapName, geoJson);
      const names = (geoJson as unknown as { features?: { properties?: { name?: string } }[] })
        .features;
      return (names ?? [])
        .map((feature) => feature.properties?.name ?? '')
        .filter((name) => name.length > 0);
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
  mapName: string;
  geoUrl: string;
  /** 边界加载完成后回调区域名列表，供右侧排名在无数据时也能列出区域 */
  onRegionsLoaded?: (names: string[]) => void;
  /** 未录入数据的区域使用的提示文案 */
  missingNote: string;
}

const MapChart = memo(function MapChart({
  items,
  selected,
  onSelect,
  mapName,
  geoUrl,
  onRegionsLoaded,
  missingNote,
}: MapChartProps) {
  // 记录「哪张地图已经注册好了」：切换省份/县级地图时，注册完成前不能渲染图表，
  // 否则 ECharts 会先拿着未注册的地图名去渲染，直接抛「Map xxx not exists」
  const [readyMap, setReadyMap] = useState<string | null>(null);
  const [failedMap, setFailedMap] = useState<string | null>(null);
  const [names, setNames] = useState<string[]>([]);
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
      .then((featureNames) => {
        if (!alive) return;
        setNames(featureNames);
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

  // ECharts 的 layoutSize 决定地图的「宽度」，高度按 aspectScale 跟随（吉林约 1.5:1）。
  // 所以取「容器宽度」与「容器高度 × 1.5」的较小值，才能既不裁切、又填满高度。
  // 容器够宽才显示区域名：390px 下名字会互相压住，留白比糊成一团更好
  

  const layoutSize = useMemo(() => {
    const { width, height } = canvas;
    if (width < 40 || height < 40) return '108%';
    return Math.round(Math.min(width * 0.98, height * 1.5));
  }, [canvas]);

  const option = useMemo(
    () => buildRegionMapOption(merged, selected, true, mapName, layoutSize),
    [merged, selected, mapName, layoutSize],
  );

  // 外层容器始终渲染，ResizeObserver 才能在加载态阶段就量到尺寸
  const content =
    failedMap === mapName ? (
      <div className="flex h-full min-h-[260px] flex-col items-center justify-center gap-1 rounded-[10px] bg-soft px-6 text-center">
        <p className="text-[13.5px] text-text-body">地图边界数据加载失败</p>
        <p className="text-[12px] text-text-faint">请确认 public/geo 下的边界文件存在，刷新后重试</p>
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
