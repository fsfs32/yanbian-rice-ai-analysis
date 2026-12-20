import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { diagnoseImage } from '../../api/diagnoseApi';
import type { DiagnosisResult } from '../../types';
import { compressImage } from '../../utils/compressImage';
import { classifyImageLocal } from '../../utils/localClassify';
import PhotoDiagnose from '../PhotoDiagnose';

vi.mock('../../api/diagnoseApi', () => ({ diagnoseImage: vi.fn() }));
vi.mock('../../utils/compressImage', () => ({ compressImage: vi.fn() }));
vi.mock('../../utils/localClassify', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../utils/localClassify')>();
  return { ...actual, classifyImageLocal: vi.fn() };
});

const diagnoseMock = vi.mocked(diagnoseImage);
const compressMock = vi.mocked(compressImage);
const classifyMock = vi.mocked(classifyImageLocal);

const CLOUD_RESULT: DiagnosisResult = {
  status: 'ok',
  disease: '稻瘟病（叶瘟）',
  confidence: 0.86,
  severity: '中',
  evidence: ['叶片可见梭形病斑'],
  advice: ['及时清除病株残体。'],
  knowledge_source: '知识库',
  model: 'qwen3-vl-plus',
  disclaimer: 'AI 初筛仅供初步参考。',
};

async function pickFile(container: HTMLElement) {
  const inputs = container.querySelectorAll('input[type="file"]');
  // 第一个是摄像头 capture，第二个是相册选择
  fireEvent.change(inputs[1], {
    target: { files: [new File(['rice'], 'rice.jpg', { type: 'image/jpeg' })] },
  });
  return screen.findByRole('button', { name: /开始识别/ });
}

beforeEach(() => {
  diagnoseMock.mockReset();
  compressMock.mockReset();
  classifyMock.mockReset();
  compressMock.mockResolvedValue({
    blob: new Blob(['x'], { type: 'image/jpeg' }),
    width: 64,
    height: 64,
  });
  URL.createObjectURL = vi.fn(() => 'blob:preview');
  URL.revokeObjectURL = vi.fn();
});

describe('PhotoDiagnose 拍照识别', () => {
  it('云端识别成功时直接展示结论，不触发端侧模型', async () => {
    diagnoseMock.mockResolvedValue({ ok: true, data: CLOUD_RESULT });
    const { container } = render(<PhotoDiagnose onClose={vi.fn()} onAsk={vi.fn()} />);

    fireEvent.click(await pickFile(container));

    expect(await screen.findByText('稻瘟病（叶瘟）')).toBeInTheDocument();
    expect(classifyMock).not.toHaveBeenCalled();
    expect(screen.getByText('初筛命中')).toBeInTheDocument();
  });

  it('云端不可用时降级到端侧模型预筛，并标注需人工复核', async () => {
    diagnoseMock.mockResolvedValue({ ok: false, message: '视觉模型未配置' });
    classifyMock.mockResolvedValue({ label: 'rice', score: 0.73 });
    const onAsk = vi.fn();
    const { container } = render(<PhotoDiagnose onClose={vi.fn()} onAsk={onAsk} />);

    fireEvent.click(await pickFile(container));

    expect(await screen.findByText('本地模型初筛：rice')).toBeInTheDocument();
    expect(classifyMock).toHaveBeenCalledWith('blob:preview');
    expect(screen.getByText('需人工复核')).toBeInTheDocument();
    expect(screen.getByText(/云端视觉模型不可用/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: '继续问 AI' }));
    expect(onAsk).toHaveBeenCalledWith(expect.stringContaining('没能确定'));
  });

  it('端侧模型也不可用时回到错误提示', async () => {
    diagnoseMock.mockResolvedValue({ ok: false, message: '视觉模型未配置' });
    classifyMock.mockResolvedValue(null);
    const { container } = render(<PhotoDiagnose onClose={vi.fn()} onAsk={vi.fn()} />);

    fireEvent.click(await pickFile(container));

    await waitFor(() => {
      expect(screen.getByText('视觉模型未配置')).toBeInTheDocument();
    });
    expect(screen.getByRole('button', { name: '重试' })).toBeInTheDocument();
  });
});
