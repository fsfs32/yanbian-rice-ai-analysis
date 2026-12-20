import type { Meta, StoryObj } from '@storybook/react';
import type { DiagnosisResult } from '../../types';
import DiagnoseResultCard from '../DiagnoseResultCard';

// 两种状态：云端视觉模型初筛命中 / 云端不可用时端侧模型降级出的「待复核」结论
const CONFIRMED: DiagnosisResult = {
  status: 'ok',
  disease: '稻瘟病（叶瘟）',
  confidence: 0.86,
  severity: '中',
  evidence: ['叶片可见梭形病斑，中央灰白、边缘褐色', '病斑周围出现黄色晕圈'],
  advice: [
    '及时清除病株残体，减少初侵染源。',
    '发病初期选用登记用于水稻稻瘟病的药剂，按标签剂量喷施。',
    '控制氮肥用量，浅水勤灌，避免田间郁闭。',
  ],
  knowledge_source: '《延边水稻病虫害防治手册》稻瘟病条目',
  model: 'qwen3-vl-plus',
  disclaimer: 'AI 初筛仅供初步参考，不替代农技人员诊断。',
};

const LOCAL_FALLBACK: DiagnosisResult = {
  status: 'uncertain',
  disease: '本地模型初筛：rice',
  confidence: 0.41,
  severity: '不确定',
  evidence: ['端侧模型（浏览器本地推理）给出最高相似类别「rice」，置信度 41%'],
  advice: [
    '端侧模型是通用图像分类，非水稻病虫害专用模型，结果仅作参考。建议配置云端视觉模型 Key 后重试。',
  ],
  knowledge_source: '',
  uncertain_reason: '云端视觉模型不可用，已用浏览器端本地模型降级预筛',
  model: '端侧 Transformers.js',
  disclaimer: '端侧预筛仅供初步参考，不替代农技人员诊断。',
};

const meta = {
  title: '拍照识别/DiagnoseResultCard',
  component: DiagnoseResultCard,
  tags: ['autodocs'],
  args: {
    result: CONFIRMED,
    onAgain: () => {},
    onAsk: () => {},
  },
  decorators: [
    (Story) => (
      <div className="w-[340px] max-w-full">
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof DiagnoseResultCard>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Confirmed: Story = {};

export const LocalFallback: Story = {
  name: '端侧预筛降级（待复核）',
  args: { result: LOCAL_FALLBACK },
};
