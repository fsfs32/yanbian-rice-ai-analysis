// 拍照识别结果卡片（展示组件）：初筛结论 + 置信度 + 依据 + 防治要点 + 继续问 AI
import { Check, RefreshCw, Sparkles, TriangleAlert } from 'lucide-react';
import type { DiagnosisResult } from '../types';

interface DiagnoseResultCardProps {
  result: DiagnosisResult;
  /** 重新识别（清空回到选择阶段） */
  onAgain: () => void;
  /** 把识别结果带进对话栏继续追问 */
  onAsk: () => void;
}

export default function DiagnoseResultCard({ result, onAgain, onAsk }: DiagnoseResultCardProps) {
  const confidencePct = Math.round(result.confidence * 100);

  return (
    <div className="mt-2 rounded-[10px] border border-border bg-surface p-3">
      <div className="flex items-center justify-between gap-2">
        <span
          className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10.5px] ${
            result.status === 'ok'
              ? 'bg-primary-soft text-text-primary'
              : 'border border-border-strong bg-surface text-text-body'
          }`}
        >
          {result.status === 'ok' ? (
            <Check size={11} aria-hidden="true" />
          ) : (
            <TriangleAlert size={11} aria-hidden="true" />
          )}
          {result.status === 'ok' ? '初筛命中' : '需人工复核'}
        </span>
        <span className="truncate text-[10.5px] text-text-faint">{result.model}</span>
      </div>

      <div className="mt-1.5 flex items-baseline justify-between gap-2">
        <span className="text-[15.5px] font-semibold text-text-primary">{result.disease}</span>
        <span className="shrink-0 text-[12px] text-text-muted">置信度 {confidencePct}%</span>
      </div>
      <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-soft" aria-hidden="true">
        <div className="h-full rounded-full bg-primary" style={{ width: `${confidencePct}%` }} />
      </div>
      <div className="mt-1.5 flex items-center gap-1.5 text-[11px] text-text-muted">
        <span>严重度：{result.severity}</span>
      </div>

      {result.uncertain_reason && (
        <p className="mt-2 flex items-start gap-1.5 rounded-[6px] bg-soft px-2 py-1.5 text-[11px] leading-relaxed text-text-body">
          <TriangleAlert size={12} className="mt-0.5 shrink-0" aria-hidden="true" />
          {result.uncertain_reason}
        </p>
      )}

      {result.evidence.length > 0 && (
        <div className="mt-2.5">
          <p className="text-[11.5px] font-medium text-text-body">看到的依据</p>
          <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[11.5px] leading-relaxed text-text-muted">
            {result.evidence.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </div>
      )}

      {result.advice.length > 0 && (
        <div className="mt-2.5">
          <p className="text-[11.5px] font-medium text-text-body">
            {result.status === 'ok' ? '防治要点（知识库）' : '下一步建议'}
          </p>
          <ul className="mt-1 space-y-1 text-[11.5px] leading-relaxed text-text-muted">
            {result.advice.map((item) => (
              <li key={item} className="rounded-[6px] bg-soft px-2 py-1.5">
                {item}
              </li>
            ))}
          </ul>
          {result.knowledge_source && (
            <p className="mt-1 text-[10.5px] leading-relaxed text-text-faint">
              来源：{result.knowledge_source}
            </p>
          )}
        </div>
      )}

      <p className="mt-2.5 rounded-[6px] bg-soft px-2 py-1.5 text-[10.5px] leading-relaxed text-text-faint">
        {result.disclaimer}
      </p>

      <div className="mt-2.5 flex gap-2">
        <button
          type="button"
          onClick={onAgain}
          className="flex items-center justify-center gap-1 rounded-[8px] border border-border px-2.5 py-1.5 text-[11.5px] text-text-body transition-colors duration-150 hover:bg-soft"
        >
          <RefreshCw size={13} aria-hidden="true" />
          重新识别
        </button>
        <button
          type="button"
          onClick={onAsk}
          className="flex flex-1 items-center justify-center gap-1.5 rounded-[8px] bg-primary px-2.5 py-1.5 text-[11.5px] text-white transition-colors duration-150 hover:bg-primary-hover"
        >
          <Sparkles size={13} aria-hidden="true" />
          继续问 AI
        </button>
      </div>
    </div>
  );
}
