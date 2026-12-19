// 请求编排纯函数：SSE 流式请求 + 退避重试 + 打字机降级。
// 从 useChat.ts 拆出，不持有组件状态，只做「发请求 → 归一化结果」。
import type { AgentStep, AskResponse, ChatTurn } from '../types';
import { streamQuestion } from '../api/askApi';
import { normalizeError } from '../utils/normalizeError';
import { getMockResponse } from '../utils/mockData';

const RETRY_BACKOFF_MS = 400;
const TYPE_CHAR_DELAY_MS = 16;

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** 请求结果：成功携带数据与是否演示数据，失败携带友好提示，主动停止则静默结束 */
export type RequestOutcome =
  | { kind: 'ok'; data: AskResponse; isDemo: boolean }
  | { kind: 'error'; message: string }
  | { kind: 'aborted' };

/** 发起请求，网络/超时错误重试一次；仍失败则降级为演示数据 */
export async function requestWithRetry(
  question: string,
  signal: AbortSignal,
  isStale: () => boolean,
  isStopped: () => boolean,
  onDelta: (text: string) => void,
  onStep: (step: AgentStep) => void,
  context: { history: ChatTurn[]; sessionId: string },
): Promise<RequestOutcome> {
  for (let attempt = 0; attempt <= 1; attempt++) {
    if (isStopped()) return { kind: 'aborted' };
    try {
      const data = await streamQuestion(question, onDelta, signal, context, undefined, onStep);
      // 后端演示模式（未配置密钥）会带 demo=true，界面据此标注「演示模式」
      return { kind: 'ok', data, isDemo: Boolean((data as { demo?: boolean }).demo) };
    } catch (error) {
      if (isStopped()) return { kind: 'aborted' };
      const normalized = normalizeError(error);
      if (normalized.retryable && attempt === 0) {
        await sleep(RETRY_BACKOFF_MS);
        if (isStale()) return { kind: 'error', message: normalized.userMessage };
        continue;
      }
      // 可重试的重试用尽、或后端能力未就绪（如没配密钥）时，降级为本地演示数据
      if (normalized.retryable || normalized.degradable) {
        return { kind: 'ok', data: getMockResponse(question), isDemo: true };
      }
      return { kind: 'error', message: normalized.userMessage };
    }
  }
  return { kind: 'error', message: '请求失败，请重试' };
}

/** 打字机逐字渲染（JSON 响应时的降级方案） */
export async function typewrite(
  aiMsgId: string,
  text: string,
  shouldStop: () => boolean,
  append: (id: string, text: string) => void,
): Promise<void> {
  for (const ch of Array.from(text)) {
    if (shouldStop()) return;
    append(aiMsgId, ch);
    await sleep(TYPE_CHAR_DELAY_MS);
  }
}
