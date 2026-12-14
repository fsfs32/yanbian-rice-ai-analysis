// 看板容器：拉取 /api/regions，管理「省级 / 某市县级」两种视图与选中区域
// 数据全部来自后端统计口径，前端只做纯计算（排名、占比、差距），不编数字
//
// 下钻语义（避免单击二义性）：
// - 单击地图/排名 = 选中，永远不改变视图
// - 双击地图/排名 = 下钻进入县级视图（仅限已录入县级数据的市州）
// - 县级视图左上角返回全省；面包屑始终显示当前层级
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { ChevronLeft } from 'lucide-react';
import type {
  AnomaliesResponse,
  CountiesResponse,
  RegionsResponse,
  RegionYieldItem,
} from '../../types';
import { fetchAnomalies, fetchAvailableYears, fetchCounties, fetchRegions } from '../../api/regions';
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
import { useMediaQuery } from '../../hooks/useMediaQuery';
import RegionDetail from './RegionDetail';
import RegionRank from './RegionRank';
import AnomalyPanel from './AnomalyPanel';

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
  const [anomalies, setAnomalies] = useState<AnomaliesResponse | null>(null);
  const [anomaliesFailed, setAnomaliesFailed] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [years, setYears] = useState<number[]>([]);
  const [year, setYear] = useState<number | null>(null);

  // 下钻状态：null = 省级视图
  const [drill, setDrill] = useState<DrillTarget | null>(null);
  const [drillNotice, setDrillNotice] = useState<{ id: number; text: string } | null>(null);
  const [county, setCounty] = useState<CountiesResponse | null>(null);
  const [countyFailed, setCountyFailed] = useState(false);
  const [countyNames, setCountyNames] = useState<string[]>([]);
  // 每次进入下钻只自动跳一次「最新有县级数据的年份」，
  // 之后用户手动切回未公布年份时应停留在待公布状态
  const autoCountyYearRef = useRef<string | null>(null);
  // 切年份时保留上一年的县图，避免整块地图闪空；只有换市州才丢弃旧数据
  const lastDrillCodeRef = useRef<string | null>(null);
  // 窄屏下县级标签只留名称，名称 + 产量在 375px 宽度会互相压盖
  const compactMap = useMediaQuery('(max-width: 639px)');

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

  // 异常预警：与年份无关（扫的是全部历史年份），进入页面拉一次即可
  useEffect(() => {
    const controller = new AbortController();
    let alive = true;

    void fetchAnomalies(controller.signal)
      .then((payload) => {
        if (!alive) return;
        setAnomalies(payload);
        setAnomaliesFailed(false);
      })
      .catch(() => {
        if (alive) setAnomaliesFailed(true);
      });

    return () => {
      alive = false;
      controller.abort();
    };
  }, []);

  // 只在切换市州时清空县名与旧县数据：切年份时地图已注册、不会再回传区域名，
  // 清空会让县级排名误显示成「待录入」
  useEffect(() => {
    setCountyNames([]);
    if (lastDrillCodeRef.current !== (drill?.code ?? null)) {
      lastDrillCodeRef.current = drill?.code ?? null;
      setCounty(null);
      setCountyFailed(false);
    }
  }, [drill]);

  // 进入/退出县级视图或切换年份时，拉取该市下辖县的数据。
  // 切年份期间保留上一年的县图（顶部显示加载条），新数据到了再整体替换。
  useEffect(() => {
    if (!drill || year === null) return;
    setCountyFailed(false);

    const controller = new AbortController();
    let alive = true;
    void fetchCounties(drill.code, year, controller.signal)
      .then((payload) => {
        if (!alive) return;

        // 默认年份（最新一年）县级数据往往还没出版：进入下钻时自动落到
        // 该市最新有数据的年份，避免整张县图全是「未公布」的灰色
        const latest = payload.available_years[payload.available_years.length - 1];
        if (
          payload.counties.length === 0 &&
          latest !== undefined &&
          latest !== year &&
          autoCountyYearRef.current !== drill.code
        ) {
          autoCountyYearRef.current = drill.code;
          setYear(latest);
          setDrillNotice({
            id: Date.now(),
            text: `${year} 年县级产量未公布，已切换到 ${latest} 年`,
          });
          return;
        }

        setCounty(payload);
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
  const drilledCity = drill
    ? provinceItems.find((item) => item.code === drill.code) ?? null
    : null;
  const countyItems = useMemo(
    () => mergeRegionItems(countyNames, county?.counties ?? [], COUNTY_MISSING_NOTE),
    [countyNames, county],
  );
  const items = drill ? countyItems : provinceItems;
  const countyTotalCount = drill ? county?.counties.length ?? countyNames.length : 0;
  const publishedCountyCount = drill ? countyItems.filter((item) => item.published).length : 0;
  const unsplitDistrictCount = drill
    ? countyItems.filter((item) => item.name.endsWith('区') && !item.published).length
    : 0;
  const countyYear = county?.year ?? null;
  // 展示年份跟随已到手的数据：切年期间旧图仍可见，标题不能配新一年的数字
  const displayYear = drill
    ? countyYear ?? year ?? FALLBACK_YEAR
    : data?.year ?? year ?? FALLBACK_YEAR;
  const yearRefreshing =
    !failed &&
    year !== null &&
    (drill ? county !== null && county.year !== year : data !== null && data.year !== year);

  // 2021 年起年鉴只公布「市辖区合计」：用全市产量减已公布县复核，
  // 单独展示合计，绝不把合计摊回各区。市州与县数据年份未对齐时先不显示，避免错配
  const districtSummary = useMemo(() => {
    if (
      !drill ||
      !county ||
      county.counties.length === 0 ||
      countyYear === null ||
      countyYear < 2021 ||
      unsplitDistrictCount === 0 ||
      !data ||
      data.year !== countyYear
    ) {
      return null;
    }
    const cityTotal = drilledCity?.yield_wan_t;
    if (cityTotal == null) return null;
    const publishedTotal = countyItems.reduce(
      (sum, item) =>
        sum + (item.published && item.yield_wan_t !== null ? item.yield_wan_t : 0),
      0,
    );
    const gap = Math.round((cityTotal - publishedTotal) * 100) / 100;
    if (gap <= 0) return null;
    return {
      label: `市辖区合计（${unsplitDistrictCount} 个区）`,
      value: gap,
      note: `${countyYear} 年《吉林统计年鉴》仅公布市辖区合计，未分列各区`,
    };
  }, [drill, county, countyYear, unsplitDistrictCount, data, drilledCity, countyItems]);

  // 县级排名只列有独立数的县（市）；市辖区折叠为上方合计条，避免一排「未公布」
  const rankItems = useMemo(() => {
    if (!drill) return provinceItems;
    if (!county || county.counties.length === 0) return [];
    const rankYear = countyYear ?? year;
    return rankYear !== null && rankYear >= 2021
      ? countyItems.filter((item) => !(item.name.endsWith('区') && !item.published))
      : countyItems;
  }, [drill, provinceItems, countyItems, county, countyYear, year]);
  const rows = useMemo(() => buildRankRows(rankItems), [rankItems]);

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
      if (!city) return;
      if (!city.drillable) {
        setDrillNotice({
          id: Date.now(),
          text: `${city.name}的县级产量尚未录入，暂不能下钻`,
        });
        return;
      }
      setDrillNotice(null);
      setSelected(null);
      autoCountyYearRef.current = null;
      setDrill({ code: city.code, name: city.name });
    },
    [provinceItems],
  );

  const handleBack = useCallback(() => {
    setDrill(null);
    setSelected(null);
    setDrillNotice(null);
    autoCountyYearRef.current = null;
  }, []);

  useEffect(() => {
    if (!drillNotice) return;
    const timer = window.setTimeout(() => setDrillNotice(null), 3200);
    return () => window.clearTimeout(timer);
  }, [drillNotice]);

  // 延边 KPI 的变化量跟随所选年份：基准固定为序列首年（2016），避免切年后注脚与数值对不上
  const yanbianChange = useMemo(() => {
    const trend = data?.trend ?? [];
    const base = trend[0];
    const current = trend.find((point) => point.year === data?.year);
    if (!base || !current || current.year === base.year) return null;
    return { from: base.year, delta: current.yield_wan_t - base.yield_wan_t };
  }, [data]);
  const top = rows.find((row) => row.published) ?? null;
  const yanbian = data?.cities.find((city) => city.name === '延边州') ?? null;

  const mapName = drill ? countyMapName(drill.code) : MAP_NAME;
  const geoUrl = drill ? countyGeoUrl(drill.code) : MAP_GEO_URL;
  const sourceNote = drill ? COUNTY_MAP_SOURCE_NOTE : MAP_SOURCE_NOTE;
  const missingNote =
    drill && county && county.counties.length === 0
      ? county.note
      : drill
        ? COUNTY_MISSING_NOTE
        : PROVINCE_MISSING_NOTE;
  const countyLatestYear = county?.available_years[county.available_years.length - 1] ?? null;
  const scopeLabel = drill ? (drill.name.endsWith('州') ? '全州' : '全市') : '全省';

  return (
    <section
      aria-label={drill ? `${drill.name}下辖县产量` : '吉林省水稻产量一张图'}
      className="flex min-h-0 min-w-0 flex-1 flex-col gap-3 overflow-hidden bg-rail p-3 md:gap-4 md:p-5"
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
              {drill ? `${drill.name} · 县级产量` : '市州产量分布'}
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
                    {county && county.counties.length === 0
                      ? `${displayYear} 年县级数据待公布`
                      : countyTotalCount > 0
                        ? `已公布 ${publishedCountyCount} / 共 ${countyTotalCount} 个县（市、区）`
                        : '县级数据待录入'}
                    {countyLatestYear !== null && (
                      <span className="ml-1.5">· 县级最新 {countyLatestYear}</span>
                    )}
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

      <div className="flex min-h-0 flex-1 flex-col gap-3 md:gap-4 xl:grid xl:min-h-0 xl:grid-cols-[minmax(0,1fr)_268px]">
        <div className="grid min-h-0 flex-1 grid-rows-[minmax(0,1fr)_auto] gap-3">
          <div className="relative flex min-h-[380px] flex-1 flex-col overflow-hidden rounded-[12px] border border-border bg-surface p-2.5">
          {yearRefreshing && (
            <>
              <span
                className="absolute inset-x-0 top-0 z-10 h-0.5 overflow-hidden bg-primary-soft"
                aria-hidden="true"
              >
                <span className="loading-slide block h-full w-1/3 rounded-full bg-primary/40" />
              </span>
              <span className="sr-only" role="status">
                正在加载 {year ?? displayYear} 年数据
              </span>
            </>
          )}
          <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 px-1 pb-1">
            <span className="text-[12px] text-text-muted">
              <span className="text-text-faint">
                {displayYear} 年 · 稻谷 · 单位 万吨
                {drill ? ' · 县级' : ''}
              </span>
              {drill ? (
                drilledCity && (
                  <>
                    <span className="mx-1.5 text-border-strong">|</span>
                    全市 {drilledCity.yield_wan_t?.toFixed(2) ?? '—'} 万吨
                    <span className="mx-1.5 text-border-strong">|</span>
                    {county && county.counties.length === 0
                      ? '县级数据待公布'
                      : countyTotalCount > 0
                        ? `已公布 ${publishedCountyCount} / 共 ${countyTotalCount}`
                        : '县级数据待录入'}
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
            <span
              role="status"
              aria-live="polite"
              className={`text-[11px] ${drillNotice ? 'text-text-body' : 'text-text-muted'}`}
            >
              {drillNotice
                ? drillNotice.text
                : drill
                  ? '点县查看明细'
                  : '单击查看明细 · 双击下辖县'}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-1 pb-1.5 text-[11px] text-text-muted">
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
            {/* 边界来源说明并入图例行：原来单独占一行，会挤压地图高度 */}
            <span className="ml-auto text-[10.5px] text-text-faint">{sourceNote}</span>
          </div>

          <div className="min-h-[300px] flex-1 md:min-h-[340px]">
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
            {!failed && drill && !countyFailed && !county && (
              <div className="flex h-full min-h-[260px] items-center justify-center rounded-[10px] bg-soft">
                <span className="text-[13px] text-text-muted">正在加载县级数据…</span>
              </div>
            )}
            {!failed && drill && county && county.counties.length === 0 && (
              <CountyPending
                year={displayYear}
                note={county.note}
                latestYear={
                  county.available_years[county.available_years.length - 1] ?? null
                }
                onShowYear={(next) => {
                  setYear(next);
                  setDrillNotice({
                    id: Date.now(),
                    text: `已切换到 ${next} 年县级数据`,
                  });
                }}
              />
            )}
            {!failed && !drill && !data && (
              <div className="flex h-full min-h-[260px] items-center justify-center rounded-[10px] bg-soft">
                <span className="text-[13px] text-text-muted">正在加载统计数据…</span>
              </div>
            )}
            {!failed &&
              (drill
                ? county !== null && county.counties.length > 0
                : data !== null) && (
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
                    onDrill={drill ? undefined : handleDrill}
                    mapName={mapName}
                    geoUrl={geoUrl}
                    onRegionsLoaded={drill ? setCountyNames : undefined}
                    missingNote={missingNote}
                    scopeLabel={scopeLabel}
                    showValues={Boolean(drill) && !compactMap}
                  />
                </Suspense>
              )}
          </div>

          {drill && county?.note && (
            <p className="px-1 pt-1.5 text-[11px] leading-relaxed text-text-muted">
              {county.note}
            </p>
          )}
        </div>

          {!drill && (
            <AnomalyPanel
              data={anomalies}
              failed={anomaliesFailed}
              onAsk={onAsk}
              onFocusRegion={setSelected}
            />
          )}
        </div>

        <div className="flex min-h-0 flex-col gap-3 overflow-y-auto">
          {!drill && (
            <div className="flex flex-col gap-2">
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
          <RegionRank
            rows={rows}
            selected={selected}
            onSelect={setSelected}
            onDrill={drill ? undefined : handleDrill}
            unit={data?.unit ?? '万吨'}
            title={drill ? '县级排名' : '市州排名'}
            emptyHint={
              drill && county && county.counties.length === 0 ? county.note : undefined
            }
            summary={districtSummary}
          />
          <RegionDetail
            key={`${drill?.code ?? 'province'}-${displayYear}-${selectedItem?.code ?? selectedItem?.name ?? 'none'}`}
            city={selectedItem}
            year={displayYear}
            gap={selected ? gapToPrevious(rows, selected) : null}
            onAsk={handleAsk}
            onDrill={
              drill || !selectedItem ? undefined : () => handleDrill(selectedItem.name)
            }
            drillHint={drill ? undefined : '也可双击地图或排名快速进入'}
            scopeLabel={scopeLabel}
          />
        </div>
      </div>
    </section>
  );
}

/** 当年县级数据尚未公布：不画全灰地图，直接说明并提供可查看的最近年份 */
function CountyPending({
  year,
  note,
  latestYear,
  onShowYear,
}: {
  year: number;
  note: string;
  latestYear: number | null;
  onShowYear: (year: number) => void;
}) {
  return (
    <div className="flex h-full min-h-[260px] flex-col items-center justify-center gap-2 rounded-[10px] bg-soft px-6 text-center">
      <p className="text-[13.5px] text-text-body">{year} 年县级产量尚未公布</p>
      <p className="max-w-[46ch] text-[12px] leading-relaxed text-text-muted">{note}</p>
      {latestYear !== null && latestYear !== year && (
        <button
          type="button"
          onClick={() => onShowYear(latestYear)}
          className="mt-1 rounded-full border border-border-strong bg-surface px-3 py-1 text-[11.5px] text-text-body transition-colors duration-150 hover:bg-soft"
        >
          查看 {latestYear} 年县级数据
        </button>
      )}
    </div>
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
        <p className="mt-0.5 truncate text-[11px] text-text-muted">{note}</p>
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        {extra}
        <span className="text-[19px] leading-none tabular-nums text-text-primary">{value}</span>
      </div>
    </div>
  );
}
