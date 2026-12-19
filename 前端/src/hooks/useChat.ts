import { useCallback, useReducer, useRef, useState } from 'react';
import type { AgentStep, ChatMessage, ChatStatus, ChatTurn, ChartData, CsvAttachment, CsvPreview, CsvDataset, HistoryEntry, UsageInfo } from '../types';
import { streamQuestion } from '../api/askApi';
import { validateAskResponse } from '../utils/validateAskResponse';
import { analyzeCsv, sampleSeries, summarizeSeries } from '../utils/csvInsight';
import { loadHistory, pushHistory } from '../utils/history';
import { initialState, reducer } from './chatReducer';
import { requestWithRetry, typewrite } from './chatRequest';

const HISTORY_WINDOW = 6;
// 上传 CSV 时随请求发给后端的最大行数（提示词侧另有 200 行上限）
const MAX_AI_ROWS = 2000;

const genId = (): string =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto
    ? crypto.randomUUID()
    : `${Date.now()}-${Math.random().toString(16).slice(2)}`;

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

export interface UseChatResult {
  messages: ChatMessage[];
  status: ChatStatus;
  isLoading: boolean;
  history: HistoryEntry[];
  /** 当前数据集：null 表示内置水稻数据，非空表示用户上传的 CSV */
  dataset: CsvDataset | null;
  /** 最近一次问答从发出到出图的耗时（毫秒），用于顶栏状态角标 */
  latencyMs: number | null;
  /** 最近一次问答的 token 用量，用于成本观测 */
  usage: UsageInfo | null;
  clearDataset: () => void;
  sendQuestion: (question: string) => void;
  ingestCsv: (input: { fileName: string; headers: string[]; rows: string[][] }) => void;
  stop: () => void;
  retry: () => void;
  reset: () => void;
}

export function useChat(): UseChatResult {
  const [state, dispatch] = useReducer(reducer, initialState);
  const [history, setHistory] = useState<HistoryEntry[]>(() => loadHistory());
  const [dataset, setDataset] = useState<CsvDataset | null>(null);
  const [latencyMs, setLatencyMs] = useState<number | null>(null);
  const [usage, setUsage] = useState<UsageInfo | null>(null);
  const runIdRef = useRef(0);
  const abortRef = useRef<AbortController | null>(null);
  const stoppedRef = useRef(false);
  const sessionIdRef = useRef<string>(genId());

  const sendQuestion = useCallback(
    async (rawQuestion: string) => {
      const question = rawQuestion.trim();
      if (!question) return;

      const startedAt = Date.now();
      const runId = ++runIdRef.current;
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      stoppedRef.current = false;

      const userMsgId = genId();
      const aiMsgId = genId();
      const isStale = () => runIdRef.current !== runId;
      const isStopped = () => stoppedRef.current;

      // 发送即进入真实阶段：理解问题 → 查询数据（请求发出）→ 计算分析（首个增量到达）
      dispatch({ type: 'SEND', userMsgId, aiMsgId, question });
      dispatch({ type: 'STATUS', status: 'querying' });
      setHistory(pushHistory(question));

      // 多轮上下文：只带最近的正常消息，避免把错误卡和空占位带进 Prompt
      const turns: ChatTurn[] = state.messages
        .filter((m) => m.kind === 'normal' && m.content.trim().length > 0)
        .slice(-HISTORY_WINDOW)
        .map((m) => ({ role: m.role, content: m.content }));

      // SSE 流式：首个增量到达即切到「计算分析」；否则走打字机降级
      let streamed = false;
      let sawStep = false;
      const onDelta = (text: string) => {
        if (!streamed) {
          streamed = true;
          // 已通过 step 事件推进到更靠后的阶段时，不再回退到「计算分析」
          if (!sawStep) dispatch({ type: 'STATUS', status: 'computing' });
        }
        if (!isStale()) dispatch({ type: 'APPEND', id: aiMsgId, text });
      };

      // 可解释推理：后端 SSE 下发 step 事件时，记录真实执行轨迹并驱动状态条
      const onStep = (step: AgentStep) => {
        sawStep = true;
        if (!isStale()) dispatch({ type: 'STEP', id: aiMsgId, step });
      };

      const outcome = await requestWithRetry(
        question,
        controller.signal,
        isStale,
        isStopped,
        onDelta,
        onStep,
        { history: turns, sessionId: sessionIdRef.current },
      );
      if (isStale() || outcome.kind === 'aborted') return;

      if (outcome.kind === 'error') {
        dispatch({ type: 'ERROR', id: aiMsgId, message: outcome.message });
        return;
      }

      const validation = validateAskResponse(outcome.data);
      if (isStale()) return;
      if (!validation.ok) {
        dispatch({ type: 'ERROR', id: aiMsgId, message: validation.message });
        return;
      }

      const append = (id: string, text: string) => dispatch({ type: 'APPEND', id, text });
      const shouldStop = () => isStale() || isStopped();

      // 纯文字回答（知识问答、寒暄等）：labels/values 为空，不画图，按正常消息展示
      if (validation.chart.labels.length === 0) {
        if (!streamed) await typewrite(aiMsgId, validation.summary, shouldStop, append);
        if (isStale() || isStopped()) return;
        dispatch({
          type: 'TEXT_RESULT',
          id: aiMsgId,
          content: validation.summary,
          followups: validation.followups,
          isDemo: outcome.isDemo,
          source: validation.chart.source,
        });
        return;
      }

      // 普通 JSON 响应：打字机逐字渲染摘要
      if (!streamed) {
        dispatch({ type: 'STATUS', status: 'computing' });
        await typewrite(aiMsgId, validation.summary, shouldStop, append);
      }
      if (isStale() || isStopped()) return;

      // 生成图表阶段：给状态条一个可见的「生成图表」过渡，再落地最终结果
      dispatch({ type: 'STATUS', status: 'rendering' });
      await sleep(260);
      if (isStale() || isStopped()) return;
      setLatencyMs(Date.now() - startedAt);
      setUsage((outcome.data as { usage?: UsageInfo | null }).usage ?? null);
      dispatch({
        type: 'RESULT',
        id: aiMsgId,
        chart: validation.chart,
        isDemo: outcome.isDemo,
        followups: validation.followups,
        summary: validation.summary,
      });
    },
    [state.messages],
  );

  const stop = useCallback(() => {
    stoppedRef.current = true;
    abortRef.current?.abort();
    dispatch({ type: 'STOP' });
  }, []);

  /**
   * 摄入上传的 CSV：优先把结构化数据交给后端 AI 分析（复用 /api/ask，body 附带 csv 字段），
   * 后端返回标准 AskResponse 后按「文字 + 图表 + 表格」展示；
   * 后端不可用或未返回有效图表时，降级为浏览器本地数据画像，保证上传后始终有反馈。
   */
  const ingestCsv = useCallback(
    async (input: { fileName: string; headers: string[]; rows: string[][] }) => {
      // 本地画像：作为后端不可用 / 未返回有效图表时的兜底
      const insight = analyzeCsv(input.headers, input.rows);
      const stats = insight.series ? summarizeSeries(insight.series.values) : null;
      // 大文件只保留抽稀后的序列用于展示与作图，避免上千个点把图表拖死
      const series = insight.series
        ? sampleSeries(insight.series.labels, insight.series.values)
        : null;

      // 右侧「数据速览」切到本次上传的数据集；再次上传会整体替换
      setDataset({
        fileName: input.fileName,
        rowCount: input.rows.length,
        columnCount: input.headers.length,
        metricLabel: insight.series?.valueLabel ?? '',
        labels: series?.labels ?? [],
        values: series?.values ?? [],
        plottable: Boolean(series),
      });

      let fallbackContent: string;
      let fallbackChart: ChartData | undefined;

      if (insight.plottable && insight.series && series && stats) {
        fallbackContent =
          `已解析「${input.fileName}」：共 ${input.rows.length} 行、${input.headers.length} 列，` +
          `识别到 ${insight.numericColumnCount} 个数值列。` +
          `其中「${insight.series.valueLabel}」的峰值为 ${stats.max.toLocaleString('zh-CN')}，` +
          `均值约为 ${Math.round(stats.avg).toLocaleString('zh-CN')}。`;
        // 数据点较多时柱状图会因柱子过细（边框/圆角覆盖）而空白，改用折线图保证可读
        const pointCount = series.values.length;
        fallbackChart = {
          config: {
            chart_type: pointCount > 30 ? 'line' : 'bar',
            x_field: 'year',
            y_field: 'yield',
            title: `${insight.series.valueLabel} · 数据预览`,
          },
          labels: series.labels,
          values: series.values,
          source: input.fileName,
        };
      } else {
        fallbackContent = `已解析「${input.fileName}」：共 ${input.rows.length} 行、${input.headers.length} 列，未识别到可绘制的数值列。`;
      }

      const table: CsvPreview = { headers: input.headers, rows: input.rows };
      // 交给大模型的数据只取前若干行：提示词侧本就有 200 行上限，
      // 没必要把整个大文件序列化进请求体（几 MB 的 JSON 会明显拖慢首字延迟）
      const csv: CsvAttachment = {
        file_name: input.fileName,
        headers: input.headers,
        rows: input.rows.slice(0, MAX_AI_ROWS),
      };

      const runId = ++runIdRef.current;
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;
      stoppedRef.current = false;
      const aiMsgId = genId();
      const isStale = () => runIdRef.current !== runId;
      const isStopped = () => stoppedRef.current;

      dispatch({ type: 'INGEST_START', id: aiMsgId });

      let streamed = false;
      let sawStep = false;
      const onDelta = (text: string) => {
        if (!streamed) {
          streamed = true;
          if (!sawStep) dispatch({ type: 'STATUS', status: 'computing' });
        }
        if (!isStale()) dispatch({ type: 'APPEND', id: aiMsgId, text });
      };

      const onStep = (step: AgentStep) => {
        sawStep = true;
        if (!isStale()) dispatch({ type: 'STEP', id: aiMsgId, step });
      };

      const append = (id: string, text: string) => dispatch({ type: 'APPEND', id, text });
      const shouldStop = () => isStale() || isStopped();

      try {
        const data = await streamQuestion(
          `请分析我上传的数据文件「${input.fileName}」`,
          onDelta,
          controller.signal,
          { history: [], sessionId: sessionIdRef.current },
          csv,
          onStep,
    );

        if (isStale() || isStopped()) return;

        const validation = validateAskResponse(data);
        if (!validation.ok || validation.chart.labels.length === 0) {
          dispatch({ type: 'INGEST_RESULT', id: aiMsgId, content: fallbackContent, chart: fallbackChart, table });
          return;
        }

        if (!streamed) {
          dispatch({ type: 'STATUS', status: 'computing' });
          await typewrite(aiMsgId, validation.summary, shouldStop, append);
        }
        if (isStale() || isStopped()) return;

        dispatch({ type: 'STATUS', status: 'rendering' });
        await sleep(260);
        if (isStale() || isStopped()) return;
        dispatch({
          type: 'RESULT',
          id: aiMsgId,
          chart: validation.chart,
          isDemo: false,
          table,
          followups: validation.followups,
          summary: validation.summary,
        });
      } catch {
        // 后端不可用（网络 / 超时）时降级为本地端侧画像
        if (isStale() || isStopped()) return;
        dispatch({ type: 'INGEST_RESULT', id: aiMsgId, content: fallbackContent, chart: fallbackChart, table });
      }
    },
    [],
  );

  const retry = useCallback(() => {
    const lastUser = [...state.messages].reverse().find((m) => m.role === 'user');
    if (lastUser) void sendQuestion(lastUser.content);
  }, [state.messages, sendQuestion]);




  /** 恢复内置数据集：右侧「数据速览」回到延边水稻数据 */
  const clearDataset = useCallback(() => setDataset(null), []);

  const reset = useCallback(() => {
    runIdRef.current += 1;
    stoppedRef.current = true;
    abortRef.current?.abort();
    sessionIdRef.current = genId();
    setDataset(null);
    dispatch({ type: 'RESET' });
  }, []);


  return {
    messages: state.messages,
    status: state.status,
    isLoading: state.isLoading,
    history,
    dataset,
    latencyMs,
    usage,
    clearDataset,
    sendQuestion,
    ingestCsv,
    stop,
    retry,
    reset,
  };
}
