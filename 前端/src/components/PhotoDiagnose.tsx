// 右侧 AI 栏里的「拍照识别病虫害」：浏览器压缩 → 后端视觉初筛 → 知识库防治建议
import { useEffect, useRef, useState, type ChangeEvent } from 'react';
import {
  Camera,
  ImagePlus,
  Loader2,
  ScanLine,
  ShieldAlert,
  Sparkles,
  X,
} from 'lucide-react';
import { diagnoseImage } from '../api/diagnoseApi';
import DiagnoseResultCard from './DiagnoseResultCard';
import { compressImage } from '../utils/compressImage';
import { buildLocalDiagnosis, classifyImageLocal } from '../utils/localClassify';
import type { DiagnosisResult, SendQuestion } from '../types';

interface PhotoDiagnoseProps {
  onClose: () => void;
  onAsk: SendQuestion;
}

// local：云端视觉模型不可用，正在用浏览器端模型初筛（首次需下载模型，耗时更长）
type Phase = 'pick' | 'preview' | 'loading' | 'local' | 'result' | 'error';

const PICK_ERROR: Record<string, string> = {
  NOT_IMAGE: '请选择一张图片',
  TOO_LARGE: '图片超过 20MB，请换一张',
  UNSUPPORTED: '浏览器无法读取该格式，请换 JPG / PNG 图片',
  ENCODE: '图片处理失败，请重试',
};

const CAMERA_ERROR: Record<string, string> = {
  NotAllowedError: '摄像头权限被拒绝，请点击地址栏的相机图标允许后重试',
  PermissionDeniedError: '摄像头权限被拒绝，请点击地址栏的相机图标允许后重试',
  NotFoundError: '没有检测到摄像头，请改用相册上传',
  DevicesNotFoundError: '没有检测到摄像头，请改用相册上传',
  NotReadableError: '摄像头被其他程序占用，请关闭后重试',
  TrackStartError: '摄像头被其他程序占用，请关闭后重试',
  OverconstrainedError: '摄像头不支持所需分辨率，请改用相册上传',
  SecurityError: '当前页面无法访问摄像头，请用 HTTPS 或 localhost 打开',
};

export default function PhotoDiagnose({ onClose, onAsk }: PhotoDiagnoseProps) {
  const [phase, setPhase] = useState<Phase>('pick');
  const [preview, setPreview] = useState<string | null>(null);
  const [blob, setBlob] = useState<Blob | null>(null);
  const [result, setResult] = useState<DiagnosisResult | null>(null);
  const [error, setError] = useState('');
  const [cameraOn, setCameraOn] = useState(false);
  const [cameraError, setCameraError] = useState('');

  const cameraRef = useRef<HTMLInputElement>(null);
  const albumRef = useRef<HTMLInputElement>(null);
  const previewUrlRef = useRef<string | null>(null);
  const requestRef = useRef<AbortController | null>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);

  useEffect(
    () => () => {
      if (previewUrlRef.current) URL.revokeObjectURL(previewUrlRef.current);
      requestRef.current?.abort();
      streamRef.current?.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    },
    [],
  );

  useEffect(() => {
    const video = videoRef.current;
    if (!cameraOn || !video || !streamRef.current) return;
    video.srcObject = streamRef.current;
    void video.play().catch(() => {});
  }, [cameraOn]);

  const revokePreview = () => {
    if (!previewUrlRef.current) return;
    URL.revokeObjectURL(previewUrlRef.current);
    previewUrlRef.current = null;
  };

  const stopCamera = () => {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    setCameraOn(false);
  };

  const ingestFile = async (file: File) => {
    setError('');
    try {
      const compressed = await compressImage(file);
      revokePreview();
      const url = URL.createObjectURL(compressed.blob);
      previewUrlRef.current = url;
      setPreview(url);
      setBlob(compressed.blob);
      setResult(null);
      setPhase('preview');
    } catch (err) {
      const code = err instanceof Error ? err.message : '';
      revokePreview();
      setPreview(null);
      setBlob(null);
      setError(PICK_ERROR[code] ?? '图片处理失败，请重试');
      setPhase('error');
    }
  };

  const handleFile = (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    void ingestFile(file);
  };

  const openCamera = async () => {
    if (streamRef.current) return;
    setCameraError('');

    const coarsePointer = window.matchMedia?.('(pointer: coarse)').matches ?? false;
    if (coarsePointer || !navigator.mediaDevices?.getUserMedia) {
      cameraRef.current?.click();
      return;
    }
    if (!window.isSecureContext) {
      setCameraError('当前地址不是 HTTPS，浏览器禁止调用摄像头，已改用系统拍照上传');
      cameraRef.current?.click();
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: 'environment',
          width: { ideal: 1920 },
          height: { ideal: 1080 },
        },
        audio: false,
      });
      streamRef.current = stream;
      setCameraOn(true);
    } catch (err) {
      const name = err instanceof DOMException ? err.name : '';
      setCameraError(CAMERA_ERROR[name] ?? '无法打开摄像头，请检查浏览器权限，或改用相册上传');
    }
  };

  const takePhoto = () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth) {
      setCameraError('摄像头尚未就绪，请稍候再试');
      return;
    }
    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const context = canvas.getContext('2d');
    if (!context) {
      setCameraError('拍摄失败，请重试');
      return;
    }
    context.drawImage(video, 0, 0);
    canvas.toBlob(
      (captured) => {
        if (!captured) {
          setCameraError('拍摄失败，请重试');
          return;
        }
        stopCamera();
        void ingestFile(new File([captured], 'camera.jpg', { type: 'image/jpeg' }));
      },
      'image/jpeg',
      0.9,
    );
  };

  const startDiagnose = async () => {
    if (!blob || phase === 'loading' || phase === 'local') return;
    setError('');
    setPhase('loading');
    const controller = new AbortController();
    requestRef.current = controller;

    const outcome = await diagnoseImage(blob, controller.signal);
    if (controller.signal.aborted) return;
    requestRef.current = null;

    if (outcome.ok) {
      setResult(outcome.data);
      setPhase('result');
    } else if (preview) {
      // 云端视觉模型不可用（未配 Key / 网络失败）时，降级到浏览器端本地模型预筛
      setPhase('local');
      const local = await classifyImageLocal(preview);
      if (local) {
        setResult(buildLocalDiagnosis(local));
        setPhase('result');
      } else {
        setError(outcome.message);
        setPhase('error');
      }
    } else {
      setError(outcome.message);
      setPhase('error');
    }
  };

  const cancelDiagnose = () => {
    requestRef.current?.abort();
    requestRef.current = null;
    setPhase('preview');
  };

  const chooseAnother = () => {
    requestRef.current?.abort();
    requestRef.current = null;
    stopCamera();
    setCameraError('');
    revokePreview();
    setPreview(null);
    setBlob(null);
    setResult(null);
    setError('');
    setPhase('pick');
  };

  const closePanel = () => {
    stopCamera();
    onClose();
  };

  const askAI = () => {
    if (!result) return;
    if (result.status !== 'ok') {
      onAsk(
        '我拍了一张水稻照片，AI 初筛没能确定是什么病。请告诉我还需要观察哪些症状、怎么拍清楚，以及什么时候应该找农技站。',
      );
      return;
    }
    const confidence = Math.round(result.confidence * 100);
    onAsk(
      `我拍了一张水稻照片，AI 初筛为「${result.disease}」（置信度 ${confidence}%），请告诉我怎么防治、是否需要马上打药。`,
    );
  };

  return (
    <section
      id="photo-diagnose-panel"
      aria-label="拍照识别病虫害"
      className="max-h-[68vh] shrink-0 overflow-y-auto border-b border-border bg-canvas px-4 py-3"
    >
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-1.5">
          <ScanLine size={15} className="text-text-muted" aria-hidden="true" />
          <span className="text-[13px] font-medium text-text-primary">拍照识别病虫害</span>
          <span className="rounded-full bg-primary-soft px-1.5 py-0.5 text-[10px] text-text-muted">
            多模态
          </span>
        </div>
        <button
          type="button"
          onClick={closePanel}
          aria-label="关闭拍照识别"
          className="rounded-[6px] p-1 text-text-muted transition-colors duration-150 hover:bg-soft hover:text-text-primary"
        >
          <X size={15} aria-hidden="true" />
        </button>
      </div>

      {phase === 'pick' && (
        <>
          {cameraOn ? (
            <div className="mt-2">
              <video
                ref={videoRef}
                autoPlay
                playsInline
                muted
                className="max-h-44 w-full rounded-[8px] border border-border bg-black object-contain"
              />
              <div className="mt-2 flex gap-2">
                <button
                  type="button"
                  onClick={stopCamera}
                  className="rounded-[8px] border border-border px-3 py-1.5 text-[12px] text-text-body transition-colors duration-150 hover:bg-soft"
                >
                  取消
                </button>
                <button
                  type="button"
                  onClick={takePhoto}
                  className="flex flex-1 items-center justify-center gap-1.5 rounded-[8px] bg-primary px-3 py-1.5 text-[12px] text-white transition-colors duration-150 hover:bg-primary-hover"
                >
                  <Camera size={14} aria-hidden="true" />
                  拍摄
                </button>
              </div>
            </div>
          ) : (
            <>
              <p className="mt-2 text-[12px] leading-relaxed text-text-muted">
                拍一张稻叶、稻穗或虫体的清晰近照。视觉模型先做初筛，再从知识库给出防治要点。
              </p>
              <div className="mt-2.5 grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={openCamera}
                  className="flex items-center justify-center gap-1.5 rounded-[8px] border border-border px-2.5 py-2 text-[12.5px] text-text-body transition-colors duration-150 hover:bg-soft hover:text-text-primary"
                >
                  <Camera size={15} aria-hidden="true" />
                  拍照
                </button>
                <button
                  type="button"
                  onClick={() => albumRef.current?.click()}
                  className="flex items-center justify-center gap-1.5 rounded-[8px] border border-border px-2.5 py-2 text-[12.5px] text-text-body transition-colors duration-150 hover:bg-soft hover:text-text-primary"
                >
                  <ImagePlus size={15} aria-hidden="true" />
                  从相册选择
                </button>
              </div>
              {cameraError && (
                <p role="alert" className="mt-2 text-[11px] leading-relaxed text-danger">
                  {cameraError}
                </p>
              )}
              <p className="mt-2 text-[10.5px] leading-relaxed text-text-faint">
                首次拍照会请求摄像头权限；图片只用于本次识别，不在服务器保存。AI 初筛不替代农技人员诊断。
              </p>
            </>
          )}
          <input
            ref={cameraRef}
            type="file"
            accept="image/*"
            capture="environment"
            className="hidden"
            onChange={handleFile}
            aria-hidden="true"
            tabIndex={-1}
          />
          <input
            ref={albumRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={handleFile}
            aria-hidden="true"
            tabIndex={-1}
          />
        </>
      )}

      {preview && (
        <img
          src={preview}
          alt="待识别的照片预览"
          className="mt-2 max-h-44 w-full rounded-[8px] border border-border bg-soft object-contain"
        />
      )}

      {phase === 'preview' && (
        <div className="mt-2 flex gap-2">
          <button
            type="button"
            onClick={chooseAnother}
            className="rounded-[8px] border border-border px-3 py-1.5 text-[12px] text-text-body transition-colors duration-150 hover:bg-soft"
          >
            换一张
          </button>
          <button
            type="button"
            onClick={startDiagnose}
            className="flex flex-1 items-center justify-center gap-1.5 rounded-[8px] bg-primary px-3 py-1.5 text-[12px] text-white transition-colors duration-150 hover:bg-primary-hover"
          >
            <Sparkles size={14} aria-hidden="true" />
            开始识别
          </button>
        </div>
      )}

      {(phase === 'loading' || phase === 'local') && (
        <div className="mt-2">
          <div
            role="status"
            className="flex items-center gap-2 rounded-[8px] bg-soft px-3 py-2.5 text-[12px] text-text-body"
          >
            <Loader2 size={15} className="animate-spin" aria-hidden="true" />
            {phase === 'loading'
              ? '正在识别…通常需要 5—15 秒'
              : '云端识别不可用，正在用浏览器端模型初筛（首次需下载模型，可能较慢）'}
          </div>
          {phase === 'loading' && (
            <button
              type="button"
              onClick={cancelDiagnose}
              className="mt-2 text-[11.5px] text-text-muted underline-offset-2 hover:text-text-primary hover:underline"
            >
              取消识别
            </button>
          )}
        </div>
      )}

      {phase === 'error' && (
        <div role="alert" className="mt-2 rounded-[8px] border border-border bg-soft px-3 py-2.5">
          <p className="flex items-start gap-1.5 text-[12px] leading-relaxed text-danger">
            <ShieldAlert size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
            {error}
          </p>
          <div className="mt-2 flex gap-2">
            <button
              type="button"
              onClick={chooseAnother}
              className="rounded-[6px] border border-border px-2.5 py-1 text-[11.5px] text-text-body hover:bg-canvas"
            >
              换一张
            </button>
            {blob && (
              <button
                type="button"
                onClick={startDiagnose}
                className="rounded-[6px] bg-primary px-2.5 py-1 text-[11.5px] text-white hover:bg-primary-hover"
              >
                重试
              </button>
            )}
          </div>
        </div>
      )}

      {phase === 'result' && result && (
        <DiagnoseResultCard result={result} onAgain={chooseAnother} onAsk={askAI} />
      )}
    </section>

  );
}
