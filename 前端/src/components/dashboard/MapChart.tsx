// 地图视图（展示组件）：只负责注册地图、渲染 option 与转发点击
// 边界数据从 public/geo/jilin.json 读取，随构建产物发布，离线也能显示
import { memo, useEffect, useMemo, useState } from 'react';
import ReactEChartsCore from 'echarts-for-react/lib/core';
import * as echarts from 'echarts/core';
import { MapChart as EChartsMapChart } from 'echarts/charts';
import { TooltipComponent, VisualMapComponent } from 'echarts/components';
import { CanvasRenderer } from 'echarts/renderers';
import type { RegionYieldItem } from '../../types';
import { MAP_GEO_URL, MAP_NAME, toShortName } from '../../utils/mapTheme';
import { buildRegionMapOption } from '../../utils/mapOption';

echarts.use([EChartsMapChart, TooltipComponent, VisualMapComponent, CanvasRenderer]);

type GeoJson = Parameters<typeof echarts.registerMap>[1];

/** 地图只注册一次：多个组件实例并发挂载时共用一个 Promise */
let geoJsonReady: Promise<void> | null = null;

function ensureMapRegistered(): Promise<void> {
  if (!geoJsonReady) {
    geoJsonReady = fetch(MAP_GEO_URL)
      .then((response) => {
        if (!response.ok) throw new Error(`地图边界加载失败：${response.status}`);
        return response.json() as Promise<GeoJson>;
      })
      .then((geoJson) => {
        echarts.registerMap(MAP_NAME, geoJson);
      })
      .catch((error: unknown) => {
        geoJsonReady = null;
        throw error;
      });
  }
  return geoJsonReady;
}

interface MapChartProps {
  cities: RegionYieldItem[];
  /** 当前选中的市州短名（延边州），null 表示未选 */
  selected: string | null;
  onSelect: (name: string) => void;
}

const MapChart = memo(function MapChart({ cities, selected, onSelect }: MapChartProps) {
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');

  useEffect(() => {
    let alive = true;
    void ensureMapRegistered()
      .then(() => {
        if (alive) setState('ready');
      })
      .catch(() => {
        if (alive) setState('failed');
      });
    return () => {
      alive = false;
    };
  }, []);

  const option = useMemo(() => buildRegionMapOption(cities, selected), [cities, selected]);

  if (state === 'failed') {
    return (
      <div className="flex h-full min-h-[260px] flex-col items-center justify-center gap-1 rounded-[10px] bg-soft px-6 text-center">
        <p className="text-[13.5px] text-text-body">地图边界数据加载失败</p>
        <p className="text-[12px] text-text-faint">请确认 public/geo/jilin.json 存在，刷新后重试</p>
      </div>
    );
  }

  if (state === 'loading') {
    return (
      <div className="flex h-full min-h-[260px] items-center justify-center rounded-[10px] bg-soft">
        <span className="text-[13px] text-text-faint">正在加载吉林省地图…</span>
      </div>
    );
  }

  return (
    <div role="img" aria-label="吉林省各市州稻谷产量分级设色地图" className="h-full w-full">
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
    </div>
  );
});

export default MapChart;
