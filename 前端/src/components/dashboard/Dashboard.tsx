// 看板容器：拉取 /api/regions，管理选中市州，把地图、排名、明细、KPI 组装起来
// 数据全部来自后端统计口径，前端只做纯计算（排名、占比、差距），不编数字
import { lazy, Suspense, useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import type { RegionsResponse, RegionYieldItem } from '../../types';
import { fetchRegions } from '../../api/regions';
import { BRAND_GREEN, MAP_LEVELS, MAP_SOURCE_NOTE, UNPUBLISHED_COLOR } from '../../utils/mapTheme';
import { buildRankRows, gapToPrevious, trendChange } from '../../utils/regionInsight';
import RegionDetail from './RegionDetail';
import RegionRank from './RegionRank';

// 地图模块会把 ECharts 一起拉进来（约 600 KB），懒加载让外壳先出、地图后到
const MapChart = lazy(() => import('./MapChart'));

interface DashboardProps {
  /** 把问题交给对话栏（辅助解读入口） */
  onAsk: (question: string) => void;
  onOpenChat: () => void;
}

export default function Dashboard({ onAsk, onOpenChat }: DashboardProps) {
  const [data, setData] = useState<RegionsResponse | null>(null);
  const [failed, setFailed] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    let alive = true;

    void fetchRegions(2025, controller.signal)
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

  // 首屏默认选中产量最高的市州，让右侧明细一进来就有内容
  const rows = useMemo(() => (data ? buildRankRows(data.cities) : []), [data]);
  useEffect(() => {
    if (selected !== null || rows.length === 0) return;
    const top = rows.find((row) => row.published);
    if (top) setSelected(top.name);
  }, [rows, selected]);

  const selectedCity: RegionYieldItem | null = useMemo(
    () => data?.cities.find((city) => city.name === selected) ?? null,
    [data, selected],
  );

  const handleAsk = useCallback(
    (question: string) => {
      onAsk(question);
      onOpenChat();
    },
    [onAsk, onOpenChat],
  );

  const change = useMemo(() => trendChange(data?.trend ?? []), [data]);
  const top = rows.find((row) => row.published);
  const yanbian = data?.cities.find((city) => city.name === '延边州') ?? null;

  return (
    <section
      aria-label="吉林省水稻产量一张图"
      className="flex min-h-0 min-w-0 flex-1 flex-col gap-3 overflow-y-auto bg-rail p-3 md:gap-4 md:p-5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2.5">
          <span
            className="h-7 w-[3px] shrink-0 rounded-full"
            style={{ backgroundColor: BRAND_GREEN }}
            aria-hidden="true"
          />
          <div className="min-w-0">
            <h1 className="text-[19px] font-semibold tracking-tight text-text-primary">
              吉林省水稻产量一张图
            </h1>
            <p className="mt-0.5 text-[12.5px] text-text-muted">
              按市州分级设色 · 数字可追溯到统计公报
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
        <div className="flex min-h-[320px] flex-col rounded-[12px] border border-border bg-surface p-2.5">
          <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 px-1 pb-1">
            <span className="text-[12px] text-text-muted">
              <span className="text-text-faint">2025 年 · 稻谷 · 单位 万吨</span>
              {data && (
                <>
                  <span className="mx-1.5 text-border-strong">|</span>
                  全省 {data.province_yield?.toFixed(2) ?? '—'} 万吨
                  <span className="mx-1.5 text-border-strong">|</span>
                  已公布合计 {data.published_total.toFixed(2)} 万吨
                </>
              )}
            </span>
            <span className="text-[11px] text-text-faint">点击市州查看明细</span>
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

          <div className="min-h-[240px] flex-1 xl:min-h-[300px]">
            {failed && (
              <div className="flex h-full min-h-[260px] flex-col items-center justify-center gap-1 rounded-[10px] bg-soft px-6 text-center">
                <p className="text-[13.5px] text-text-body">统计数据加载失败</p>
                <p className="text-[12px] text-text-faint">
                  请确认后端已在 8000 端口启动，刷新页面重试
                </p>
              </div>
            )}
            {!failed && data && (
              <Suspense
                fallback={
                  <div className="flex h-full min-h-[260px] items-center justify-center rounded-[10px] bg-soft">
                    <span className="text-[13px] text-text-faint">正在加载吉林省地图…</span>
                  </div>
                }
              >
                <MapChart cities={data.cities} selected={selected} onSelect={setSelected} />
              </Suspense>
            )}
            {!failed && !data && (
              <div className="flex h-full min-h-[260px] items-center justify-center rounded-[10px] bg-soft">
                <span className="text-[13px] text-text-faint">正在加载吉林省地图…</span>
              </div>
            )}
          </div>

          <p className="px-1 pt-1.5 text-[11px] leading-relaxed text-text-faint">{MAP_SOURCE_NOTE}</p>
        </div>

        <div className="flex flex-col gap-3">
          <RegionRank
            rows={rows}
            selected={selected}
            onSelect={setSelected}
            unit={data?.unit ?? '万吨'}
          />
          <RegionDetail
            key={selectedCity?.code ?? 'none'}
            city={selectedCity}
            gap={selected ? gapToPrevious(rows, selected) : null}
            onAsk={handleAsk}
          />
        </div>
      </div>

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
          note={change ? `较 ${change.from} 年 ${change.delta >= 0 ? '+' : ''}${change.delta.toFixed(2)} 万吨` : '逐年数据待补'}
        />
      </div>
    </section>
  );
}

/** KPI 卡片：标签与说明在左、数值在右，横向排布让四张卡只占一行高度 */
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
