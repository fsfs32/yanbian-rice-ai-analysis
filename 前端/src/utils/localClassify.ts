// 端侧 AI：用 Transformers.js 在浏览器本地做图像分类，作为云端视觉模型不可用时的降级预筛。
//
// 设计要点：
// - 懒加载：只有真正调用时才动态 import，避免把模型运行时（几 MB）打进首屏主包；
// - 可降级：模型下载失败 / 浏览器不支持 / 推理异常时返回 null，绝不阻塞主流程；
// - 可替换：默认用 transformers.js 官方示例的通用视觉模型（能稳定加载），
//   需要「水稻病虫害专用模型」时在 .env 里配置 VITE_LOCAL_MODEL 即可切换，无需改调用方。
import type { DiagnosisResult } from '../types';

export interface LocalVerdict {
  label: string;
  score: number;
}

const LOCAL_MODEL =
  (import.meta.env.VITE_LOCAL_MODEL as string | undefined) || 'Xenova/vit-base-patch16-224';

type ClassifyFn = (url: string) => Promise<Array<{ label: string; score: number }>>;

let loadPromise: Promise<ClassifyFn | null> | null = null;

function loadClassifier(): Promise<ClassifyFn | null> {
  if (loadPromise === null) {
    loadPromise = import('@huggingface/transformers')
      .then(async ({ pipeline }) => {
        const pipe = await pipeline('image-classification', LOCAL_MODEL, { dtype: 'q8' });
        return (url: string) => pipe(url) as Promise<Array<{ label: string; score: number }>>;
      })
      .catch(() => {
        // 失败后清空缓存：网络恢复 / 换模型后再次调用可以重试，而不是永久拿到 null
        loadPromise = null;
        return null;
      });
  }
  return loadPromise;
}

/** 把端侧模型的 top-1 结果转成一张「待人工复核」的诊断卡片，明确标注不是确诊 */
export function buildLocalDiagnosis(local: LocalVerdict): DiagnosisResult {
  const pct = Math.round(local.score * 100);
  return {
    status: 'uncertain',
    disease: `本地模型初筛：${local.label}`,
    confidence: local.score,
    severity: '不确定',
    evidence: [
      `端侧模型（浏览器本地推理，${LOCAL_MODEL}）给出最高相似类别「${local.label}」，置信度 ${pct}%`,
    ],
    advice: [
      '端侧模型是通用图像分类，非水稻病虫害专用模型，结果仅作参考。建议配置云端视觉模型 Key 后重试。',
    ],
    knowledge_source: '',
    uncertain_reason: '云端视觉模型不可用，已用浏览器端本地模型降级预筛',
    model: '端侧 Transformers.js',
    disclaimer: '端侧预筛仅供初步参考，不替代农技人员诊断。',
  };
}

/** 本地图像分类预筛；任何失败都返回 null（由调用方走云端或提示）。 */
export async function classifyImageLocal(imageUrl: string): Promise<LocalVerdict | null> {
  try {
    const classify = await loadClassifier();
    if (!classify) return null;
    const results = await classify(imageUrl);
    const top = results?.[0];
    if (!top) return null;
    return { label: String(top.label), score: Number(top.score) };
  } catch {
    return null;
  }
}
