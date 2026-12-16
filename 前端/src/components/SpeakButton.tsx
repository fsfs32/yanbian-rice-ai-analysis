// 朗读按钮（展示组件）：用浏览器原生语音合成朗读 AI 回答
// 不支持该能力的浏览器直接不渲染；朗读中再点一下即停止
import { useEffect, useRef, useState } from 'react';
import { Square, Volume2 } from 'lucide-react';

interface SpeakButtonProps {
  text: string;
}

export default function SpeakButton({ text }: SpeakButtonProps) {
  const [speaking, setSpeaking] = useState(false);
  const [supported] = useState(
    () => typeof window !== 'undefined' && 'speechSynthesis' in window,
  );
  const utteranceRef = useRef<SpeechSynthesisUtterance | null>(null);

  useEffect(() => {
    // 组件卸载时停止朗读，避免残留语音
    return () => window.speechSynthesis?.cancel();
  }, []);

  if (!supported) return null;

  const toggle = () => {
    const synth = window.speechSynthesis;
    if (speaking) {
      synth.cancel();
      setSpeaking(false);
      return;
    }
    synth.cancel(); // 先停掉可能残留的上一条
    const utterance = new SpeechSynthesisUtterance(text);
    utterance.lang = 'zh-CN';
    utterance.rate = 1.0;
    utterance.onend = () => setSpeaking(false);
    utterance.onerror = () => setSpeaking(false);
    utteranceRef.current = utterance;
    synth.speak(utterance);
    setSpeaking(true);
  };

  return (
    <button
      type="button"
      onClick={toggle}
      aria-label={speaking ? '停止朗读' : '朗读回答'}
      aria-pressed={speaking}
      title={speaking ? '停止朗读' : '朗读回答'}
      className="flex h-7 w-7 items-center justify-center rounded-md text-text-faint transition-colors duration-150 hover:bg-primary-soft hover:text-text-primary"
    >
      {speaking ? (
        <Square size={14} aria-hidden="true" />
      ) : (
        <Volume2 size={14} aria-hidden="true" />
      )}
    </button>
  );
}
