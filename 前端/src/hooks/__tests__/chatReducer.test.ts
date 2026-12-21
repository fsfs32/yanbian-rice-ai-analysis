import { describe, expect, it } from 'vitest';
import { initialState, reducer } from '../chatReducer';

describe('chatReducer 状态迁移', () => {
  it('SEND：追加用户消息 + 待回复的 AI 消息，进入 understanding', () => {
    const state = reducer(initialState, {
      type: 'SEND',
      userMsgId: 'u1',
      aiMsgId: 'a1',
      question: '你好',
    });
    expect(state.messages).toHaveLength(2);
    expect(state.messages[0]).toMatchObject({ id: 'u1', role: 'user', content: '你好' });
    expect(state.messages[1]).toMatchObject({ id: 'a1', role: 'assistant', pending: true });
    expect(state.status).toBe('understanding');
    expect(state.isLoading).toBe(true);
  });

  it('APPEND：把分片累积到对应消息的 content，并解除 pending', () => {
    let state = reducer(initialState, { type: 'SEND', userMsgId: 'u1', aiMsgId: 'a1', question: 'q' });
    state = reducer(state, { type: 'APPEND', id: 'a1', text: '吉林' });
    state = reducer(state, { type: 'APPEND', id: 'a1', text: '大米' });
    const ai = state.messages.find((m) => m.id === 'a1');
    expect(ai?.content).toBe('吉林大米');
    expect(ai?.pending).toBe(false);
  });

  it('RESULT：落地图表，并用最终 summary 覆盖分片内容', () => {
    let state = reducer(initialState, { type: 'SEND', userMsgId: 'u1', aiMsgId: 'a1', question: 'q' });
    state = reducer(state, { type: 'APPEND', id: 'a1', text: '分片' });
    state = reducer(state, {
      type: 'RESULT',
      id: 'a1',
      chart: { config: { chart_type: 'bar', x_field: 'city', y_field: 'yield', title: 't' }, labels: ['长春'], values: [141] },
      isDemo: true,
      summary: '最终结论',
    });
    const ai = state.messages.find((m) => m.id === 'a1');
    expect(ai?.content).toBe('最终结论');
    expect(ai?.chart?.labels).toEqual(['长春']);
    expect(state.status).toBe('done');
    expect(state.isLoading).toBe(false);
  });

  it('ERROR：把对应消息标记为错误卡片', () => {
    let state = reducer(initialState, { type: 'SEND', userMsgId: 'u1', aiMsgId: 'a1', question: 'q' });
    state = reducer(state, { type: 'ERROR', id: 'a1', message: '服务不可用' });
    const ai = state.messages.find((m) => m.id === 'a1');
    expect(ai?.kind).toBe('error');
    expect(ai?.content).toBe('服务不可用');
  });

  it('TRUNCATE_TO_LAST_USER：撤掉最后一轮问答', () => {
    let state = reducer(initialState, { type: 'SEND', userMsgId: 'u1', aiMsgId: 'a1', question: '第一问' });
    state = reducer(state, { type: 'RESULT', id: 'a1', chart: { config: { chart_type: 'line', x_field: 'year', y_field: 'yield', title: 't' }, labels: [2025], values: [1] }, isDemo: false });
    state = reducer(state, { type: 'SEND', userMsgId: 'u2', aiMsgId: 'a2', question: '第二问' });
    expect(state.messages).toHaveLength(4);

    state = reducer(state, { type: 'TRUNCATE_TO_LAST_USER' });
    expect(state.messages).toHaveLength(2);
    expect(state.messages[state.messages.length - 1]?.id).toBe('a1');
  });

  it('STOP：把 pending 消息置为「已停止生成」', () => {
    let state = reducer(initialState, { type: 'SEND', userMsgId: 'u1', aiMsgId: 'a1', question: 'q' });
    state = reducer(state, { type: 'STOP' });
    const ai = state.messages.find((m) => m.id === 'a1');
    expect(ai?.pending).toBe(false);
    expect(ai?.content).toBe('已停止生成');
  });

  it('RESET：回到初始状态', () => {
    let state = reducer(initialState, { type: 'SEND', userMsgId: 'u1', aiMsgId: 'a1', question: 'q' });
    state = reducer(state, { type: 'RESET' });
    expect(state).toEqual(initialState);
  });
});
