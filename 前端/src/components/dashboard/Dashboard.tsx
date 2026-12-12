// 看板容器：拉取 /api/regions，管理「省级 / 某市县级」两种视图与选中区域
// 数据全部来自后端统计口径，前端只做纯计算（排名、占比、差距），不编数字
//
// 下钻语义（避免单击二义性）：
// - 单击地图/排名 = 选中，永远不改变视图
// - 明细卡上的「查看下辖县」按钮才是下钻，进入县级视图
// - 县级视图左上角返回全省；面包屑始终显示当前层级
import { lazy, Suspense, useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { ChevronLeft } from 'lucide-react';
import type { CountiesResponse, RegionsResponse, RegionYieldItem } from '../../types';
import { fetchAvailableYears, fetchCounties, fetchRegions } from '../../api/regions';
import {
  BRAND_GREEN,
  COUNTY_MAP_SOURCE_NOTE,
  MAP_GEO_URL,
  MAP_LEVELS,
  MAP_NAME,
  MAP_SOURCE_NOTE,
  UNPUBLISHED_COLOR,
  countyGeoUrl,
  countyMapName,
} from '../../utils/mapTheme';
import { buildRankRows, gapToPrevious, mergeRegionItems } from '../../utils/regionInsight';
import RegionDetail from './RegionDetail';
import RegionRank from './RegionRank';

// 地图模块会把 ECharts 一起拉进来（约 600 KB），懒加载让外壳先出、地图后到
const MapChart = lazy(() => import('./MapChart'));

// 后端不可用时的兜底年份：与后端默认年份保持一致
const FALLBACK_YEAR = 2025;
const PROVINCE_MISSING_NOTE = '该年份暂无官方公布的产量数据';
const COUNTY_MISSING_NOTE = '县级产量尚未录入';

interface DrillTarget {
  code: string;
  name: string;
}

interface DashboardProps {
  /** 把问题交给对话栏（辅助解读入口） */
  onAsk: (question: string) => void;
  onOpenChat: () => void;
}

export default function Dashboard({ onAsk, onOpenChat }: DashboardProps) {
  const [data, setData] = useState<RegionsResponse | null>(null);
  const [failed, setFailed] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [years, setYears] = useState<number[]>([]);
  const [year, setYear] = useState<number | null>(null);

  // 下钻状态：null = 省级视图
  const [drill, setDrill] = useState<DrillTarget | null>(null);
  const [county, setCounty] = useState<CountiesResponse | null>(null);
  const [countyFailed, setCountyFailed] = useState(false);
  const [countyNames, setCountyNames] = useState<string[]>([]);

  // 年份列表来自后端 CSV，新增年份后无需改前端
  useEffect(() => {
    const controller = new AbortController();
    let alive = true;

    void fetchAvailableYears(controller.signal)
      .then((payload) => {
        if (!alive) return;
        setYears(payload.years);
        setYear(payload.default ?? payload.years[payload.years.length - 1] ?? FALLBACK_YEAR);
      })
      .catch(() => {
        if (alive) setYear(FALLBACK_YEAR);
      });

    return () => {
      alive = false;
      controller.abort();
    };
  }, []);

  useEffect(() => {
    if (year === null) return;
    const controller = new AbortController();
    let alive = true;

    void fetchRegions(year, controller.signal)
      .then((payload) => {
        if (!alive) return;
        setData(payload);
        setFailed(false);
      })
      .catch(() => {
        if (alive) setFailed(true);
      });

    return () => {
      alive = false;
      controller.abort();
    };
  }, [year]);

  // 进入/退出县级视图或切换年份时，拉取该市下辖县的数据（目前为空，界面会显示「待录入」）
  useEffect(() => {
    setCounty(null);
    setCountyFailed(false);
    setCountyNames([]);
    if (!drill || year === null) return;

    const controller = new AbortController();
    let alive = true;
    void fetchCounties(drill.code, year, controller.signal)
      .then((payload) => {
        if (alive) setCounty(payload);
      })
      .catch(() => {
        if (alive) setCountyFailed(true);
      });

    return () => {
      alive = false;
      controller.abort();
    };
  }, [drill, year]);

  const provinceItems = useMemo<RegionYieldItem[]>(() => data?.cities ?? [], [data]);
  const countyItems = useMemo(
    () => mergeRegionItems(countyNames, county?.counties ?? [], COUNTY_MISSING_NOTE),
    [countyNames, county],
  );
  const items = drill ? countyItems : provinceItems;
  const rows = useMemo(() => buildRankRows(items), [items]);

  // 省级视图首屏默认选中产量最高的市州；县级视图默认不选，先看结构
  useEffect(() => {
    if (drill || selected !== null || rows.length === 0) return;
    const top = rows.find((row) => row.published);
    if (top) setSelected(top.name);
  }, [rows, selected, drill]);

  const selectedItem: RegionYieldItem | null = useMemo(
    () => items.find((item) => item.name === selected) ?? null,
    [items, selected],
  );

  const handleAsk = useCallback(
    (question: string) => {
      onAsk(question);
      onOpenChat();
    },
    [onAsk, onOpenChat],
  );

  const handleDrill = useCallback(
    (cityName: string) => {
      const city = provinceItems.find((item) => item.name === cityName);
      if (!city?.drillable) return;
      setSelected(null);
      setDrill({ code: city.code, name: city.name });
    },
    [provinceItems],
  );

  const handleBack = useCallback(() => {
    setDrill(null);
    setSelected(null);
  }, []);

  // 延边 KPI 的变化量跟随所选年份：基准固定为序列首年（2016），避免切年后注脚与数值对不上
  const yanbianChange = useMemo(() => {
    const trend = data?.trend ?? [];
    const base = trend[0];
    const current = trend.find((point) => point.year === year);
    if (!base || !current || current.year === base.year) return null;
    return { from: base.year, delta: current.yield_wan_t - base.yield_wan_t };
  }, [data, year]);
  const top = rows.find((row) => row.published) ?? null;
  const yanbian = data?.cities.find((city) => city.name === '延边州') ?? null;
  const drilledCity = drill ? provinceItems.find((item) => item.code === drill.code) ?? null : null;

  const mapName = drill ? countyMapName(drill.code) : MAP_NAME;
  const geoUrl = drill ? countyGeoUrl(drill.code) : MAP_GEO_URL;
  const sourceNote = drill ? COUNTY_MAP_SOURCE_NOTE : MAP_SOURCE_NOTE;
  const missingNote = drill ? COUNTY_MISSING_NOTE : PROVINCE_MISSING_NOTE;
  const countyCount = drill ? countyNames.length : 0;

  return (
    <section
      aria-label={drill ? `${drill.name}下辖县产量` : '吉林省水稻产量一张图'}
      className="flex min-h-0 min-w-0 flex-1 flex-col gap-3 overflow-y-auto bg-rail p-3 md:gap-4 md:p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2.5">
          {drill ? (
            <button
              type="button"
              onClick={handleBack}
              aria-label="返回全省视图"
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-border text-text-muted transition-colors duration-150 hover:bg-soft hover:text-text-primary"
            >
              <ChevronLeft size={16} aria-hidden="true" />
            </button>
          ) : (
            <span
              className="h-7 w-[3px] shrink-0 rounded-full"
              style={{ backgroundColor: BRAND_GREEN }}
              aria-hidden="true"
            />
          )}
          <div className="min-w-0">
            <h1 className="truncate text-[19px] font-semibold tracking-tight text-text-primary">
              {drill ? `${drill.name} · 县级产量` : '吉林省水稻产量一张图'}
            </h1>
            <p className="mt-0.5 truncate text-[12.5px] text-text-muted">
              {drill ? (
                <span>
                  <button
                    type="button"
                    onClick={handleBack}
                    className="underline decoration-border-strong underline-offset-2 hover:text-text-primary"
                  >
                    吉林省
                  </button>
                  <span className="mx-1 text-text-faint">›</span>
                  {drill.name}
                  <span className="ml-2 text-text-faint">
                    {countyCount > 0 ? `共 ${countyCount} 个县（市、区）` : '县级数据待录入'}
                  </span>
                </span>
              ) : (
                '按市州分级设色 · 数字可追溯到统计公报'
              )}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          <label className="flex items-center gap-1.5 text-[11.5px] text-text-muted">
            年份
            <select
              value={year ?? ''}
              onChange={(event) => setYear(Number(event.target.value))}
              disabled={years.length === 0}
              aria-label="选择年份"
              className="rounded-full border border-border-strong bg-surface px-2 py-1 text-[11.5px] tabular-nums text-text-body transition-colors duration-150 hover:bg-soft disabled:opacity-60"
            >
              {(years.length > 0 ? [...years].reverse() : year !== null ? [year] : []).map(
                (item) => (
                  <option key={item} value={item}>
                    {item} 年
                  </option>
                ),
              )}
            </select>
          </label>
          <button
            type="button"
            onClick={onOpenChat}
            className="rounded-full border border-border-strong px-2.5 py-1 text-[11.5px] text-text-body transition-colors duration-150 hover:bg-soft lg:hidden"
          >
            打开 AI 问答
          </button>
        </div>
      </div>

      <div className="flex flex-1 flex-col gap-3 md:gap-4 xl:grid xl:grid-cols-[minmax(0,1fr)_268px]">
        <div className="flex min-h-[360px] flex-col rounded-[12px] border border-border bg-surface p-2.5 md:min-h-[460px]">
          <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 px-1 pb-1">
            <span className="text-[12px] text-text-muted">
              <span className="text-text-faint">
                {year} 年 · 稻谷 · 单位 万吨
                {drill ? ' · 县级' : ''}
              </span>
              {drill ? (
                drilledCity && (
                  <>
                    <span className="mx-1.5 text-border-strong">|</span>
                    全市 {drilledCity.yield_wan_t?.toFixed(2) ?? '—'} 万吨
                    <span className="mx-1.5 text-border-strong">|</span>
                    {countyCount > 0 ? `${countyCount} 个县（市、区）` : '县级数据待录入'}
                  </>
                )
              ) : (
                data && (
                  <>
                    <span className="mx-1.5 text-border-strong">|</span>
                    全省 {data.province_yield?.toFixed(2) ?? '—'} 万吨
                    <span className="mx-1.5 text-border-strong">|</span>
                    已公布合计 {data.published_total.toFixed(2)} 万吨
                  </>
                )
              )}
            </span>
            <span className="text-[11px] text-text-faint">
              {drill ? '点县查看明细' : '点击市州查看明细'}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-1 pb-1.5 text-[11px] text-text-faint">
            {MAP_LEVELS.map((level) => (
              <span key={level.label} className="flex items-center gap-1">
                <span
                  className="h-2 w-3.5 rounded-[2px]"
                  style={{ backgroundColor: level.color }}
                  aria-hidden="true"
                />
                {level.label}
              </span>
            ))}
            <span className="flex items-center gap-1">
              <span
                className="h-2 w-3.5 rounded-[2px]"
                style={{ backgroundColor: UNPUBLISHED_COLOR }}
                aria-hidden="true"
              />
              未公布
            </span>
          </div>

          <div className="min-h-[240px] flex-1 md:min-h-[340px]">
            {failed && (
              <div className="flex h-full min-h-[260px] flex-col items-center justify-center gap-1 rounded-[10px] bg-soft px-6 text-center">
                <p className="text-[13.5px] text-text-body">统计数据加载失败</p>
                <p className="text-[12px] text-text-faint">
                  请确认后端已在 8000 端口启动，刷新页面重试
                </p>
              </div>
            )}
            {!failed && drill && countyFailed && (
              <div className="flex h-full min-h-[260px] flex-col items-center justify-center gap-1 rounded-[10px] bg-soft px-6 text-center">
                <p className="text-[13.5px] text-text-body">县级数据加载失败</p>
                <p className="text-[12px] text-text-faint">可以点左上角返回全省后重试</p>
              </div>
            )}
            {!failed && !drill && (!data || data.year !== year) && (
              <div className="flex h-full min-h-[260px] items-center justify-center rounded-[10px] bg-soft">
                <span className="text-[13px] text-text-faint">正在加载统计数据…</span>
              </div>
            )}
            {!failed && (!drill || !countyFailed) && (drill || (data && data.year === year)) && (
              <Suspense
                fallback={
                  <div className="flex h-full min-h-[260px] items-center justify-center rounded-[10px] bg-soft">
                    <span className="text-[13px] text-text-faint">正在加载地图…</span>
                  </div>
                }
              >
                <MapChart
                  items={items}
                  selected={selected}
                  onSelect={setSelected}
                  mapName={mapName}
                  geoUrl={geoUrl}
                  onRegionsLoaded={drill ? setCountyNames : undefined}
                  missingNote={missingNote}
                />
              </Suspense>
            )}
          </div>

          <p className="px-1 pt-1.5 text-[11px] leading-relaxed text-text-faint">{sourceNote}</p>
        </div>

        <div className="flex min-h-0 flex-col gap-3 overflow-hidden">
          <RegionRank
            rows={rows}
            selected={selected}
            onSelect={setSelected}
            unit={data?.unit ?? '万吨'}
            title={drill ? '县级排名' : '市州排名'}
            emptyHint={drill && county?.counties.length === 0 ? COUNTY_MISSING_NOTE : undefined}
          />
          <RegionDetail
            key={`${drill?.code ?? 'province'}-${year}-${selectedItem?.code ?? selectedItem?.name ?? 'none'}`}
            city={selectedItem}
            year={year ?? FALLBACK_YEAR}
            gap={selected ? gapToPrevious(rows, selected) : null}
            onAsk={handleAsk}
            onDrill={
              !drill && selectedItem?.drillable ? () => handleDrill(selectedItem.name) : undefined
            }
            drillHint={drill ? undefined : '查看下辖县'}
          />
        </div>
      </div>

      {!drill && (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-3">
          <KpiCell
            label="全省产量"
            value={data?.province_yield?.toFixed(2) ?? '—'}
            note="统计公报口径 · 含未分市部分"
          />
          <KpiCell
            label="产量最高"
            value={top?.value?.toFixed(2) ?? '—'}
            note={`${top?.name ?? '—'} · 全省第 1`}
          />
          <KpiCell
            label="延边州 · 重点案例"
            value={yanbian?.yield_wan_t?.toFixed(2) ?? '—'}
            note={
              yanbianChange
                ? `较 ${yanbianChange.from} 年 ${yanbianChange.delta >= 0 ? '+' : ''}${yanbianChange.delta.toFixed(2)} 万吨`
                : data
                  ? '2016 年基准年'
                  : '逐年数据待补'
            }
          />
        </div>
      )}
    </section>
  );
}

/** KPI 卡片：标签与说明在左、数值在右，横向排布让卡片只占一行高度 */
function KpiCell({
  label,
  value,
  note,
  extra,
}: {
  label: string;
  value: string;
  note: string;
  extra?: ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-2 rounded-[10px] bg-surface px-3 py-2">
      <div className="min-w-0">
        <p className="truncate text-[11.5px] text-text-muted">{label}</p>
        <p className="mt-0.5 truncate text-[11px] text-text-faint">{note}</p>
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        {extra}
        <span className="text-[19px] leading-none tabular-nums text-text-primary">{value}</span>
      </div>
    </div>
  );
}
