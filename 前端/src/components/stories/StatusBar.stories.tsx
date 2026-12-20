import type { Meta, StoryObj } from '@storybook/react';
import type { AgentStep } from '../../types';
import StatusBar from '../StatusBar';

const STEPS: AgentStep[] = [
  { phase: 'understanding', title: '理解问题', detail: '识别为产量趋势查询' },
  { phase: 'querying', title: '查询数据', detail: 'query_yield(year_from=2016, year_to=2025)' },
  { phase: 'computing', title: '计算分析', detail: '计算 10 年趋势与年均值' },
  { phase: 'rendering', title: '生成图表', detail: '折线图：年份 × 产量' },
];

const meta = {
  title: '对话/StatusBar',
  component: StatusBar,
  tags: ['autodocs'],
  args: { status: 'idle' },
  decorators: [
    (Story) => (
      <div className="w-[420px] max-w-full rounded-xl border border-border bg-surface p-3">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof StatusBar>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Idle: Story = {};

export const Computing: Story = {
  args: { status: 'computing', steps: STEPS },
};

export const Done: Story = {
  args: { status: 'done', steps: STEPS },
};
