import { useEffect, useRef, useState } from 'react';
import { api, type ParsedCapture, type Priority, type Task } from '../lib/api';
import { formatDue, fromLocalInput, toLocalInput } from '../lib/format';
import { IconCheck, IconMic, IconSparkles, IconStop } from '../components/icons';
import type { ToastTone } from '../components/ui';

type Phase = 'idle' | 'requesting' | 'listening' | 'working' | 'review' | 'saving' | 'done';

interface Draft extends ParsedCapture {
  title: string;
  priority: Priority;
  dueAt: number | null;
  notes: string | null;
}

const SpeechRecognitionCtor: any =
  typeof window !== 'undefined'
    ? (window as unknown as { SpeechRecognition?: unknown; webkitSpeechRecognition?: unknown }).SpeechRecognition ||
      (window as unknown as { webkitSpeechRecognition?: unknown }).webkitSpeechRecognition
    : null;

const PRIORITIES: { value: Priority; label: string }[] = [
  { value: 'low', label: 'Low' },
  { value: 'normal', label: 'Normal' },
  { value: 'high', label: 'High' },
];

type MicLang = 'ar-IQ' | 'en-US';

const LANGS: { value: MicLang; label: string; hint: string }[] = [
  { value: 'ar-IQ', label: 'عراقي', hint: 'احچي عادي — “ذكرني أشتري خبز باچر الساعة ٥ العصر”' },
  { value: 'en-US', label: 'English', hint: '' },
];

function storedLang(): MicLang {
  try {
    return localStorage.getItem('dbs.lang') === 'en-US' ? 'en-US' : 'ar-IQ';
  } catch {
    return 'ar-IQ';
  }
}

export function VoiceCapture({
  onCreated,
  onRemoved,
  notify,
  aiAvailable = false,
}: {
  onCreated: (task: Task) => void;
  onRemoved: (id: string) => void;
  notify: (message: string, tone?: ToastTone, detail?: string) => void;
  aiAvailable?: boolean;
}) {
  const [phase, setPhase] = useState<Phase>('idle');
  const [transcript, setTranscript] = useState('');
  const [seconds, setSeconds] = useState(0);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [result, setResult] = useState<Task | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [micBlocked, setMicBlocked] = useState(false);
  const [typed, setTyped] = useState('');
  const [lang, setLang] = useState<MicLang>(storedLang);

  function pickLang(next: MicLang) {
    setLang(next);
    try {
      localStorage.setItem('dbs.lang', next);
    } catch {
      /* storage can be blocked */
    }
  }

  const recognitionRef = useRef<any>(null);
  const mediaRef = useRef<{ recorder: MediaRecorder; chunks: Blob[]; stream: MediaStream } | null>(null);
  const transcriptRef = useRef('');
  const timerRef = useRef<number | null>(null);
  const mountedRef = useRef(true);

  const framed = typeof window !== 'undefined' && window.self !== window.top;

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      stopTimer();
      recognitionRef.current?.abort?.();
      if (mediaRef.current && mediaRef.current.recorder.state !== 'inactive') mediaRef.current.recorder.stop();
      mediaRef.current?.stream.getTracks().forEach((track) => track.stop());
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function stopTimer() {
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
  }

  function startTimer() {
    stopTimer();
    setSeconds(0);
    timerRef.current = window.setInterval(() => {
      setSeconds((value) => {
        const next = value + 1;
        if (next >= 90) stop();
        return next;
      });
    }, 1000);
  }

  /** Reads the sentence (AI or local rules) and shows it for confirmation. */
  async function analyse(text: string) {
    const clean = text.trim();
    if (!clean) {
      setError('I did not catch a task. Try again, or type it below.');
      setPhase('idle');
      return;
    }
    setPhase('working');
    setError(null);
    try {
      const res = await api.parseCapture(clean);
      if (!mountedRef.current) return;
      setTranscript(clean);
      setDraft({
        title: res.parsed.title,
        notes: res.parsed.notes,
        dueAt: res.parsed.dueAt,
        priority: res.parsed.priority,
        engine: res.parsed.engine,
        aiError: res.parsed.aiError ?? null,
      });
      setPhase('review');
    } catch (err) {
      if (!mountedRef.current) return;
      setError(err instanceof Error ? err.message : 'Could not read that task. Try again, or type it below.');
      setPhase('idle');
    }
  }

  async function save() {
    if (!draft) return;
    const title = draft.title.trim();
    if (!title) {
      setError('Give the task a name first.');
      return;
    }
    setPhase('saving');
    setError(null);
    try {
      const res = await api.createTask({
        title,
        notes: draft.notes,
        dueAt: draft.dueAt,
        priority: draft.priority,
        source: 'voice',
      });
      if (!mountedRef.current) return;
      setResult(res.task);
      setDraft(null);
      setPhase('done');
      onCreated(res.task);
    } catch (err) {
      if (!mountedRef.current) return;
      setError(err instanceof Error ? err.message : 'Could not add that task.');
      setPhase('review');
    }
  }

  function finishSpeech() {
    stopTimer();
    const text = transcriptRef.current.trim();
    if (!text) {
      setError('I could not hear a task. Check your microphone, or type it below.');
      setPhase('idle');
      return;
    }
    void analyse(text);
  }

  function startSpeech() {
    const rec = new SpeechRecognitionCtor();
    rec.lang = lang;
    rec.continuous = true;
    rec.maxAlternatives = 1;
    rec.interimResults = true;
    let finalText = '';
    rec.onresult = (event: any) => {
      let interim = '';
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const item = event.results[i];
        if (item.isFinal) finalText += `${item[0].transcript} `;
        else interim += item[0].transcript;
      }
      transcriptRef.current = `${finalText}${interim}`.trim();
      setTranscript(transcriptRef.current);
    };
    rec.onerror = (event: any) => {
      const code = event?.error;
      if (code === 'aborted' || code === 'no-speech') return;
      stopTimer();
      recognitionRef.current = null;
      setPhase('idle');
      if (code === 'not-allowed' || code === 'service-not-allowed' || code === 'audio-capture') {
        setMicBlocked(true);
        setError(
          framed
            ? 'The browser blocks speech capture inside this embedded preview. Open DBS Operations in its own tab, then tap the mic again.'
            : 'Speech capture is blocked. Allow the microphone for this site, or type the task below — it is read the same way.',
        );
      } else if (code === 'language-not-supported') {
        setError('This browser cannot transcribe Iraqi Arabic. Switch the language to English, or type the task below.');
      } else if (code === 'network') {
        setError('The speech service could not be reached. Type the task below instead.');
      } else {
        setError('The microphone stopped. Tap the mic to try again, or type the task below.');
      }
    };
    rec.onend = () => {
      if (recognitionRef.current) {
        recognitionRef.current = null;
        finishSpeech();
      }
    };
    recognitionRef.current = rec;
    transcriptRef.current = '';
    setTranscript('');
    setError(null);
    setSeconds(0);
    try {
      rec.start();
      startTimer();
      setPhase('listening');
    } catch {
      recognitionRef.current = null;
      void startRecording(null);
    }
  }

  async function startRecording(preset: MediaStream | null) {
    try {
      const stream = preset || (await navigator.mediaDevices.getUserMedia({ audio: true }));
      const recorder = new MediaRecorder(stream);
      const chunks: Blob[] = [];
      recorder.ondataavailable = (event) => {
        if (event.data.size) chunks.push(event.data);
      };
      recorder.onstop = async () => {
        stream.getTracks().forEach((track) => track.stop());
        mediaRef.current = null;
        stopTimer();
        const blob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' });
        if (!blob.size) {
          setError('The recording was empty. Try again.');
          setPhase('idle');
          return;
        }
        setPhase('working');
        try {
          const { text } = await api.transcribe(blob, lang);
          await analyse(text);
        } catch (err) {
          if (!mountedRef.current) return;
          setError(err instanceof Error ? err.message : 'Could not transcribe that recording. Type the task below.');
          setPhase('idle');
        }
      };
      mediaRef.current = { recorder, chunks, stream };
      recorder.start();
      setError(null);
      setMicBlocked(false);
      startTimer();
      setPhase('listening');
    } catch {
      setMicBlocked(true);
      setError('This browser would not give me the microphone. Type the task below — it is read the same way.');
      setPhase('idle');
    }
  }

  /** Asks for the microphone itself so the browser shows its permission prompt. */
  async function openMicrophone(): Promise<MediaStream | null> {
    if (!navigator.mediaDevices?.getUserMedia) {
      setMicBlocked(true);
      setError('This browser cannot reach a microphone. Type the task below — it is read the same way.');
      return null;
    }
    try {
      return await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (err) {
      const name = err instanceof DOMException ? err.name : '';
      setMicBlocked(true);
      if (name === 'NotAllowedError' || name === 'SecurityError') {
        setError(
          framed
            ? 'Microphones are blocked inside this embedded preview. Open DBS Operations in its own tab, allow the microphone once, and the mic will work.'
            : 'Microphone access is blocked. Allow the microphone for this site (the padlock in the address bar), then tap the mic again.',
        );
      } else if (name === 'NotFoundError' || name === 'OverconstrainedError') {
        setError('No microphone was found on this device. Type the task below instead.');
      } else if (name === 'NotReadableError') {
        setError('The microphone is busy in another app. Close it and tap the mic again.');
      } else {
        setError('The microphone did not start. Type the task below — it is read the same way.');
      }
      return null;
    }
  }

  async function start() {
    setError(null);
    setResult(null);
    setDraft(null);
    setTranscript('');
    transcriptRef.current = '';
    setTyped('');
    setPhase('requesting');
    const stream = await openMicrophone();
    if (!mountedRef.current) return;
    if (!stream) {
      setPhase('idle');
      return;
    }
    setMicBlocked(false);
    if (SpeechRecognitionCtor) {
      stream.getTracks().forEach((track) => track.stop());
      startSpeech();
    } else {
      void startRecording(stream);
    }
  }

  function stop() {
    stopTimer();
    if (recognitionRef.current) {
      try {
        recognitionRef.current.stop();
      } catch {
        recognitionRef.current = null;
        finishSpeech();
      }
      return;
    }
    if (mediaRef.current && mediaRef.current.recorder.state !== 'inactive') {
      mediaRef.current.recorder.stop();
      return;
    }
    setPhase('idle');
  }

  function reset() {
    setPhase('idle');
    setResult(null);
    setDraft(null);
    setTranscript('');
    setSeconds(0);
    setError(null);
  }

  async function undo() {
    if (!result) return;
    try {
      await api.deleteTask(result.id);
      onRemoved(result.id);
      notify('Task removed', 'success');
      reset();
    } catch {
      notify('Could not remove that task', 'error');
    }
  }

  const listening = phase === 'listening';
  const requesting = phase === 'requesting';
  const busy = phase === 'working' || phase === 'saving' || requesting;

  const langHint = lang === 'ar-IQ' ? LANGS[0].hint : '';

  const micLabel = listening
    ? 'Tap to stop'
    : requesting
      ? 'Allow mic…'
      : phase === 'working'
        ? 'Reading…'
        : phase === 'saving'
          ? 'Saving…'
          : phase === 'review'
            ? 'Check it'
            : phase === 'done'
              ? 'Saved'
              : 'Tap to speak';

  let body: React.ReactNode;
  if (phase === 'review' && draft) {
    body = (
      <>
        <h2 className="capture-title">Here is what I read</h2>
        <p className="capture-sub muted">
          {draft.engine === 'ai' ? 'Checked by the OpenAI reader — ' : 'Read from what you said — '}
          confirm the task and its deadline before it joins your list.
        </p>
        {lang === 'ar-IQ' && (
          <p className="capture-sub muted arabic-hint" dir="rtl">
            راجع المهمة والموعد قبل ما تنضاف للستة.
          </p>
        )}
        <div className="capture-review">
          <label className="field">
            <span className="label">Task</span>
            <input
              className="input"
              value={draft.title}
              onChange={(event) => setDraft({ ...draft, title: event.target.value })}
              maxLength={200}
              dir="auto"
              autoFocus
            />
          </label>
          <div className="capture-review-row">
            <label className="field">
              <span className="label">Deadline</span>
              <input
                type="datetime-local"
                className="input"
                value={toLocalInput(draft.dueAt)}
                onChange={(event) => setDraft({ ...draft, dueAt: fromLocalInput(event.target.value) })}
              />
            </label>
            <label className="field">
              <span className="label">Priority</span>
              <select
                className="input"
                value={draft.priority}
                onChange={(event) => setDraft({ ...draft, priority: event.target.value as Priority })}
              >
                {PRIORITIES.map((item) => (
                  <option key={item.value} value={item.value}>
                    {item.label}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <p className="muted small">
            {draft.dueAt ? `Due ${formatDue(draft.dueAt)}` : 'No deadline found in that sentence — set one above if it matters.'}
          </p>
          {draft.engine !== 'ai' && (
            <p className="muted small">
              {draft.aiError === 'credits'
                ? 'OpenAI has no credits left on this key, so the built-in Arabic reader handled it.'
                : draft.aiError === 'auth'
                  ? 'OpenAI rejected the API key, so the built-in Arabic reader handled it.'
                  : draft.aiError
                    ? 'OpenAI did not answer, so the built-in Arabic reader handled it.'
                    : !aiAvailable
                      ? 'The OpenAI reader is not connected here, so the built-in Arabic reader handled it.'
                      : null}
            </p>
          )}
          {error && <p className="inline-error">{error}</p>}
          <div className="capture-actions">
            <button type="button" className="btn primary" onClick={() => void save()}>
              <IconCheck size={16} /> Add to list
            </button>
            <button type="button" className="btn ghost" onClick={reset}>
              Cancel
            </button>
          </div>
        </div>
      </>
    );
  } else if (phase === 'done' && result) {
    body = (
      <>
        <h2 className="capture-title">Added to your list</h2>
        <p className="capture-sub">
          <strong>{result.title}</strong>
          <span className="muted"> · {formatDue(result.dueAt)}</span>
        </p>
        <div className="capture-actions">
          <button type="button" className="btn ghost sm" onClick={reset}>
            Add another
          </button>
          <button type="button" className="btn ghost sm" onClick={() => void undo()}>
            Undo
          </button>
        </div>
      </>
    );
  } else if (listening || requesting) {
    body = (
      <>
        <h2 className="capture-title">{requesting ? 'Waiting for the microphone…' : `Listening… ${seconds}s`}</h2>
        <p className="capture-sub muted">
          {requesting ? 'Allow the microphone in the prompt to start speaking.' : transcript || 'Tell me the task and when it is due.'}
        </p>
        <div className="wave" aria-hidden="true">
          {[0, 1, 2, 3, 4, 5, 6, 7, 8].map((i) => (
            <span key={i} style={{ animationDelay: `${i * 0.08}s` }} />
          ))}
        </div>
      </>
    );
  } else if (busy) {
    body = (
      <>
        <h2 className="capture-title">Understanding your task…</h2>
        <p className="capture-sub muted">Reading the task title and its deadline.</p>
        <div className="wave quiet" aria-hidden="true">
          {[0, 1, 2, 3, 4, 5, 6, 7, 8].map((i) => (
            <span key={i} style={{ animationDelay: `${i * 0.08}s` }} />
          ))}
        </div>
      </>
    );
  } else {
    body = (
      <>
        <h2 className="capture-title">Say it once. It lands in your list.</h2>
        <p className="capture-sub muted">
          {lang === 'ar-IQ'
            ? 'دوس على المايك واحچي عادي — “ذكرني أشتري خبز باچر الساعة ٥ العصر”. راح أقرأ المهمة والموعد وأوريك قبل ما تنضاف.'
            : 'Tap the mic and speak naturally — “Call the supplier tomorrow at 9, it is urgent”. I read the task, the deadline and the priority first, then you confirm.'}
        </p>
        {langHint && (
          <p className="capture-sub muted small" dir="rtl">
            {langHint}
          </p>
        )}
        {error && <p className="inline-error">{error}</p>}
        {micBlocked && framed && (
          <button
            type="button"
            className="btn ghost sm"
            onClick={() => window.open(window.location.href, '_blank', 'noopener,noreferrer')}
          >
            Open in a new tab
          </button>
        )}
      </>
    );
  }

  return (
    <section className="capture">
      <div className="capture-main">
        <div className="capture-text">
          <div className="capture-head">
            <p className="eyebrow">
              <IconSparkles size={14} /> Voice capture
            </p>
            <div className="lang-switch" role="group" aria-label="Speaking language">
              {LANGS.map((item) => (
                <button
                  key={item.value}
                  type="button"
                  className={lang === item.value ? 'active' : ''}
                  onClick={() => pickLang(item.value)}
                  aria-pressed={lang === item.value}
                  disabled={listening || busy}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>
          {body}
        </div>
        <div className="capture-action">
          <button
            type="button"
            className={`mic ${listening ? 'rec' : ''}`}
            onClick={listening ? stop : busy ? undefined : () => void start()}
            disabled={busy}
            aria-label={listening ? 'Stop recording' : 'Start recording'}
          >
            {listening ? <IconStop size={26} /> : <IconMic size={30} />}
          </button>
          <span className="mic-label">{micLabel}</span>
        </div>
      </div>

      {(phase === 'idle' || listening || phase === 'working') && (
        <form
          className="capture-type"
          onSubmit={(event) => {
            event.preventDefault();
            if (!typed.trim()) return;
            void analyse(typed);
          }}
        >
          <input
            className="input"
            dir="auto"
            placeholder={
              lang === 'ar-IQ'
                ? 'أو اكتبها: “أشتري خبز باچر الساعة ٥ العصر”'
                : 'Or type it: “Send the invoice to finance on Friday at noon”'
            }
            value={typed}
            onChange={(event) => setTyped(event.target.value)}
            disabled={busy || listening}
            aria-label="Type a task"
          />
          <button type="submit" className="btn secondary" disabled={busy || listening || !typed.trim()}>
            <IconCheck size={16} /> Read it
          </button>
        </form>
      )}
    </section>
  );
}
