// 应用根组件：一张图为主体（地图 + 指标 + 排名），右侧 AI 问答作为辅助解读
// 数据流仍是单向：组件 → useChat / api → 后端 → 组件 props，对话逻辑一行未改
import { useState } from 'react';
import { ErrorBoundary } from './components/ErrorBoundary';
import TopBar from './components/TopBar';
import AssistantRail from './components/AssistantRail';
import Dashboard from './components/dashboard/Dashboard';
import { useChat } from './hooks/useChat';

export default function App() {
  const {
    messages,
    status,
    isLoading,
    dataset,
    latencyMs,
    usage,
    clearDataset,
    sendQuestion,
    stop,
    retry,
    reset,
    ingestCsv,
  } = useChat();

  // 窄屏下对话栏是抽屉；桌面端常驻，不依赖这个状态
  const [chatOpen, setChatOpen] = useState(false);
  // 桌面端可收起对话栏，把宽度让给地图
  const [railCollapsed, setRailCollapsed] = useState(false);

  return (
    <ErrorBoundary>
      <div className="flex h-screen flex-col bg-canvas">
        <TopBar onNewChat={reset} latencyMs={latencyMs} usage={usage} />
        <div className="flex min-h-0 flex-1">
          <Dashboard onAsk={sendQuestion} onOpenChat={() => setChatOpen(true)} />
          <AssistantRail
            open={chatOpen}
            collapsed={railCollapsed}
            onToggleCollapse={() => setRailCollapsed((value) => !value)}
            onClose={() => setChatOpen(false)}
            messages={messages}
            status={status}
            isLoading={isLoading}
            dataset={dataset}
            onSend={sendQuestion}
            onStop={stop}
            onRetry={retry}
            onIngest={ingestCsv}
            onClearDataset={clearDataset}
          />
        </div>
      </div>
    </ErrorBoundary>
  );
}
