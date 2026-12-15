import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { AnomaliesResponse } from '../../../types';
import AnomalyPanel from '../AnomalyPanel';

const DATA: AnomaliesResponse = {
  items: [
    {
      code: '220500',
      name: '通化市',
      year: 2020,
      kind: 'drop',
      level: 'high',
      value: 42.1,
      change_pct: -31.2,
      detail: '2020 年产量 42.10 万吨，较 2019 年下降 31.2%',
    },
    {
      code: '222400',
      name: '延边州',
      year: 2025,
      kind: 'slide',
      level: 'medium',
      value: 21.85,
      change_pct: -13.4,
      detail: '2021—2025 年连续 5 年下降',
    },
  ],
  total: 2,
  by_level: { high: 1, medium: 1, low: 0 },
  source: '统计公报',
  note: '',
};

describe('AnomalyPanel 交互', () => {
  it('默认收起（不渲染明细），点标题栏展开显示清单', () => {
    render(
      <AnomalyPanel data={DATA} failed={false} onAsk={vi.fn()} onFocusRegion={vi.fn()} />,
    );
    expect(screen.getByText('产量异常预警')).toBeInTheDocument();
    expect(screen.queryByText(/通化市/)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '展开预警清单' }));
    expect(screen.getByText(/通化市/)).toBeInTheDocument();
    expect(screen.getByText(/延边州/)).toBeInTheDocument();
    // 无障碍：展开后列表有语义名，按钮用 aria-controls 指向它
    expect(screen.getByRole('list', { name: '产量异常条目' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '收起预警清单' })).toHaveAttribute(
      'aria-controls',
      'anomaly-list',
    );
  });

  it('点某条异常：联动地图选中的回调被调用，并展开处置建议', () => {
    const onFocusRegion = vi.fn();
    render(
      <AnomalyPanel data={DATA} failed={false} onAsk={vi.fn()} onFocusRegion={onFocusRegion} />,
    );
    fireEvent.click(screen.getByRole('button', { name: '展开预警清单' }));

    const itemButton = screen.getByText(/通化市/).closest('button');
    expect(itemButton).not.toBeNull();
    fireEvent.click(itemButton as HTMLButtonElement);

    expect(onFocusRegion).toHaveBeenCalledWith('通化市');
    expect(screen.getByText('处置建议')).toBeInTheDocument();
  });

  it('点「问 AI」：把带市州与降幅的问题交给对话栏', () => {
    const onAsk = vi.fn();
    render(
      <AnomalyPanel data={DATA} failed={false} onAsk={onAsk} onFocusRegion={vi.fn()} />,
    );
    fireEvent.click(screen.getByRole('button', { name: '展开预警清单' }));
    const itemButton = screen.getByText(/通化市/).closest('button');
    fireEvent.click(itemButton as HTMLButtonElement);
    fireEvent.click(screen.getByRole('button', { name: /问 AI 这条异常的原因/ }));

    expect(onAsk).toHaveBeenCalledTimes(1);
    const question = onAsk.mock.calls[0][0] as string;
    expect(question).toContain('通化市');
    expect(question).toContain('2020');
    expect(question).toContain('-31.2');
  });

  it('无异常时给出正常说明，不渲染列表', () => {
    render(
      <AnomalyPanel
        data={{ ...DATA, items: [], total: 0, by_level: { high: 0, medium: 0, low: 0 } }}
        failed={false}
        onAsk={vi.fn()}
        onFocusRegion={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: '展开预警清单' }));
    expect(screen.getByText(/未发现明显异常/)).toBeInTheDocument();
  });
});
