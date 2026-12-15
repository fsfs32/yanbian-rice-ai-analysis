import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HttpError, NetworkError } from '../../utils/normalizeError';
import { fetchRegions } from '../regions';

describe('regions 请求层退避重试', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('网络错误后按退避重试，最终成功', async () => {
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new TypeError('Failed to fetch'))
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ year: 2025, cities: [] }),
      });
    vi.stubGlobal('fetch', fetchMock);

    const promise = fetchRegions(2025);
    await vi.advanceTimersByTimeAsync(400);
    await expect(promise).resolves.toEqual({ year: 2025, cities: [] });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('HTTP 4xx 不重试，直接抛出 HttpError', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ ok: false, status: 400 });
    vi.stubGlobal('fetch', fetchMock);

    await expect(fetchRegions(2025)).rejects.toBeInstanceOf(HttpError);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('全部尝试失败后抛出网络错误', async () => {
    const fetchMock = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'));
    vi.stubGlobal('fetch', fetchMock);

    // 先挂断言再推进定时器，避免 promise 在无人处理时 reject
    const expectation = expect(fetchRegions(2025)).rejects.toBeInstanceOf(NetworkError);
    // 2 次退避：300ms + 600ms
    await vi.advanceTimersByTimeAsync(1500);
    await expectation;
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});
