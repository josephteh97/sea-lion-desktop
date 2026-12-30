import { Mic, MicOff, Square, Volume2 } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { api } from '../bridge.ts';
import { attempt, get, set, toast, useApp } from '../state.ts';

const MAX_SECONDS = 300;

export function DictateButton() {
  const ready = useApp((s) => !!s.settings?.voiceUrl);
  const [state, setState] = useState<'idle' | 'recording' | 'working'>('idle');
  const recorder = useRef<MediaRecorder | null>(null);
  useEffect(() => () => recorder.current?.stream.getTracks().forEach((track) => track.stop()), []);

  async function start(): Promise<void> {
    if (!ready) {
      toast('Dictation needs a transcription service. Add one under Voice in Settings.');
      return set({ dialog: 'settings' });
    }
    if (!navigator.mediaDevices) throw new Error('Browsers allow the microphone only on HTTPS or localhost.');
    const stream = await navigator.mediaDevices.getUserMedia({ audio: true }).catch(() => {
      throw new Error('The microphone is not available. Check that one is connected and allowed.');
    });
    const recording = new MediaRecorder(stream);
    const chunks: Blob[] = [];
    recording.ondataavailable = (event) => chunks.push(event.data);
    const limit = setTimeout(() => recording.state === 'recording' && recording.stop(), MAX_SECONDS * 1000);
    recording.onstop = () => {
      clearTimeout(limit);
      stream.getTracks().forEach((track) => track.stop());
      setState('working');
      void attempt(finish(new Blob(chunks, { type: recording.mimeType }))).finally(() => setState('idle'));
    };
    recorder.current = recording;
    recording.start();
    setState('recording');
  }

  async function finish(audio: Blob): Promise<void> {
    const bytes = new Uint8Array(await audio.arrayBuffer());
    let binary = '';
    for (let i = 0; i < bytes.length; i += 32_768) binary += String.fromCharCode(...bytes.subarray(i, i + 32_768));
    const text = await api.transcribe(btoa(binary), audio.type);
    if (!text) return toast('No speech was recognised.');
    const { draft } = get();
    set({ draft: draft && !/\s$/.test(draft) ? `${draft} ${text}` : draft + text });
  }

  const label = state === 'recording' ? 'Stop dictating' : state === 'working' ? 'Transcribing' : 'Dictate';
  return (
    <button
      className="icon" title={label} aria-label={label} aria-pressed={state === 'recording'} disabled={state === 'working'}
      onClick={() => (state === 'recording' ? recorder.current?.stop() : void attempt(start()))}
    >
      {state === 'recording' ? <Square size={14} fill="currentColor" /> : state === 'working' ? <MicOff size={16} /> : <Mic size={16} />}
    </button>
  );
}

/** Drops what makes no sense out loud. */
const speakable = (markdown: string) =>
  markdown.replace(/```[\s\S]*?(```|$)/g, ' ').replace(/`([^`]*)`/g, '$1').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/^[#>\-*|\s]+/gm, '').replace(/[*_|]/g, '');

/** A rough guess, so that Thai text is not read by an English voice. */
function languageOf(text: string): string | undefined {
  const scripts: [RegExp, string][] = [
    [/[\u0e00-\u0e7f]/g, 'th'], [/[\u1000-\u109f]/g, 'my'], [/[\u0b80-\u0bff]/g, 'ta'], [/[\u4e00-\u9fff]/g, 'zh'], [/[ăơưđạảấầẩậắằẵặẹẻẽếềểễệỉịọỏốồổỗộớờởỡợụủứừửữựỳỵỷỹ]/gi, 'vi'],
  ];
  return scripts.find(([script]) => (text.match(script)?.length ?? 0) > text.length * 0.05)?.[1];
}

export function ReadAloudButton({ text }: { text: string }) {
  const [speaking, setSpeaking] = useState(false);
  useEffect(() => () => { if (speaking) speechSynthesis.cancel(); }, [speaking]);
  const toggle = () => {
    speechSynthesis.cancel();
    if (speaking) return setSpeaking(false);
    const voices = speechSynthesis.getVoices();
    const utterance = new SpeechSynthesisUtterance(speakable(text));
    const language = languageOf(utterance.text);
    const voice = language && voices.find((v) => v.lang.toLowerCase().startsWith(language));
    if (language && voices.length && !voice) return toast('No voice for this language is installed on this system.');
    if (voice) utterance.voice = voice;
    utterance.onend = utterance.onerror = () => setSpeaking(false);
    speechSynthesis.speak(utterance);
    setSpeaking(true);
  };
  const label = speaking ? 'Stop reading' : 'Read aloud';
  return <button className="icon" title={label} aria-label={label} aria-pressed={speaking} onClick={toggle}>{speaking ? <Square size={14} /> : <Volume2 size={14} />}</button>;
}
