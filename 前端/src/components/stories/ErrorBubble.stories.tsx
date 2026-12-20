import type { Meta, StoryObj } from '@storybook/react';
import type { ChatMessage } from '../../types';
import ErrorBubble from '../ErrorBubble';

const MESSAGE: ChatMessage = {
  id: 'error-1',
  role: 'assistant',
  kind: 'error',
  content: '网络连接失败，请检查网络或稍后重试。你刚才的问题已保留，可以点「重试」再发一次。',
};

const meta = {
  title: '对话/ErrorBubble',
  component: ErrorBubble,
  tags: ['autodocs'],
  args: {
    message: MESSAGE,
    onRetry: () => {},
  },
  decorators: [
    (Story) => (
      <div className="w-[460px] max-w-full">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof ErrorBubble>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};
