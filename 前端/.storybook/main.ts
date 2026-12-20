import type { StorybookConfig } from '@storybook/react-vite';

// Storybook 配置：
// - 复用根目录 vite.config.ts（React + Tailwind v4 + ECharts 分包）；
// - 故事文件与组件同目录，按 *.stories.tsx 自动发现；
// - public 作为静态目录，故事里的 hero 图等资源与正式应用保持同一条路径。
const config: StorybookConfig = {
  stories: ['../src/**/*.stories.@(ts|tsx)'],
  addons: ['@storybook/addon-essentials'],
  framework: {
    name: '@storybook/react-vite',
    options: {},
  },
  staticDirs: ['../public'],
  docs: {
    autodocs: 'tag',
  },
  core: {
    disableTelemetry: true,
  },
};

export default config;
