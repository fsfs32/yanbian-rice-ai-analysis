// 消息状态 reducer：把「对话消息 + 状态机」的状态迁移集中在一处纯函数。
// 从 useChat.ts 拆出，便于独立测试与维护（不涉及任何副作用）。
import type { AgentStep, ChatMessage, ChatStatus, ChartData, CsvPreview } from '../types';

export interface ChatState {
  messages: ChatMessage[];
  status: ChatStatus;
  isLoading: boolean;
}

export const initialState: ChatState = { messages: [], status: 'idle', isLoading: false };

export type Action =
  | { type: 'SEND'; userMsgId: string; aiMsgId: string; question: string }
  | { type: 'STATUS'; status: ChatStatus }
  | { type: 'STEP'; id: string; step: AgentStep }
  | { type: 'APPEND'; id: string; text: string }
  | { type: 'RESULT'; id: string; chart: ChartData; isDemo: boolean; table?: CsvPreview; followups?: string[]; summary?: string }
  | { type: 'INGEST_START'; id: string }
  | { type: 'INGEST_RESULT'; id: string; content: string; chart?: ChartData; table?: CsvPreview }
  | { type: 'TEXT_RESULT'; id: string; content: string; followups?: string[]; isDemo?: boolean; source?: string }
  | { type: 'TRUNCATE_TO_LAST_USER' }
  | { type: 'UPDATE_CONTENT'; id: string; content: string }
  | { type: 'ERROR'; id: string; message: string }
  | { type: 'STOP' }
  | { type: 'RESET' };

export function reducer(state: ChatState, action: Action): ChatState {
  switch (action.type) {
    case 'SEND': {
      const userMsg: ChatMessage = {
        id: action.userMsgId,
        role: 'user',
        content: action.question,
        kind: 'normal',
      };
      const aiMsg: ChatMessage = {
        id: action.aiMsgId,
        role: 'assistant',
        content: '',
        kind: 'normal',
        pending: true,
      };
      return {
        messages: [...state.messages, userMsg, aiMsg],
        status: 'understanding',
        isLoading: true,
      };
    }
    case 'STATUS':
      return { ...state, status: action.status };
    case 'STEP':
      return {
        ...state,
        status: action.step.phase,
        messages: state.messages.map((m) =>
          m.id === action.id ? { ...m, steps: [...(m.steps ?? []), action.step] } : m,
        ),
      };
    case 'APPEND':
      return {
        ...state,
        messages: state.messages.map((m) =>
          m.id === action.id ? { ...m, content: m.content + action.text, pending: false } : m,
        ),
      };
    case 'RESULT':
      return {
        ...state,
        status: 'done',
        isLoading: false,
        messages: state.messages.map((m) =>
          m.id === action.id
            ? {
                ...m,
                chart: action.chart,
                isDemo: action.isDemo,
                table: action.table,
                followups: action.followups,
                // 流式期间已边生成边显示；这里用最终全文对齐，避免分片与终稿不一致
                ...(action.summary ? { content: action.summary } : {}),
                pending: false,
              }
            : m,
        ),
      };
    case 'INGEST_START': {
      const msg: ChatMessage = {
        id: action.id,
        role: 'assistant',
        content: '',
        kind: 'normal',
        pending: true,
      };
      return { ...state, messages: [...state.messages, msg], status: 'querying', isLoading: true };
    }
    case 'INGEST_RESULT':
      return {
        ...state,
        status: 'done',
        isLoading: false,
        messages: state.messages.map((m) =>
          m.id === action.id
            ? { ...m, content: action.content, chart: action.chart, table: action.table, pending: false }
            : m,
        ),
      };
    case 'UPDATE_CONTENT':
      return {
        ...state,
        messages: state.messages.map((m) =>
          m.id === action.id ? { ...m, content: action.content } : m,
        ),
      };

    case 'TRUNCATE_TO_LAST_USER': {
      // 切语言重新作答时用：把最后一轮问答整体撤掉，随后重发同一个问题
      const roles = state.messages.map((m) => m.role);
      const lastUserIndex = roles.lastIndexOf('user');
      if (lastUserIndex < 0) return state;
      return {
        ...state,
        messages: state.messages.slice(0, lastUserIndex),
        isLoading: false,
        status: 'idle',
      };
    }
    case 'TEXT_RESULT':
      // 纯文字回答（知识问答、寒暄等）：当作正常消息渲染，不套错误卡、不显示「重试」
      return {
        ...state,
        status: 'done',
        isLoading: false,
        messages: state.messages.map((m) =>
          m.id === action.id
            ? {
                ...m,
                kind: 'normal',
                content: action.content,
                followups: action.followups,
                isDemo: action.isDemo,
                source: action.source,
                pending: false,
              }
            : m,
        ),
      };
    case 'ERROR':
      return {
        ...state,
        status: 'done',
        isLoading: false,
        messages: state.messages.map((m) =>
          m.id === action.id ? { ...m, kind: 'error', content: action.message, pending: false } : m,
        ),
      };
    case 'STOP':
      return {
        ...state,
        status: 'idle',
        isLoading: false,
        messages: state.messages.map((m) =>
          m.pending ? { ...m, pending: false, content: m.content || '已停止生成' } : m,
        ),
      };
    case 'RESET':
      return initialState;
    default:
      return state;
  }
}
