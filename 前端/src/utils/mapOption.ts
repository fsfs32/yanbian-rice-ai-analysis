// 地图配置构造：把 ECharts option 的拼装从组件里拆出来（与 chartOption 同一套做法）
// 组件只负责注册地图、渲染与事件，配色和分级全部来自 mapTheme
import type { EChartsOption } from 'echarts';
import type { RegionYieldItem } from '../types';
import {
  MAP_LEVELS,
  MAP_NAME,
  REGION_BORDER_COLOR,
  SELECTED_COLOR,
  UNPUBLISHED_COLOR,
  toShortName,
} from './mapTheme';

interface TooltipParam {
  name?: string;
  value?: unknown;
}

/** 深色底（150 万吨以上）用白字，浅底用深灰字，保证九市州名字都读得清 */
function labelColor(value: number | null): string {
  return value !== null && value >= 100 ? '#ffffff' : '#374151';
}

/**
 * 构造吉林省分级设色地图配置。
 * - 已公布市州：按产量落进 5 级色阶（visualMap 统一着色）
 * - 未公布市州：浅灰 + 灰色描边，tooltip 明确写「未公布」
 * - 选中市州：稻田金高亮，与绿色色阶对比明显
 */
export function buildRegionMapOption(
  cities: RegionYieldItem[],
  selected: string | null,
): EChartsOption {
  const data = cities.map((city) => {
    const shortName = toShortName(city.official_name);
    const value = city.published ? city.yield_wan_t : null;
    return {
      name: city.official_name,
      value,
      selected: shortName === selected,
      label: { color: labelColor(value) },
      ...(value === null
        ? { itemStyle: { areaColor: UNPUBLISHED_COLOR, borderColor: '#d8dce1' } }
        : {}),
    };
  });

  return {
    backgroundColor: 'transparent',
    tooltip: {
      trigger: 'item',
      backgroundColor: '#ffffff',
      borderColor: '#e5e7eb',
      borderWidth: 1,
      padding: [8, 12],
      textStyle: { color: '#111827', fontSize: 12 },
      extraCssText: 'box-shadow: 0 8px 24px rgba(0,0,0,0.06); border-radius: 8px;',
      formatter: (params: TooltipParam) => {
        const official = params.name ?? '';
        const city = cities.find((item) => item.official_name === official);
        if (!city) return toShortName(official);
        if (!city.published) {
          return `${city.name}<br/>稻谷产量未公布<br/><span style="color:#6b7280">${city.note}</span>`;
        }
        const rank = city.rank ? `全省第 ${city.rank}` : '';
        const share = city.share_pct !== null ? `占全省 ${city.share_pct.toFixed(1)}%` : '';
        return [
          `${city.name} · ${city.yield_wan_t?.toFixed(2)} 万吨`,
          [rank, share].filter(Boolean).join(' · '),
        ].join('<br/>');
      },
    },
    visualMap: {
      type: 'piecewise',
      // 图例改由页面用 HTML 渲染（更贴合设计 Token，窄屏也不会挤成一团），
      // 这里只保留「按分级着色」的映射能力，不显示内置图例
      show: false,
      left: 6,
      bottom: 6,
      itemWidth: 13,
      itemHeight: 8,
      itemGap: 5,
      textStyle: { color: '#6b7280', fontSize: 11 },
      pieces: MAP_LEVELS.map((level) => ({
        min: level.min,
        max: level.max,
        label: level.label,
        color: level.color,
      })),
    },
    series: [
      {
        type: 'map',
        map: MAP_NAME,
        selectedMode: 'single',
        roam: false,
        layoutCenter: ['50%', '50%'],
        layoutSize: '98%',
        aspectScale: 0.85,
        label: {
          show: true,
          fontSize: 11.5,
          formatter: (params: TooltipParam) => toShortName(params.name ?? ''),
        },
        itemStyle: {
          areaColor: MAP_LEVELS[0].color,
          borderColor: REGION_BORDER_COLOR,
          borderWidth: 1,
        },
        emphasis: {
          label: { show: true, fontWeight: 500 },
          itemStyle: { borderColor: '#111827', borderWidth: 1.2 },
        },
        select: {
          label: { show: true, color: '#ffffff' },
          itemStyle: { areaColor: SELECTED_COLOR, borderColor: '#ffffff', borderWidth: 1.5 },
        },
        data,
      },
    ],
  } as EChartsOption;
}
