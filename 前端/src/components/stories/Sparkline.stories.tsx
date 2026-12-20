import type { Meta, StoryObj } from '@storybook/react';
import Sparkline from '../Sparkline';

const meta = {
  title: '展示组件/Sparkline',
  component: Sparkline,
  tags: ['autodocs'],
  args: {
    values: [62.1, 65.4, 63.8, 68.2, 70.5, 67.9, 71.3, 73.8, 72.6, 75.1],
  },
  decorators: [
    (Story) => (
      <div className="w-[220px]">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof Sparkline>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
