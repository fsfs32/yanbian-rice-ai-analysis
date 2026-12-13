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
  UNPUBLISHED_DECAL,
  levelColor,
  toShortName,
} from './mapTheme';

interface TooltipParam {
  name?: string;
  value?: unknown;
}

/** ECharts 地图投影的纵横比修正；计算 layoutSize 时要与 option 里的取值保持一致 */
export const MAP_ASPECT_SCALE = 0.85;

/**
 * 按容器尺寸与地图真实宽高比算出 layoutSize。
 *
 * ECharts 的 layoutSize 不是「宽度」：宽高比 ≥ 1 时它表示宽度，< 1 时表示高度
 * （见 echarts geoCreator 的 viewRect 计算）。所以必须按宽高比分两路取最小值，
 * 否则接近方形的县级地图会把高度撑出容器。
 */
export function fitMapLayoutSize(width: number, height: number, aspect: number): number {
  const ratio = aspect > 0 ? aspect : 1.5;
  return ratio >= 1
    ? Math.round(Math.min(width * 0.98, height * 0.98 * ratio))
    : Math.round(Math.min(height * 0.98, (width * 0.98) / ratio));
}

/** 标签字体与页面保持一致，避免画布里退回默认字体显得突兀 */
const LABEL_FONT_FAMILY =
  "'Inter', system-ui, -apple-system, 'Segoe UI', 'PingFang SC', 'Microsoft YaHei', sans-serif";

/** 最深一档深绿底用白字；其余用深灰字 + 白描边，压在任何底色上都清楚 */
function labelStyle(value: number | null): {
  color: string;
  textBorderColor?: string;
  textBorderWidth?: number;
} {
  if (value !== null && value >= 150) {
    return { color: '#ffffff' };
  }
  return { color: '#2f3438', textBorderColor: 'rgba(255,255,255,0.92)', textBorderWidth: 2 };
}

/**
 * 构造吉林省分级设色地图配置。
 * - 已公布市州：按产量落进 5 级色阶（visualMap 统一着色）
 * - 未公布市州：浅灰 + 45° 斜线纹理，tooltip 明确写「未公布」
 * - 选中市州：金色描边 + 淡金晕，不覆盖填充色，避免和色阶混淆
 *
 * ``showLabels`` 为 false 时（窄屏）隐藏市州名 —— 390px 宽下名字会互相压住，
 * 留白比糊成一团更好，明细仍在 tooltip 与右侧排名里。
 */
export function buildRegionMapOption(
  cities: RegionYieldItem[],
  selected: string | null,
  showLabels = true,
  mapName: string = MAP_NAME,
  /** 地图在画布里的尺寸：传像素值时按容器实测尺寸铺满，不传则退回百分比 */
  layoutSize: number | string = '108%',
  /** 占比分母的层级名称：省级「全省」、县级「全市 / 全州」 */
  scopeLabel = '全省',
  /** 是否在区域名下方显示产量数值（县级视图用，弥补浅色档位难分辨） */
  showValues = false,
): EChartsOption {
  const data = cities.map((city) => {
    const shortName = toShortName(city.official_name);
    const value = city.published ? city.yield_wan_t : null;
    // ECharts 地图默认的 hover/选中填充是金色，会盖掉分级色阶。
    // 每个区域显式带上自己的填色，保证强调态仍能读出产量档位。
    const stateFill = value === null ? UNPUBLISHED_COLOR : levelColor(value);
    return {
      name: city.official_name,
      value,
      selected: shortName === selected,
      // item 级 label 会覆盖 series 级设置，只写 color 时要用 showLabels 显式控制
      ...(showLabels
        ? {
            label: {
              ...labelStyle(value),
              ...(showValues && value !== null
                ? { formatter: `${shortName}\n${value.toFixed(1)}` }
                : {}),
            },
          }
        : {}),
      emphasis: { itemStyle: { areaColor: stateFill } },
      select: { itemStyle: { areaColor: stateFill } },
      ...(value === null
        ? {
            itemStyle: {
              areaColor: UNPUBLISHED_COLOR,
              borderColor: '#d8dce1',
              decal: UNPUBLISHED_DECAL,
            },
          }
        : {}),
    };
  });

  return {
    backgroundColor: 'transparent',
    // 选中态换色时给一点过渡，避免颜色硬跳
    animationDuration: 650,
    animationDurationUpdate: 250,
    animationEasingUpdate: 'cubicOut',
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
        const share = city.share_pct !== null ? `占${scopeLabel} ${city.share_pct.toFixed(1)}%` : '';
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
        map: mapName,
        selectedMode: 'single',
        roam: false,
        // 地图吃满画布：太小会让大片留白抢走主视觉的分量
        layoutCenter: ['50%', '50%'],
        layoutSize,
        aspectScale: MAP_ASPECT_SCALE,
        cursor: 'pointer',
        // 首次出现时按市州错开一点，读起来像地图"逐块点亮"，不是整块闪现
        animationDelay: (index: number) => index * 35,
        label: {
          show: showLabels,
          fontSize: 11.5,
          fontWeight: 500,
          fontFamily: LABEL_FONT_FAMILY,
          color: '#2f3438',
          textBorderColor: 'rgba(255,255,255,0.92)',
          textBorderWidth: 2,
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
          label: { show: true, fontWeight: 500, color: '#5a3d0e' },
          // 选中态只加金色描边与阴影，保留原本的分级填色：
          // 否则最高产市州会被误读成「橙色档」，色阶含义就乱了
          itemStyle: {
            borderColor: SELECTED_COLOR,
            borderWidth: 2,
            shadowColor: 'rgba(217, 164, 65, 0.45)',
            shadowBlur: 8,
          },
        },
        data,
      },
    ],
  } as EChartsOption;
}
