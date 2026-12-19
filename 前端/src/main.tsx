// 应用入口：挂载根组件并引入全局样式
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import App from './App';
import './styles/globals.css';

// 服务端状态统一交给 TanStack Query：缓存、失效、去重、后台刷新都在这里配。
// 窗口聚焦不自动重拉（地图看板数据量稳定，且会打断用户正在看的年份）。
const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      refetchOnWindowFocus: false,
      retry: false, // 重试由 api 层的退避重试负责，避免双重重试
    },
  },
});

const rootElement = document.getElementById('root');
if (!rootElement) throw new Error('找不到 #root 挂载节点');

createRoot(rootElement).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <App />
    </QueryClientProvider>
  </StrictMode>,
);
