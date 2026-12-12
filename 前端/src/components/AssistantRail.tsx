// 对话栏（辅助角色）：桌面端常驻右侧，窄屏变为抽屉
// 复用原有 useChat / MessageBubble / InputBar 全部能力，只是换了容器与信息密度
import { useEffect } from 'react';
import { MessageSquare, X } from 'lucide-react';
import type { ChatMessage, ChatStatus, CsvDataset, RetryHandler, SendQuestion } from '../types';
import MessageBubble from './MessageBubble';
import ErrorBubble from './ErrorBubble';
import DatasetBanner from './DatasetBanner';
import InputBar from './InputBar';

interface AssistantRailProps {
  /** 窄屏抽屉是否展开；桌面端忽略此值，始终展示 */
  open: boolean;
  onClose: () => void;
  messages: ChatMessage[];
  status: ChatStatus;
  isLoading: boolean;
  dataset: CsvDataset | null;
  onSend: SendQuestion;
  onStop: () => void;
  onRetry: RetryHandler;
  onIngest: (input: { fileName: string; headers: string[]; rows: string[][] }) => void;
  onClearDataset: () => void;
}

/** 空态只给少量可直接点的问题，避免辅助栏抢走地图的注意力 */
const SUGGESTIONS = [
  '白城和松原的产量差多少',
  '延边州 2016—2025 年产量趋势',
  '各市州产量差距有多大',
  '稻瘟病怎么防治',
];

/** 各阶段的一句话提示：窄栏放不下五段式状态条，改成一行动态文案 */
const STAGE_TEXT: Record<Exclude<ChatStatus, 'idle' | 'done'>, string> = {
  understanding: '正在理解问题…',
  querying: '正在查询数据…',
  computing: '正在计算分析…',
  rendering: '正在生成图表…',
};

export default function AssistantRail({
  open,
  onClose,
  messages,
  status,
  isLoading,
  dataset,
  onSend,
  onStop,
  onRetry,
  onIngest,
  onClearDataset,
}: AssistantRailProps) {
  // 抽屉打开时锁滚动，避免背景跟着滑
  useEffect(() => {
    if (!open) return;
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previous;
    };
  }, [open]);

  const lastSteps = [...messages].reverse().find((message) => message.role === 'assistant')?.steps;
  const running = status !== 'idle' && status !== 'done';
  const latestStep = lastSteps?.[lastSteps.length - 1];

  return (
    <>
      {open && (
        <div
          className="fixed inset-0 z-30 bg-black/20 lg:hidden"
          onClick={onClose}
          aria-hidden="true"
        />
      )}

      <aside
        aria-label="AI 问答（辅助解读）"
        className={`${
          open ? 'flex' : 'hidden'
        } fixed inset-y-0 right-0 z-40 w-full max-w-[430px] flex-col border-l border-border bg-canvas lg:static lg:z-auto lg:flex lg:w-[380px] lg:max-w-none lg:shrink-0`}
      >
        <div className="flex h-14 shrink-0 items-center justify-between border-b border-border px-4">
          <div className="flex items-center gap-2">
            <MessageSquare size={16} className="text-text-muted" aria-hidden="true" />
            <span className="text-[14px] font-medium text-text-primary">AI 助手</span>
            <span className="rounded-full bg-primary-soft px-2 py-0.5 text-[11px] text-text-body">
              辅助解读
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="关闭问答栏"
            className="rounded-[8px] p-1.5 text-text-muted transition-colors duration-150 hover:bg-soft hover:text-text-primary lg:hidden"
          >
            <X size={16} aria-hidden="true" />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto">
          {messages.length === 0 ? (
            <div className="px-4 py-5">
              <p className="text-[13px] leading-relaxed text-text-body">
                地图上的数字来自统计公报。想弄清「为什么」，可以直接问——回答会带上工具查询到的真实数值。
              </p>
              <ul className="mt-3 space-y-1.5">
                {SUGGESTIONS.map((question) => (
                  <li key={question}>
                    <button
                      type="button"
                      onClick={() => onSend(question)}
                      className="w-full rounded-[8px] border border-border px-2.5 py-1.5 text-left text-[12.5px] text-text-body transition-colors duration-150 hover:bg-soft hover:text-text-primary"
                    >
                      {question}
                    </button>
                  </li>
                ))}
              </ul>
              <p className="mt-3 text-[11.5px] leading-relaxed text-text-faint">
                也可以先点地图上的市州，再问这个市的具体情况。
              </p>

              <details className="mt-4 rounded-[10px] bg-soft px-3 py-2">
                <summary className="cursor-pointer list-none text-[11.5px] text-text-muted marker:hidden">
                  数据口径与来源
                </summary>
                <ul className="mt-1.5 space-y-1 text-[11px] leading-relaxed text-text-faint">
                  <li>产量：各市州《国民经济和社会发展统计公报》（2016—2025 年）</li>
                  <li>年份可在看板右上角切换；当年未公布绝对量的市州标「未公布」</li>
                  <li>全省口径与分市州合计存在差额，主要来自省直管县梅河口市未计入各市州公报</li>
                </ul>
              </details>
            </div>
          ) : (
            <div className="flex flex-col gap-5 px-3.5 py-4">
              {messages.map((message) =>
                message.kind === 'error' ? (
                  <ErrorBubble key={message.id} message={message} onRetry={onRetry} />
                ) : (
                  <MessageBubble key={message.id} message={message} onFollowup={onSend} />
                ),
              )}
            </div>
          )}
        </div>

        <div className="border-t border-border px-3.5 pb-3.5 pt-2.5">
          {dataset && <DatasetBanner dataset={dataset} onClear={onClearDataset} />}

          {running && (
            <p
              aria-live="polite"
              className="mb-2 flex items-center gap-1.5 truncate text-[11.5px] text-text-muted"
            >
              <span className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-primary" aria-hidden="true" />
              {STAGE_TEXT[status as Exclude<ChatStatus, 'idle' | 'done'>]}
              {latestStep && <span className="truncate text-text-faint">· {latestStep.title}</span>}
            </p>
          )}

          <InputBar
            isLoading={isLoading}
            onSend={onSend}
            onStop={onStop}
            onIngest={onIngest}
            compact
          />
          <p className="mt-2 text-center text-[11px] text-text-faint">
            AI 生成内容仅供参考，不构成预测
          </p>
        </div>
      </aside>
    </>
  );
}
