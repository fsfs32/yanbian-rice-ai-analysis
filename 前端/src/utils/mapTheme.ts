// 地图分级设色：色阶、边界与名称映射集中在这里，组件与配置构造都不硬编码色值
//
// 配色沿用项目原有的农业语义色系（禾苗绿 #5b8c3e / 稻田金 #d9a441），
// 只是把绿色展开成 5 级序列，避免引入第二套视觉语言。
// 分级阈值按万吨固定，不做等分位——等分位会随数据变化，讲解时说不清「这一档代表什么」。

/** 注册到 ECharts 的地图名 */
export const MAP_NAME = 'jilin';

/** 边界数据位置：随构建产物一起发布，离线可用 */
export const MAP_GEO_URL = '/geo/jilin.json';

/** 边界数据来源说明（页面上必须可见，避免被当成行政区划依据） */
export const MAP_SOURCE_NOTE =
  '边界数据：Apache ECharts 官方地图数据（吉林省九市州），仅用于数据可视化，不作为行政区划依据。';

export interface MapLevel {
  /** 图例与提示里显示的文字 */
  label: string;
  min: number;
  max: number;
  color: string;
}

/** 5 级设色：低于 20 / 20—40 / 40—100 / 100—150 / 150 万吨以上 */
export const MAP_LEVELS: readonly MapLevel[] = [
  { label: '20 万吨以下', min: 0, max: 20, color: '#eef4e4' },
  { label: '20 — 40 万吨', min: 20, max: 40, color: '#d5e6bd' },
  { label: '40 — 100 万吨', min: 40, max: 100, color: '#aecd85' },
  { label: '100 — 150 万吨', min: 100, max: 150, color: '#83ab5c' },
  { label: '150 万吨以上', min: 150, max: 100000, color: '#5b8c3e' },
] as const;

/** 官方未公布的区域（白山市未单列稻谷）：浅灰，与「0 产量」区分开 */
export const UNPUBLISHED_COLOR = '#eceef0';

/** 选中区域：用稻田金标注，和绿色色阶形成明确对比 */
export const SELECTED_COLOR = '#d9a441';

/** 区域描边，与画布同色，视觉上是一块块拼合的地图 */
export const REGION_BORDER_COLOR = '#ffffff';

/** 地图全称 → 界面短名（数据里只对延边州做了简称） */
const NAME_ALIAS: Record<string, string> = {
  延边朝鲜族自治州: '延边州',
};

/** 把行政全称转成界面短名；没有别名时原样返回 */
export function toShortName(officialName: string): string {
  return NAME_ALIAS[officialName] ?? officialName;
}

/** 地图全称 → 短名映射表，供图表 label / tooltip 使用 */
export const SHORT_NAME_MAP: Readonly<Record<string, string>> = NAME_ALIAS;

/** 按产量数值取对应色阶；未公布返回浅灰 */
export function levelColor(value: number | null): string {
  if (value === null) return UNPUBLISHED_COLOR;
  const hit = MAP_LEVELS.find((level) => value >= level.min && value < level.max);
  return hit?.color ?? MAP_LEVELS[MAP_LEVELS.length - 1].color;
}
