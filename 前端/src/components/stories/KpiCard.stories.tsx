import type { Meta, StoryObj } from '@storybook/react';
import KpiCard from '../KpiCard';

const meta = {
  title: '展示组件/KpiCard',
  component: KpiCard,
  tags: ['autodocs'],
  args: {
    label: '2024 年产量',
    labelEn: 'Latest',
    value: '112.35',
    unit: '万吨',
  },
  decorators: [
    (Story) => (
      <div className="w-[220px]">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof KpiCard>;

export default meta;
type Story = StoryObj<typeof meta>;

export const WithUnit: Story = {};

export const WithoutUnit: Story = {
  args: {
    label: '最高年份',
    labelEn: 'Peak',
    value: '2021',
    unit: undefined,
  },
};
