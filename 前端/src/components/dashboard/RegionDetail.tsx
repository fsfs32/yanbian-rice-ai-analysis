// 选中市州明细（展示组件）：产量、排名、占全省/全州比重、与上一名差距，并提供「问 AI」入口
// 未公布市州单独走一条说明文案，不给数字（白山市只公布谷物合计）
import { ArrowUpRight, ChevronRight } from 'lucide-react';
import type { RegionYieldItem } from '../../types';
import { formatWan } from '../../utils/regionInsight';

interface RegionDetailProps {
  city: RegionYieldItem | null;
  /** 当前视图年份，用于「问 AI」问题文案 */
  year: number;
  /** 与上一名的差距；第 1 名或未公布时为 null */
  gap: { target: string; gap: number } | null;
  /** 把问题交给对话栏（辅助解读入口） */
  onAsk: (question: string) => void;
  /** 显式下钻入口（触屏与键盘用户不依赖双击） */
  onDrill?: () => void;
  /** 可下钻时的操作提示（省级视图显示，县级视图不传） */
  drillHint?: string;
  /** 占比分母的层级名称：省级「全省」、市州级「全市 / 全州」 */
  scopeLabel?: string;
}

export default function RegionDetail({
  city,
  year,
  gap,
  onAsk,
  onDrill,
  drillHint,
  scopeLabel = '全省',
}: RegionDetailProps) {
  if (!city) {
    return (
      <div className="rounded-[12px] border border-border bg-surface px-3.5 py-3">
        <p className="text-[12.5px] text-text-muted">点击地图或上方排名，查看该区域明细</p>
      </div>
    );
  }

  const askQuestion = city.published
    ? `${city.name} ${year} 年稻谷产量 ${formatWan(city.yield_wan_t)} 万吨，占${scopeLabel} ${
        city.share_pct?.toFixed(1) ?? '—'
      }%，为什么是这个水平？有哪些影响因素？`
    : `${city.name} ${year} 年没有可用的产量数据，统计口径上是什么原因？`;

  return (
    <div className="msg-enter rounded-[12px] border border-border bg-surface px-3.5 py-2.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-baseline gap-1.5">
          <h3 className="truncate text-[14px] font-medium text-text-primary">{city.name}</h3>
          {city.official_name !== city.name && (
            <span className="truncate text-[10.5px] text-text-faint">{city.official_name}</span>
          )}
        </div>
        {city.published ? (
          <span className="shrink-0 rounded-full bg-primary-soft px-2 py-0.5 text-[11px] text-text-body">
            第 {city.rank}
          </span>
        ) : (
          <span className="shrink-0 rounded-full border border-border px-2 py-0.5 text-[11px] text-text-faint">
            未公布
          </span>
        )}
      </div>

      <div className="mt-2 flex items-end justify-between gap-2">
        <div className="flex items-end gap-1.5">
          <span
            className={`leading-none tabular-nums text-text-primary ${
              city.published ? 'text-[22px]' : 'text-[15px]'
            }`}
          >
            {formatWan(city.yield_wan_t)}
          </span>
          {city.published && <span className="pb-0.5 text-[11.5px] text-text-muted">万吨</span>}
        </div>
        {city.share_pct !== null && (
          <span className="pb-0.5 text-[11.5px] text-text-muted">
            占{scopeLabel} {city.share_pct.toFixed(1)}%
          </span>
        )}
      </div>

      <div className="mt-1.5 space-y-1 text-[11.5px] leading-relaxed">
        {gap && (
          <p className="text-text-muted">
            落后{gap.target} <span className="tabular-nums">{gap.gap.toFixed(2)}</span> 万吨
          </p>
        )}
        {city.note && <p className="text-text-muted">{city.note}</p>}
      </div>

      <button
        type="button"
        onClick={() => onAsk(askQuestion)}
        className="mt-2 inline-flex w-full items-center justify-center gap-1 rounded-[8px] border border-border-strong px-3 py-1.5 text-[12px] text-text-body transition-colors duration-150 hover:bg-soft hover:text-text-primary"
      >
        问 AI 这个市的情况
        <ArrowUpRight size={13} aria-hidden="true" />
      </button>

      {city.drillable && onDrill && (
        <button
          type="button"
          onClick={onDrill}
          className="mt-1.5 inline-flex w-full items-center justify-center gap-1 rounded-[8px] bg-primary-soft px-3 py-1.5 text-[12px] text-text-body transition-colors duration-150 hover:bg-soft hover:text-text-primary"
        >
          查看下辖县
          <ChevronRight size={13} aria-hidden="true" />
        </button>
      )}

      {city.drillable && drillHint && (
        <p className="mt-1.5 text-[11px] text-text-muted">{drillHint}</p>
      )}
    </div>
  );
}
