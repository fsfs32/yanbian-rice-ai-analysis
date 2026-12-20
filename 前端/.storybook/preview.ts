import type { Preview } from '@storybook/react';
import '../src/styles/globals.css';

// 全局预览参数：引入与正式应用相同的全局样式（Tailwind Token），
// 让组件在 Storybook 里的颜色 / 圆角 / 字体与线上一致。
const preview: Preview = {
  parameters: {
    layout: 'padded',
    controls: {
      matchers: {
        color: /(background|color)$/i,
        date: /Date$/i,
      },
    },
    options: {
      storySort: {
        order: ['对话', '拍照识别', '展示组件'],
      },
    },
  },
};

export default preview;
