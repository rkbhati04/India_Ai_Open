import { useEffect, useRef, useState } from 'react';
import { Mic, Square, Volume2 } from 'lucide-react';

type Recognition = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  start(): void;
  abort(): void;
  onend(): void;
  onerror(): void;
  onresult(event: { results: { transcript: string }[][] }): void;
};
type SpeechWindow = Window & {
  SpeechRecognition?: new () => Recognition;
  webkitSpeechRecognition?: new () => Recognition;
};

export function Dictate({ disabled, onText, onError }: {
  disabled: boolean; onText(text: string, previous: string): void; onError(message: string): void;
}) {
  const active = useRef<Recognition | null>(null);
  const [listening, setListening] = useState(false);
  const consent = useRef(false);
  function stop() {
    const current = active.current;
    active.current = null;
    current?.abort();
  }
  useEffect(() => () => stop(), []);
  useEffect(() => {
    if (disabled) { stop(); setListening(false); }
  }, [disabled]);
  function toggle() {
    if (active.current) { stop(); setListening(false); return; }
    const browser = window as SpeechWindow;
    const Speech = browser.SpeechRecognition ?? browser.webkitSpeechRecognition;
    if (!Speech) return onError('Voice input is unavailable in this browser. Please type your message.');
    if (!consent.current && !window.confirm('Your browser may send audio to its speech provider. Start dictation? Review the text before sending.')) return;
    consent.current = true;
    const recognition = new Speech();
    active.current = recognition;
    recognition.lang = 'en-IN';
    recognition.continuous = false;
    recognition.interimResults = true;
    let previous = '';
    recognition.onresult = event => {
      if (active.current !== recognition) return;
      // Each event contains the session's current results, including revisions.
      const text = Array.from(event.results, result => result[0]?.transcript.trim())
        .filter(Boolean).join(' ').slice(0, 1500);
      if (text === previous) return;
      onText(text, previous);
      previous = text;
    };
    recognition.onend = () => {
      if (active.current !== recognition) return;
      active.current = null;
      setListening(false);
    };
    recognition.onerror = () => {
      if (active.current === recognition) onError('Voice input failed. Check microphone access or type your message.');
      recognition.onend();
    };
    try { onError(''); setListening(true); recognition.start(); }
    catch { recognition.onerror(); }
  }
  return <button type="button" className="dictate" disabled={disabled} onClick={toggle}
    aria-label={listening ? 'Stop listening' : 'Dictate message'} aria-pressed={listening}>
    {listening ? <Square /> : <Mic />}
  </button>;
}

export function ReadReply({ text }: { text: string }) {
  const [playing, setPlaying] = useState(false);
  const [available, setAvailable] = useState(false);
  useEffect(() => {
    setAvailable('speechSynthesis' in window && 'SpeechSynthesisUtterance' in window);
    return () => window.speechSynthesis?.cancel();
  }, []);
  if (!available) return null;
  return <button type="button" className="link" aria-label={playing ? 'Stop reading' : 'Read reply aloud'}
    onClick={() => {
      speechSynthesis.cancel();
      if (playing) { setPlaying(false); return; }
      const speech = new SpeechSynthesisUtterance(text);
      speech.lang = 'en-IN';
      speech.onend = speech.onerror = () => setPlaying(false);
      setPlaying(true);
      speechSynthesis.speak(speech);
    }}>{playing ? <Square size={16} /> : <Volume2 size={16} />}</button>;
}
