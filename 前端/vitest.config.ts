import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

// 测试专用配置：组件测试需要 DOM 环境（jsdom）；构建配置仍在 vite.config.ts
export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'jsdom',
    setupFiles: ['./src/test/setup.ts'],
    include: ['src/**/*.test.{ts,tsx}'],
  },
});
