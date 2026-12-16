import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import SpeakButton from '../SpeakButton';

class FakeUtterance {
  text: string;
  lang = '';
  rate = 1;
  onend: (() => void) | null = null;
  onerror: (() => void) | null = null;

  constructor(text: string) {
    this.text = text;
  }
}

function mockSpeechSynthesis() {
  const speak = vi.fn();
  const cancel = vi.fn();
  vi.stubGlobal('SpeechSynthesisUtterance', FakeUtterance);
  Object.defineProperty(window, 'speechSynthesis', {
    configurable: true,
    value: { speak, cancel },
  });
  return { speak, cancel };
}

describe('SpeakButton 朗读回答', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    // 移除 speechSynthesis，避免影响其它测试
    Reflect.deleteProperty(window, 'speechSynthesis');
  });

  it('浏览器不支持语音合成时不渲染', () => {
    render(<SpeakButton text="你好" />);
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('点击朗读，再点停止', () => {
    const { speak, cancel } = mockSpeechSynthesis();
    render(<SpeakButton text="延边州 2025 年产量 21.85 万吨" />);

    const button = screen.getByRole('button', { name: '朗读回答' });
    fireEvent.click(button);

    expect(speak).toHaveBeenCalledTimes(1);
    const utterance = speak.mock.calls[0][0] as FakeUtterance;
    expect(utterance.text).toBe('延边州 2025 年产量 21.85 万吨');
    expect(utterance.lang).toBe('zh-CN');
    expect(screen.getByRole('button', { name: '停止朗读' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '停止朗读' }));
    expect(cancel).toHaveBeenCalled();
  });
});
