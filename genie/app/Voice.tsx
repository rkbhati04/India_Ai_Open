import { useEffect, useRef, useState } from 'react';
import { Mic, Square, Volume2 } from 'lucide-react';

const dishes = new Set('dosa idli paneer biryani samosa paratha poha khichdi sambar tikka uttapam dhokla rasmalai chole bhature'.split(' '));
type Alternative = { transcript: string; confidence?: number };
type SpeechResult = ArrayLike<Alternative> & { isFinal?: boolean };

// Offer a reviewable rewrite only for a bare price request. Never drop a
// dish name, dietary restriction, quantity or time limit from a longer draft.
export function budgetSuggestion(text: string) {
  const match = text.trim().match(/^(?:so just|suggest|show me|find|recommend) (under|below|within) (?:₹\s*)?([1-9]\d{0,5}) (?:uses|this is|dishes|dish)[.?!]*$/i);
  if (!match || !/^(?:so just)\b|\b(?:uses|this is)[.?!]*$/i.test(text.trim())) return;
  return 'Suggest dishes ' + match[1].toLowerCase() + ' ₹' + match[2];
}

// Compare only actual recognition hypotheses. Never trade a different price,
// quantity, negation or instruction for a stronger food vocabulary match.
function heard(result: SpeechResult) {
  const best = result[0];
  const text = best?.transcript.trim() ?? '';
  if (!text || result.isFinal === false) return text;
  const words = text.toLowerCase().split(/\s+/);
  const budget = budgetSuggestion(text)?.toLowerCase().replace('₹', '');
  for (const candidate of Array.from(result).slice(1)) {
    if (best.confidence && candidate.confidence && best.confidence - candidate.confidence > 0.15) continue;
    const other = candidate.transcript.trim().toLowerCase().split(/\s+/);
    const normalized = other.join(' ').replace(/[.?!]+$/, '').replace(/₹\s*/, '')
      .replace(/^suggest (under|below|within) (\d+) dishes$/, 'suggest dishes $1 $2');
    if (budget && normalized === budget) {
      return candidate.transcript.trim();
    }
    if (other.length !== words.length) continue;
    const i = words.findIndex((word, j) => word !== other[j]);
    if (i < 0 || !dishes.has(other[i]) || dishes.has(words[i]) ||
        words[i].length !== other[i].length || !/^[a-z]+$/.test(words[i]) ||
        words.some((word, j) => j !== i && word !== other[j])) continue;
    if ([...words[i]].filter((letter, j) => letter !== other[i][j]).length === 1) {
      return candidate.transcript.trim();
    }
  }
  return text;
}

type Recognition = {
  lang: string;
  processLocally?: boolean;
  maxAlternatives: number;
  phrases?: unknown[];
  continuous: boolean;
  interimResults: boolean;
  start(): void;
  abort(): void;
  onend(): void;
  onerror(event?: { error: string }): void;
  onresult(event: { results: ArrayLike<SpeechResult> }): void;
};
type Engine = {
  new (): Recognition;
  available?(options: { langs: string[]; processLocally: boolean }): Promise<string>;
  install?(options: { langs: string[] }): Promise<boolean>;
};
type SpeechWindow = Window & {
  SpeechRecognition?: Engine;
  webkitSpeechRecognition?: Engine;
  SpeechRecognitionPhrase?: new (phrase: string, boost: number) => unknown;
};

function engine() {
  const browser = window as SpeechWindow;
  return browser.SpeechRecognition ?? browser.webkitSpeechRecognition;
}

export function useSpeechPack() {
  const [status, setStatus] = useState('');
  useEffect(() => {
    const Speech = engine();
    if (!Speech?.available || !Speech.install) return;
    let active = true;
    Speech.available({ langs: ['en-IN'], processLocally: true })
      .then(value => { if (active) setStatus(value); }).catch(() => {});
    return () => { active = false; };
  }, []);
  const [reason, setReason] = useState('');
  async function install() {
    setStatus('installing');
    try {
      const Speech = engine();
      if (await Speech?.install?.({ langs: ['en-IN'] })) {
        setStatus('available');
        return;
      }
      setReason('Your browser did not finish installing the pack.');
    } catch (error) {
      setReason(error instanceof DOMException && error.name === 'NotAllowedError'
        ? 'Your browser blocked the download.' : 'The speech pack download failed.');
    }
    setStatus('failed');
  }
  return {
    local: status === 'available',
    control: status && status !== 'unavailable' ? <div role="status">
      <strong>Indian English dictation</strong>
      {status === 'available' ? <p>On-device speech recognition is ready.</p>
        : status === 'installing' || status === 'downloading' ? <p>Downloading speech pack...</p>
        : <>
          <p>{status === 'failed' && reason + ' '}The pack is optional. You can still use the microphone with browser speech processing after consent.</p>
          <button type="button" className="link" onClick={install}>
            {status === 'failed' ? 'Retry speech pack download' : 'Download Indian English for offline dictation'}
          </button>
        </>}
    </div> : null,
  };
}

export function Dictate({ disabled, local, onText, onError }: {
  disabled: boolean; local: boolean; onText(text: string, previous: string): void; onError(message: string): void;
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
    const Speech = engine();
    if (!Speech) return onError('Voice input is unavailable in this browser. Please type your message.');
    if (!local && !consent.current && !window.confirm('Your browser may send audio to its speech provider. Start dictation? Review the text before sending.')) return;
    if (!local) consent.current = true;
    // Chrome's remote engine rejects speech hints even when the API exists.
    listen(Speech, local || !Speech.available ? browser.SpeechRecognitionPhrase : undefined);
  }
  function listen(Speech: new () => Recognition, Phrase?: SpeechWindow['SpeechRecognitionPhrase']) {
    const recognition = new Speech();
    active.current = recognition;
    if (local) recognition.processLocally = true;
    recognition.lang = 'en-IN';
    recognition.maxAlternatives = 5;
    if (Phrase && 'phrases' in recognition) {
      try {
        recognition.phrases = [...dishes, 'masala dosa', 'plain dosa', 'paneer tikka', 'gulab jamun',
          'suggest', 'dishes', 'suggest dishes', 'show me dishes', 'under', 'rupees']
          .map(name => new Phrase(name, 3));
      } catch { /* Some speech engines expose the API without supporting hints. */ }
    }
    recognition.continuous = false;
    recognition.interimResults = true;
    let previous = '';
    recognition.onresult = event => {
      if (active.current !== recognition) return;
      // Each event contains the session's current results, including revisions.
      const text = Array.from(event.results, heard)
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
    recognition.onerror = event => {
      if (active.current === recognition && Phrase && !previous && event?.error === 'phrases-not-supported') {
        listen(Speech);
        return;
      }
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
