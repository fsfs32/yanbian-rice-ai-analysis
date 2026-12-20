import type { Meta, StoryObj } from '@storybook/react';
import EmptyState from '../EmptyState';

const meta = {
  title: '对话/EmptyState',
  component: EmptyState,
  tags: ['autodocs'],
  args: {
    onSend: () => {},
  },
  parameters: {
    layout: 'centered',
  },
  decorators: [
    (Story) => (
      <div className="w-[760px] max-w-full py-6">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof EmptyState>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
