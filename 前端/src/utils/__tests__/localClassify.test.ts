import { describe, expect, it, vi } from 'vitest';
import { buildLocalDiagnosis, type LocalVerdict } from '../localClassify';

// 端侧 AI 依赖动态 import，用 vi.doMock + resetModules 隔离各用例的模型行为
describe('classifyImageLocal 端侧图像预筛', () => {
  it('模型可用时返回 top-1 类别与置信度', async () => {
    vi.resetModules();
    vi.doMock('@huggingface/transformers', () => ({
      pipeline: vi.fn().mockResolvedValue(
        vi.fn().mockResolvedValue([
          { label: '稻瘟病', score: 0.92 },
          { label: '其他', score: 0.08 },
        ]),
      ),
    }));
    const { classifyImageLocal } = await import('../localClassify');

    const verdict = await classifyImageLocal('data:image/jpeg;base64,xxx');
    expect(verdict).toEqual({ label: '稻瘟病', score: 0.92 });
  });

  it('模型加载失败时返回 null（不抛错、由调用方降级）', async () => {
    vi.resetModules();
    vi.doMock('@huggingface/transformers', () => ({
      pipeline: vi.fn().mockRejectedValue(new Error('model download failed')),
    }));
    const { classifyImageLocal } = await import('../localClassify');

    expect(await classifyImageLocal('data:image/jpeg;base64,xxx')).toBeNull();
  });

  it('无结果时返回 null', async () => {
    vi.resetModules();
    vi.doMock('@huggingface/transformers', () => ({
      pipeline: vi.fn().mockResolvedValue(vi.fn().mockResolvedValue([])),
    }));
    const { classifyImageLocal } = await import('../localClassify');

    expect(await classifyImageLocal('x')).toBeNull();
  });

  it('首次加载失败后再次调用会重试并恢复', async () => {
    vi.resetModules();
    const classify = vi.fn().mockResolvedValue([{ label: 'rice', score: 0.8 }]);
    const pipeline = vi
      .fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValue(classify);
    vi.doMock('@huggingface/transformers', () => ({ pipeline }));
    const { classifyImageLocal } = await import('../localClassify');

    expect(await classifyImageLocal('x')).toBeNull();
    expect(await classifyImageLocal('x')).toEqual({ label: 'rice', score: 0.8 });
    expect(pipeline).toHaveBeenCalledTimes(2);
  });
});

describe('buildLocalDiagnosis 端侧降级结论', () => {
  it('标记为待人工复核，并写明降级原因与免责声明', () => {
    const verdict: LocalVerdict = { label: 'rice', score: 0.73 };
    const result = buildLocalDiagnosis(verdict);

    expect(result.status).toBe('uncertain');
    expect(result.disease).toBe('本地模型初筛：rice');
    expect(result.confidence).toBeCloseTo(0.73);
    expect(result.severity).toBe('不确定');
    expect(result.evidence[0]).toContain('rice');
    expect(result.evidence[0]).toContain('73%');
    expect(result.uncertain_reason).toContain('本地模型');
    expect(result.model).toContain('端侧');
    expect(result.disclaimer).toContain('不替代');
  });
});
