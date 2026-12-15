// 产量异常预警（展示组件）：把后端算好的异常清单按等级展示，点开看处置建议
//
// 职责边界：判定与阈值全在后端 services/anomaly.py，这里只负责
// 「怎么排、怎么标色、点开给什么动作」，不重新判断有没有异常。
// 「问 AI」把这条异常的具体市州 + 年份 + 降幅写成问题，甩给右侧对话去解释。
import { useState } from 'react';
import { AlertTriangle, ChevronDown, MessageSquare } from 'lucide-react';
import type { AnomaliesResponse, AnomalyItem, AnomalyKind, AnomalyLevel } from '../../types';

interface AnomalyPanelProps {
  data: AnomaliesResponse | null;
  failed: boolean;
  /** 点「问 AI」：带上这条异常的上下文去追问原因 */
  onAsk: (question: string) => void;
  /** 点某条异常：在地图上高亮对应市州 */
  onFocusRegion: (name: string) => void;
}

const LEVEL_STYLE: Record<AnomalyLevel, { label: string; dot: string; text: string; chip: string }> =
  {
    high: {
      label: '高',
      dot: 'bg-danger',
      text: 'text-danger',
      chip: 'border-danger/40 bg-danger/10',
    },
    medium: {
      label: '中',
      dot: 'bg-warning',
      text: 'text-warning',
      chip: 'border-warning/40 bg-warning/10',
    },
    low: {
      label: '低',
      dot: 'bg-text-muted',
      text: 'text-text-muted',
      chip: 'border-border bg-soft',
    },
  };

const KIND_LABEL: Record<AnomalyKind, string> = {
  drop: '单年骤降',
  slide: '连续下滑',
  decline: '低于峰值',
};

/** 处置建议：按异常类型给出可执行动作（模板化，不臆造具体年份数据） */
function handlingTips(kind: AnomalyKind): string[] {
  switch (kind) {
    case 'drop':
      return [
        '核对当年气象（抽穗期低温冷害、台风、洪涝），确认是否自然灾害所致',
        '对照播种面积变化，排除统计口径或面积调减造成的产量下降',
        '如为病害暴发，参考知识库对应防治方案，次年加强预防',
      ];
    case 'slide':
      return [
        '判断是趋势性萎缩（面积持续调减）还是逐年减产，二者对策不同',
        '连续下滑超过 3 年需关注撂荒、改种与种植效益问题',
        '建议结合县级数据定位下滑集中的县区，优先帮扶',
      ];
    case 'decline':
      return [
        '当前产量较历史峰值差距明显，复盘峰值年的品种、技术与气象条件',
        '评估恢复潜力：若因面积减少所致，单产提升空间有限',
        '可作为下一年度产能恢复目标的基线参考',
      ];
    default:
      return [];
  }
}

function anomalyQuestion(item: AnomalyItem): string {
  const kind = KIND_LABEL[item.kind];
  return `${item.name} ${item.year} 年出现「${kind}」（较基准 ${item.change_pct.toFixed(
    1,
  )}%），可能有哪些原因？结合水稻生长与农技知识分析，并给出应对建议。`;
}

export default function AnomalyPanel({ data, failed, onAsk, onFocusRegion }: AnomalyPanelProps) {
  // 默认收起：地图是主视觉，预警只露出一行「有几条、什么等级」，点开再看明细
  const [open, setOpen] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);

  const items = data?.items ?? [];
  const highCount = data?.by_level.high ?? 0;
  const mediumCount = data?.by_level.medium ?? 0;
  const lowCount = data?.by_level.low ?? 0;

  return (
    <div className="flex shrink-0 flex-col rounded-[12px] border border-border bg-surface">
      <div className="flex items-center justify-between border-b border-border px-3.5 py-2.5">
        <div className="flex items-center gap-1.5">
          <AlertTriangle size={14} className="text-warning" aria-hidden="true" />
          <h2 className="text-[13px] font-medium text-text-primary">产量异常预警</h2>
          {data && data.total > 0 && (
            <span className="rounded-full bg-warning/10 px-1.5 py-0.5 text-[10.5px] tabular-nums text-warning">
              {data.total}
            </span>
          )}
        </div>
        <div className="flex items-center gap-1.5">
          {data && data.total > 0 && (
            <span className="hidden text-[11px] text-text-faint sm:inline">
              高 {highCount} · 中 {mediumCount} · 低 {lowCount}
            </span>
          )}
          <button
            type="button"
            onClick={() => setOpen((value) => !value)}
            aria-expanded={open}
            aria-controls="anomaly-list"
            aria-label={open ? '收起预警清单' : '展开预警清单'}
            className="-mr-1 rounded-[6px] p-1 text-text-muted transition-colors duration-150 hover:bg-soft hover:text-text-primary"
          >
            <ChevronDown
              size={15}
              className={`transition-transform duration-150 ${open ? 'rotate-180' : ''}`}
              aria-hidden="true"
            />
          </button>
        </div>
      </div>

      {open && (
        <>
          {failed && (
            <p className="px-3.5 py-3 text-[12px] leading-relaxed text-text-muted">
              预警数据加载失败，请确认后端已启动后刷新重试
            </p>
          )}

          {!failed && data && data.total === 0 && (
            <p className="px-3.5 py-3 text-[12px] leading-relaxed text-text-muted">
              未发现明显异常：各市州近年产量波动均在正常范围内
            </p>
          )}

          {!failed && items.length > 0 && (
            <ul
              id="anomaly-list"
              aria-label="产量异常条目"
              className="max-h-[300px] min-h-0 flex-1 overflow-y-auto px-2 py-1.5"
            >
              {items.map((item) => {
                const style = LEVEL_STYLE[item.level];
                const key = `${item.code}-${item.year}-${item.kind}`;
                const isOpen = expanded === key;
                return (
                  <li key={key} className="rounded-[8px]">
                    <button
                      type="button"
                      onClick={() => {
                        setExpanded(isOpen ? null : key);
                        onFocusRegion(item.name);
                      }}
                      aria-expanded={isOpen}
                      className="group flex w-full items-start gap-2 rounded-[8px] px-2 py-1.5 text-left transition-colors duration-150 hover:bg-soft"
                    >
                      <span
                        className={`mt-1 h-2 w-2 shrink-0 rounded-full ${style.dot}`}
                        aria-hidden="true"
                      />
                      <span className="min-w-0 flex-1">
                        <span className="flex items-baseline justify-between gap-2">
                          <span className="truncate text-[12.5px] text-text-body">
                            {item.name}
                            <span className="ml-1.5 text-[11px] text-text-faint">
                              {item.year} 年
                            </span>
                          </span>
                          <span
                            className={`shrink-0 rounded-[5px] border px-1.5 py-0.5 text-[10.5px] ${style.chip} ${style.text}`}
                          >
                            {KIND_LABEL[item.kind]}
                          </span>
                        </span>
                        <span className="mt-0.5 block text-[11px] leading-relaxed text-text-muted">
                          {item.detail}
                        </span>
                      </span>
                    </button>

                    {isOpen && (
                      <div className="mx-2 mb-1.5 rounded-[8px] bg-soft px-3 py-2">
                        <p className="text-[11px] font-medium text-text-body">处置建议</p>
                        <ul className="mt-1 space-y-1">
                          {handlingTips(item.kind).map((tip) => (
                            <li
                              key={tip}
                              className="flex gap-1.5 text-[11px] leading-relaxed text-text-muted"
                            >
                              <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full bg-text-faint" />
                              <span>{tip}</span>
                            </li>
                          ))}
                        </ul>
                        <button
                          type="button"
                          onClick={() => onAsk(anomalyQuestion(item))}
                          className="mt-2 inline-flex items-center gap-1 rounded-[6px] border border-border-strong px-2 py-1 text-[11px] text-text-body transition-colors duration-150 hover:bg-surface hover:text-text-primary"
                        >
                          <MessageSquare size={12} aria-hidden="true" />
                          问 AI 这条异常的原因
                        </button>
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          )}

          {data && (
            <p className="border-t border-border px-3.5 py-1.5 text-[10.5px] leading-relaxed text-text-faint">
              按年度统计数据自动筛查，仅指出异常、不替代实地核实
            </p>
          )}
        </>
      )}
    </div>
  );
}
