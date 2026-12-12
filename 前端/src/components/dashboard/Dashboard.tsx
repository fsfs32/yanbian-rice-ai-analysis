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
import { fetchCounties, fetchRegions } from '../../api/regions';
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
import { buildRankRows, gapToPrevious, mergeRegionItems, trendChange } from '../../utils/regionInsight';
import RegionDetail from './RegionDetail';
import RegionRank from './RegionRank';

// 地图模块会把 ECharts 一起拉进来（约 600 KB），懒加载让外壳先出、地图后到
const MapChart = lazy(() => import('./MapChart'));

const YEAR = 2025;
const PROVINCE_MISSING_NOTE = '该市数据尚未补入 CSV，暂标为未公布';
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

  // 下钻状态：null = 省级视图
  const [drill, setDrill] = useState<DrillTarget | null>(null);
  const [county, setCounty] = useState<CountiesResponse | null>(null);
  const [countyFailed, setCountyFailed] = useState(false);
  const [countyNames, setCountyNames] = useState<string[]>([]);

  useEffect(() => {
    const controller = new AbortController();
    let alive = true;

    void fetchRegions(YEAR, controller.signal)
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
  }, []);

  // 进入/退出县级视图时拉取该市下辖县的数据（目前为空，界面会显示「待录入」）
  useEffect(() => {
    setCounty(null);
    setCountyFailed(false);
    setCountyNames([]);
    if (!drill) return;

    const controller = new AbortController();
    let alive = true;
    void fetchCounties(drill.code, YEAR, controller.signal)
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
  }, [drill]);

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

  const change = useMemo(() => trendChange(data?.trend ?? []), [data]);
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
        <button
          type="button"
          onClick={onOpenChat}
          className="rounded-full border border-border-strong px-2.5 py-1 text-[11.5px] text-text-body transition-colors duration-150 hover:bg-soft lg:hidden"
        >
          打开 AI 问答
        </button>
      </div>

      <div className="flex flex-1 flex-col gap-3 md:gap-4 xl:grid xl:grid-cols-[minmax(0,1fr)_268px]">
        <div className="flex min-h-[360px] flex-col rounded-[12px] border border-border bg-surface p-2.5 md:min-h-[460px]">
          <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 px-1 pb-1">
            <span className="text-[12px] text-text-muted">
              <span className="text-text-faint">
                {YEAR} 年 · 稻谷 · 单位 万吨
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
            {!failed && (!drill || !countyFailed) && (drill || data) && (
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
            key={`${drill?.code ?? 'province'}-${selectedItem?.code ?? selectedItem?.name ?? 'none'}`}
            city={selectedItem}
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
            note="统计公报口径 · 含白山等未纳入部分"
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
              change
                ? `较 ${change.from} 年 ${change.delta >= 0 ? '+' : ''}${change.delta.toFixed(2)} 万吨`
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
