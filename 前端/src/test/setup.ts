import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';

// vitest 未开 globals 时 RTL 不会自动 cleanup，这里手动挂上
afterEach(() => {
  cleanup();
});
