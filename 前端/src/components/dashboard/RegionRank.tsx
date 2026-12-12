// 市州排名（展示组件）：横向条形 + 名次，点击与地图联动
// 未公布项排在最后且不显示名次，避免「0 万吨第 9 名」这类误导
import type { RankRow } from '../../utils/regionInsight';
import { formatShare, formatWan } from '../../utils/regionInsight';

interface RegionRankProps {
  rows: RankRow[];
  selected: string | null;
  onSelect: (name: string) => void;
  unit: string;
  /** 标题：省级视图「市州排名」，县级视图「县级排名」 */
  title?: string;
  /** 无数据时的提示（如县级产量未录入） */
  emptyHint?: string;
}

export default function RegionRank({
  rows,
  selected,
  onSelect,
  unit,
  title = '市州排名',
  emptyHint,
}: RegionRankProps) {
  return (
    <div className="flex min-h-0 flex-1 flex-col rounded-[12px] border border-border bg-surface">
      <div className="flex items-center justify-between border-b border-border px-3.5 py-2.5">
        <h2 className="text-[13px] font-medium text-text-primary">{title}</h2>
        <span className="text-[11.5px] text-text-faint">单位：{unit}</span>
      </div>

      {emptyHint && rows.every((row) => !row.published) && (
        <p className="border-b border-border px-3.5 py-2 text-[11.5px] leading-relaxed text-text-faint">
          {emptyHint}
        </p>
      )}

      <ul className="max-h-[380px] min-h-0 flex-1 overflow-y-auto px-2 py-1.5">
        {rows.map((row) => {
          const active = row.name === selected;
          return (
            <li key={row.name}>
              <button
                type="button"
                onClick={() => onSelect(row.name)}
                aria-pressed={active}
                className={`group relative w-full rounded-[8px] px-2 py-1 text-left transition-colors duration-150 ${
                  active ? 'bg-primary-soft' : 'hover:bg-soft'
                }`}
              >
                {/* 悬停/选中指示：左侧细竖条比整行变色更轻，也不抢数字的注意力 */}
                <span
                  className={`absolute left-0 top-1 bottom-1 w-[2px] rounded-full bg-primary transition-opacity duration-150 ${
                    active ? 'opacity-100' : 'opacity-0 group-hover:opacity-40'
                  }`}
                  aria-hidden="true"
                />
                <div className="flex items-baseline justify-between gap-2">
                  <span className="flex min-w-0 items-baseline gap-1.5">
                    <span className="w-[18px] shrink-0 text-[11px] tabular-nums text-text-faint">
                      {row.rank ?? '—'}
                    </span>
                    <span
                      className={`truncate text-[12.5px] ${
                        active ? 'font-medium text-text-primary' : 'text-text-body'
                      }`}
                    >
                      {row.name}
                    </span>
                  </span>
                  <span className="shrink-0 text-[12px] tabular-nums text-text-body">
                    {formatWan(row.value)}
                  </span>
                </div>

                <div className="mt-0.5 flex items-center gap-2 pl-[26px]">
                  <span className="h-1 flex-1 overflow-hidden rounded-full bg-soft">
                    <span
                      className="block h-full rounded-full bg-primary"
                      style={{ width: `${row.published ? Math.max(row.barPct, 2) : 0}%` }}
                    />
                  </span>
                  <span className="w-[38px] shrink-0 text-right text-[11px] tabular-nums text-text-faint">
                    {formatShare(row.share)}
                  </span>
                </div>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
