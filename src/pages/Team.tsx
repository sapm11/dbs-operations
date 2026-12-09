import { Fragment, useCallback, useEffect, useRef, useState } from 'react';
import {
  api,
  type Member,
  type Message,
  type Priority,
  type Task,
  type TeamDetail,
  type User,
} from '../lib/api';
import { formatDue, fromLocalInput, sortTasks, timeAgo } from '../lib/format';
import { Avatar, CopyButton, Modal, Segmented, TaskRow } from '../components/ui';
import { STICKERS, StickerArt } from '../components/stickers';
import { shrinkImage } from '../lib/image';
import {
  IconChevronLeft,
  IconMic,
  IconPlus,
  IconSend,
  IconShield,
  IconStop,
  IconTrash,
  IconUsers,
  IconX,
} from '../components/icons';

type Tab = 'chat' | 'tasks' | 'members';

const MAX_CLIP_MS = 120000;

function chatClock(ts: number) {
  return new Date(ts).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });
}

function clock(seconds: number) {
  const safe = Math.max(0, Math.round(seconds));
  return `${Math.floor(safe / 60)}:${String(safe % 60).padStart(2, '0')}`;
}

function sameChatDay(a: number, b: number) {
  const first = new Date(a);
  const second = new Date(b);
  return (
    first.getFullYear() === second.getFullYear() &&
    first.getMonth() === second.getMonth() &&
    first.getDate() === second.getDate()
  );
}

function chatDayLabel(ts: number) {
  const now = new Date();
  const date = new Date(ts);
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfThat = new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
  const days = Math.round((startOfToday - startOfThat) / 86400000);
  if (days === 0) return 'Today';
  if (days === 1) return 'Yesterday';
  return date.toLocaleDateString([], {
    day: 'numeric',
    month: 'short',
    year: date.getFullYear() === now.getFullYear() ? undefined : 'numeric',
  });
}

/** Shows a sticker a member uploaded: the body is "img:<attachment id>:<size>". */
function StickerPhoto({ body }: { body: string }) {
  const [, id, rawSize] = body.split(':');
  const size = Math.min(280, Math.max(70, Number(rawSize) || 150));
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let alive = true;
    let objectUrl: string | null = null;
    api
      .attachmentBlob(id)
      .then((blob) => {
        if (!alive) return;
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
      })
      .catch(() => {
        if (alive) setFailed(true);
      });
    return () => {
      alive = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [id]);

  if (failed) return <span className="sticker-missing">Sticker unavailable</span>;
  if (!url) return <span className="wa-sticker-skeleton" style={{ width: size, height: size }} aria-hidden="true" />;
  return <img className="wa-sticker-photo" src={url} alt="Sticker" width={size} height={size} />;
}

/** Plays one stored voice note. The blob is fetched once per session. */
function VoiceNote({ id, durationMs }: { id: string; durationMs?: number | null }) {
  const [url, setUrl] = useState<string | null>(null);
  const [playing, setPlaying] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [total, setTotal] = useState<number | null>(durationMs ? durationMs / 1000 : null);
  const [failed, setFailed] = useState(false);
  const node = useRef<HTMLAudioElement | null>(null);

  useEffect(() => {
    let alive = true;
    let objectUrl: string | null = null;
    api
      .attachmentBlob(id)
      .then((blob) => {
        if (!alive) return;
        objectUrl = URL.createObjectURL(blob);
        setUrl(objectUrl);
      })
      .catch(() => {
        if (alive) setFailed(true);
      });
    return () => {
      alive = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [id]);

  const toggle = () => {
    const player = node.current;
    if (!player) return;
    if (player.paused) void player.play().catch(() => setFailed(true));
    else player.pause();
  };

  const shown = total ?? elapsed;

  return (
    <div className="voice-note">
      <button
        type="button"
        className="voice-play"
        onClick={toggle}
        disabled={!url}
        aria-label={playing ? 'Pause voice note' : 'Play voice note'}
      >
        {playing ? (
          <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <rect x="6" y="5" width="4" height="14" rx="1.4" />
            <rect x="14" y="5" width="4" height="14" rx="1.4" />
          </svg>
        ) : (
          <svg width="13" height="13" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d="M8 5.5v13l11-6.5z" />
          </svg>
        )}
      </button>
      <span className="voice-track" aria-hidden="true">
        <i style={{ width: `${total ? Math.min(100, (elapsed / total) * 100) : 0}%` }} />
      </span>
      <span className="voice-time">{failed ? 'Audio unavailable' : clock(shown)}</span>
      {url && (
        <audio
          ref={node}
          src={url}
          preload="metadata"
          onPlay={() => setPlaying(true)}
          onPause={() => setPlaying(false)}
          onEnded={() => {
            setPlaying(false);
            setElapsed(0);
          }}
          onTimeUpdate={(event) => setElapsed(event.currentTarget.currentTime)}
          onLoadedMetadata={(event) => {
            const value = event.currentTarget.duration;
            if (Number.isFinite(value) && value > 0) setTotal(value);
          }}
        />
      )}
    </div>
  );
}

export function TeamPage({
  id,
  user,
  onBack,
  notify,
  onOpenTask,
}: {
  id: string;
  user: User;
  onBack: () => void;
  notify: (message: string, tone?: 'default' | 'success' | 'error' | 'reminder', detail?: string) => void;
  onOpenTask: (task: Task) => void;
}) {
  const [data, setData] = useState<TeamDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>('chat');
  const [messages, setMessages] = useState<Message[]>([]);
  const [draft, setDraft] = useState('');
  const [sending, setSending] = useState(false);
  const [assignOpen, setAssignOpen] = useState(false);
  const [memberCode, setMemberCode] = useState('');
  const [memberBusy, setMemberBusy] = useState(false);
  const [trayOpen, setTrayOpen] = useState(false);
  const [upload, setUpload] = useState<{ file: File; url: string; gif: boolean } | null>(null);
  const [uploadSize, setUploadSize] = useState(150);
  const [uploadBusy, setUploadBusy] = useState(false);
  const [recording, setRecording] = useState(false);
  const [recSeconds, setRecSeconds] = useState(0);

  const stickerFile = useRef<HTMLInputElement>(null);

  const chatRef = useRef<HTMLDivElement>(null);
  const lastAt = useRef(0);
  const recorder = useRef<{ recorder: MediaRecorder; chunks: Blob[]; stream: MediaStream; startedAt: number; cancelled: boolean } | null>(null);
  const recTimer = useRef<number | null>(null);

  const load = useCallback(async () => {
    try {
      const detail = await api.group(id);
      setData(detail);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not load this team.');
    }
  }, [id]);

  useEffect(() => {
    setData(null);
    setMessages([]);
    lastAt.current = 0;
    void load();
  }, [id, load]);

  const pullMessages = useCallback(async () => {
    try {
      const res = await api.messages(id, lastAt.current);
      if (!res.messages.length) return;
      setMessages((prev) => {
        const seen = new Set(prev.map((message) => message.id));
        const merged = [...prev, ...res.messages.filter((message) => !seen.has(message.id))];
        return merged;
      });
      lastAt.current = Math.max(lastAt.current, ...res.messages.map((message) => message.createdAt));
    } catch {
      /* polling errors stay silent */
    }
  }, [id]);

  /* New messages arrive on a timer that slows down when the tab is hidden, so
     a chat left open in a background tab does not wake the CPU every 4s. */
  useEffect(() => {
    let alive = true;
    let timer = 0;

    const tick = async () => {
      if (!alive) return;
      const visible = document.visibilityState === 'visible';
      if (visible || tab === 'chat') await pullMessages();
      if (!alive) return;
      timer = window.setTimeout(tick, visible ? 4000 : 20000);
    };

    const onVisible = () => {
      if (document.visibilityState !== 'visible') return;
      window.clearTimeout(timer);
      void tick();
    };

    void tick();
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      alive = false;
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [pullMessages, tab]);

  useEffect(() => {
    if (tab !== 'chat') return;
    const node = chatRef.current;
    if (node) node.scrollTop = node.scrollHeight;
  }, [messages, tab]);

  useEffect(() => {
    return () => {
      if (recTimer.current) window.clearInterval(recTimer.current);
      recorder.current?.stream.getTracks().forEach((track) => track.stop());
    };
  }, []);

  const send = async (event: React.FormEvent) => {
    event.preventDefault();
    const body = draft.trim();
    if (!body) return;
    setSending(true);
    try {
      await api.sendMessage(id, body);
      setDraft('');
      await pullMessages();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Message did not send', 'error');
    } finally {
      setSending(false);
    }
  };

  const sendSticker = async (key: string) => {
    setTrayOpen(false);
    try {
      await api.sendSticker(id, key);
      await pullMessages();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'The sticker did not send', 'error');
    }
  };

  /* The preview URL is released when a different file is picked or the page closes. */
  useEffect(() => {
    if (!upload) return;
    return () => URL.revokeObjectURL(upload.url);
  }, [upload]);

  const pickStickerFile = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (!/^image\//.test(file.type)) {
      notify('Pick a photo or a GIF', 'error');
      return;
    }
    if (file.size > 12 * 1024 * 1024) {
      notify('That file is too large', 'error', 'Use a file smaller than 12 MB.');
      return;
    }
    setTrayOpen(true);
    setUploadSize(150);
    setUpload({ file, url: URL.createObjectURL(file), gif: file.type === 'image/gif' });
  };

  const sendUploadedSticker = async () => {
    if (!upload) return;
    setUploadBusy(true);
    try {
      const prepared = upload.gif ? upload.file : await shrinkImage(upload.file, 512);
      if (prepared.size > 500000) {
        throw new Error('That file is too large. Try a smaller photo or GIF.');
      }
      await api.sendStickerImage(id, prepared, uploadSize);
      setUpload(null);
      setTrayOpen(false);
      await pullMessages();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'The sticker did not send', 'error');
    } finally {
      setUploadBusy(false);
    }
  };

  const stopRecTimer = () => {
    if (recTimer.current) {
      window.clearInterval(recTimer.current);
      recTimer.current = null;
    }
  };

  function finishRecording(sendClip: boolean) {
    const active = recorder.current;
    if (!active) return;
    active.cancelled = !sendClip;
    if (active.recorder.state !== 'inactive') active.recorder.stop();
  }

  async function startRecording() {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      notify('This browser cannot record voice notes', 'error', 'Type the message instead.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const preferred = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'].find((type) => {
        try {
          return MediaRecorder.isTypeSupported(type);
        } catch {
          return false;
        }
      });
      const rec = new MediaRecorder(
        stream,
        preferred ? { mimeType: preferred, audioBitsPerSecond: 24000 } : undefined,
      );
      const chunks: Blob[] = [];
      rec.ondataavailable = (event) => {
        if (event.data.size) chunks.push(event.data);
      };
      rec.onstop = async () => {
        stream.getTracks().forEach((track) => track.stop());
        stopRecTimer();
        setRecording(false);
        setRecSeconds(0);
        const state = recorder.current;
        recorder.current = null;
        if (!state || state.cancelled) return;
        const blob = new Blob(chunks, { type: rec.mimeType || 'audio/webm' });
        const ms = Date.now() - state.startedAt;
        if (!blob.size || ms < 600) {
          notify('That recording was too short', 'error', 'Hold the mic and speak.');
          return;
        }
        if (blob.size > 700000) {
          notify('That voice note is too long', 'error', 'Keep it under about three minutes.');
          return;
        }
        try {
          await api.sendVoice(id, blob, ms);
          await pullMessages();
        } catch (err) {
          notify(err instanceof Error ? err.message : 'The voice note did not send', 'error');
        }
      };
      recorder.current = { recorder: rec, chunks, stream, startedAt: Date.now(), cancelled: false };
      rec.start();
      setRecording(true);
      setRecSeconds(0);
      stopRecTimer();
      recTimer.current = window.setInterval(() => {
        setRecSeconds((value) => {
          const next = value + 1;
          if (next * 1000 >= MAX_CLIP_MS) finishRecording(true);
          return next;
        });
      }, 1000);
    } catch (err) {
      const name = err instanceof DOMException ? err.name : '';
      notify(
        name === 'NotAllowedError' ? 'The microphone is blocked' : 'The microphone did not start',
        'error',
        'Allow the microphone for this site, or type the message.',
      );
    }
  }

  const toggleTask = async (task: Task) => {
    if (task.userId && task.userId !== user.id) {
      notify('Only the assignee can close this task', 'default', `${task.assigneeName || 'A teammate'} owns it.`);
      return;
    }
    const status = task.status === 'done' ? 'open' : 'done';
    try {
      await api.updateTask(task.id, { status });
      await load();
    } catch {
      notify('Could not update that task', 'error');
    }
  };

  const addMember = async () => {
    if (!memberCode.trim()) return;
    setMemberBusy(true);
    try {
      await api.addMember(id, memberCode.trim());
      setMemberCode('');
      await load();
      notify('Member added', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not add that operator', 'error');
    } finally {
      setMemberBusy(false);
    }
  };

  const setRole = async (member: Member, role: 'admin' | 'member') => {
    try {
      await api.setRole(id, member.id, role);
      await load();
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not change the role', 'error');
    }
  };

  const removeMember = async (member: Member) => {
    try {
      await api.removeMember(id, member.id);
      await load();
      notify(`${member.name} removed from the team`, 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not remove that member', 'error');
    }
  };

  if (error) {
    return (
      <div className="page">
        <button type="button" className="btn ghost back" onClick={onBack}>
          <IconChevronLeft size={16} /> Back to teams
        </button>
        <section className="card empty-card">
          <h2>Team unavailable</h2>
          <p className="muted">{error}</p>
        </section>
      </div>
    );
  }

  if (!data) {
    return (
      <div className="page">
        <div className="skeleton-block" />
        <div className="skeleton-block short" />
      </div>
    );
  }

  const { group, members, tasks } = data;
  const openTasks = tasks.filter((task) => task.status === 'open');
  const isAdmin = group.isAdmin;
  const isOwner = group.ownerId === user.id;

  return (
    <div className="page team-page">
      <button type="button" className="btn ghost sm back" onClick={onBack}>
        <IconChevronLeft size={16} /> Teams
      </button>

      <header className="team-head">
        <div className="team-head-id">
          <span className="team-avatar lg">{group.name.charAt(0).toUpperCase()}</span>
          <div>
            <h1>{group.name}</h1>
            <p className="muted small">
              {members.length} {members.length === 1 ? 'member' : 'members'} · {openTasks.length} open tasks
              {isAdmin ? ' · you are an admin' : ''}
            </p>
          </div>
        </div>
        <div className="head-actions">
          <span className="invite-pill">
            <span className="muted small">Invite</span>
            <code>{group.inviteCode}</code>
            <CopyButton value={group.inviteCode} label="Copy" small />
          </span>
          {isAdmin && (
            <button type="button" className="btn primary" onClick={() => setAssignOpen(true)}>
              <IconPlus size={16} /> Assign task
            </button>
          )}
        </div>
      </header>

      <div className="tabs" role="tablist" aria-label="Team views">
        {(['chat', 'tasks', 'members'] as Tab[]).map((item) => (
          <button
            key={item}
            type="button"
            role="tab"
            aria-selected={tab === item}
            className={`tab ${tab === item ? 'active' : ''}`}
            onClick={() => setTab(item)}
          >
            {item === 'chat' ? 'Chat' : item === 'tasks' ? `Tasks ${openTasks.length ? `(${openTasks.length})` : ''}` : 'Members'}
          </button>
        ))}
      </div>

      {tab === 'chat' && (
        <section className="chat-card wa-chat">
          <div className="chat-scroll wa-scroll" ref={chatRef}>
            {messages.length === 0 ? (
              <p className="empty-note">No messages yet. Say hello to the team.</p>
            ) : (
              messages.map((message, index) => {
                const previous = messages[index - 1];
                const grouped =
                  previous &&
                  previous.kind === message.kind &&
                  previous.user.id === message.user.id &&
                  message.createdAt - previous.createdAt < 4 * 60 * 1000 &&
                  sameChatDay(previous.createdAt, message.createdAt);
                const newDay = !previous || !sameChatDay(previous.createdAt, message.createdAt);
                const day = newDay ? (
                  <div className="wa-day">
                    <span>{chatDayLabel(message.createdAt)}</span>
                  </div>
                ) : null;
                if (message.kind === 'system' || message.kind === 'task') {
                  return (
                    <Fragment key={message.id}>
                      {day}
                      <div className="system-line">
                        <span>
                          <strong>{message.user.name}</strong> {message.body}
                        </span>
                        <span className="muted small">{timeAgo(message.createdAt)}</span>
                      </div>
                    </Fragment>
                  );
                }
                const mine = message.user.id === user.id;
                const sticker = message.kind === 'sticker';
                const voice = message.kind === 'voice';
                return (
                  <Fragment key={message.id}>
                    {day}
                    <div className={`wa-row ${mine ? 'out' : 'in'} ${grouped ? 'grouped' : ''}`}>
                      {!mine && (
                        <span className="wa-avatar">
                          {grouped ? null : <Avatar name={message.user.name} picture={message.user.picture} size={28} />}
                        </span>
                      )}
                      <div className={`wa-bubble ${sticker ? 'sticker' : ''}`} dir="auto">
                        {!mine && !grouped && <span className="wa-author">{message.user.name}</span>}
                        {sticker ? (
                          message.body.startsWith('img:') ? (
                            <StickerPhoto body={message.body} />
                          ) : (
                            <StickerArt id={message.body} className="wa-sticker" />
                          )
                        ) : voice ? (
                          <VoiceNote id={message.body} durationMs={message.durationMs} />
                        ) : (
                          <span className="wa-text">{message.body}</span>
                        )}
                        <span className="wa-meta">
                          {chatClock(message.createdAt)}
                          {mine && (
                            <span className="wa-tick" aria-label="Sent">
                              ✓✓
                            </span>
                          )}
                        </span>
                      </div>
                    </div>
                  </Fragment>
                );
              })
            )}
          </div>

          {trayOpen && (
            <div className="sticker-pop" role="dialog" aria-label="Stickers">
              <div className="sticker-head">
                <span>{upload ? 'Size your sticker' : 'Stickers'}</span>
                <button
                  type="button"
                  className="icon-btn tiny"
                  onClick={() => {
                    setUpload(null);
                    setTrayOpen(false);
                  }}
                  aria-label="Close stickers"
                >
                  <IconX size={14} />
                </button>
              </div>

              {upload ? (
                <div className="sticker-upload">
                  <div className="sticker-stage">
                    <img
                      src={upload.url}
                      alt="Sticker preview"
                      style={{
                        width: uploadSize,
                        height: uploadSize,
                        transform: `scale(${Math.min(1, 200 / uploadSize)})`,
                      }}
                    />
                  </div>
                  <label className="sticker-scale">
                    <span>Size</span>
                    <input
                      type="range"
                      min={70}
                      max={280}
                      step={10}
                      value={uploadSize}
                      onChange={(event) => setUploadSize(Number(event.target.value))}
                      aria-label="Sticker size"
                    />
                    <span className="muted small mono">{uploadSize}px</span>
                  </label>
                  <div className="sticker-upload-actions">
                    <button type="button" className="btn ghost sm" onClick={() => setUpload(null)} disabled={uploadBusy}>
                      Cancel
                    </button>
                    <button
                      type="button"
                      className="btn primary sm"
                      onClick={() => void sendUploadedSticker()}
                      disabled={uploadBusy}
                    >
                      {uploadBusy ? 'Sending…' : 'Send sticker'}
                    </button>
                  </div>
                </div>
              ) : (
                <>
                  <button type="button" className="sticker-add" onClick={() => stickerFile.current?.click()}>
                    <IconPlus size={15} /> Add your own photo or GIF
                  </button>
                  <div className="sticker-grid">
                    {STICKERS.map((sticker) => (
                      <button
                        key={sticker.key}
                        type="button"
                        className="sticker-choice"
                        onClick={() => void sendSticker(sticker.key)}
                        aria-label={`Send ${sticker.label} sticker`}
                        title={sticker.label}
                      >
                        <StickerArt id={sticker.key} />
                      </button>
                    ))}
                  </div>
                </>
              )}
            </div>
          )}

          <input
            ref={stickerFile}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            onChange={pickStickerFile}
            hidden
          />

          <form className="chat-composer wa-composer" onSubmit={send}>
            <button
              type="button"
              className="wa-tool"
              onClick={() => setTrayOpen((value) => !value)}
              aria-label="Send a sticker"
              aria-expanded={trayOpen}
            >
              <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true">
                <circle cx="12" cy="12" r="9" />
                <path d="M8.5 14.2a4.4 4.4 0 0 0 7 0" strokeLinecap="round" />
                <circle cx="9" cy="9.6" r="1.1" fill="currentColor" stroke="none" />
                <circle cx="15" cy="9.6" r="1.1" fill="currentColor" stroke="none" />
              </svg>
            </button>

            {recording ? (
              <>
                <div className="rec-bar">
                  <span className="dot" aria-hidden="true" />
                  <span>{clock(recSeconds)}</span>
                  <span className="muted small">Recording a voice note</span>
                </div>
                <button type="button" className="wa-tool" onClick={() => finishRecording(false)} aria-label="Cancel voice note">
                  <IconX size={18} />
                </button>
              </>
            ) : (
              <input
                className="input"
                dir="auto"
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                placeholder={`Message ${group.name}`}
                maxLength={2000}
                aria-label="Message"
              />
            )}

            <button
              type="button"
              className={`wa-tool ${recording ? 'recording' : ''}`}
              onClick={() => (recording ? finishRecording(true) : void startRecording())}
              aria-label={recording ? 'Stop and send the voice note' : 'Record a voice note'}
            >
              {recording ? <IconStop size={18} /> : <IconMic size={19} />}
            </button>

            <button
              type="submit"
              className="btn primary icon-only"
              disabled={sending || recording || !draft.trim()}
              aria-label="Send message"
            >
              <IconSend size={17} />
            </button>
          </form>
        </section>
      )}

      {tab === 'tasks' && (
        <section className="card">
          <div className="card-head">
            <h2>Team tasks</h2>
            <span className="muted small">Assigned work lands in each member's own list</span>
          </div>
          {tasks.length ? (
            <ul className="task-list roomy">
              {sortTasks(tasks).map((task) => (
                <TaskRow
                  key={task.id}
                  task={task}
                  now={Date.now()}
                  onToggle={toggleTask}
                  onOpen={task.userId === user.id ? onOpenTask : undefined}
                  showAssignee
                />
              ))}
            </ul>
          ) : (
            <div className="empty">
              <p className="empty-title">No team tasks yet</p>
              <p className="muted small">
                {isAdmin ? 'Assign the first task and it appears in every chosen member’s list.' : 'An admin has not assigned work yet.'}
              </p>
            </div>
          )}
        </section>
      )}

      {tab === 'members' && (
        <div className="two-col">
          <section className="card">
            <div className="card-head">
              <h2>
                <IconUsers size={16} /> Members
              </h2>
              <span className="muted small">{members.length}</span>
            </div>
            <ul className="member-list">
              {members.map((member) => (
                <li key={member.id} className="member-row">
                  <Avatar name={member.name} picture={member.picture} size={36} />
                  <div className="member-id">
                    <strong>
                      {member.name}
                      {member.id === user.id && <span className="muted small"> · you</span>}
                    </strong>
                    <span className="muted small mono">{member.profileCode}</span>
                  </div>
                  {member.role === 'admin' ? (
                    <span className="badge admin">
                      <IconShield size={12} /> Admin
                    </span>
                  ) : (
                    <span className="badge soft">Member</span>
                  )}
                  {isOwner && member.id !== group.ownerId && (
                    <div className="member-actions">
                      <button
                        type="button"
                        className="btn ghost sm"
                        onClick={() => setRole(member, member.role === 'admin' ? 'member' : 'admin')}
                      >
                        {member.role === 'admin' ? 'Make member' : 'Make admin'}
                      </button>
                      <button type="button" className="icon-btn danger" onClick={() => removeMember(member)} aria-label="Remove member">
                        <IconTrash size={15} />
                      </button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          </section>

          <section className="card">
            <div className="card-head">
              <h2>Add an operator</h2>
            </div>
            {isAdmin ? (
              <>
                <p className="muted small">
                  Every operator has a profile code in their profile page. Paste it here to add them straight to the
                  team.
                </p>
                <div className="inline-form">
                  <input
                    className="input mono"
                    value={memberCode}
                    onChange={(event) => setMemberCode(event.target.value.toUpperCase())}
                    placeholder="DBS-XXXXXX"
                    maxLength={20}
                    aria-label="Profile code"
                  />
                  <button type="button" className="btn secondary" onClick={addMember} disabled={memberBusy || !memberCode.trim()}>
                    {memberBusy ? 'Adding…' : 'Add'}
                  </button>
                </div>
                <div className="divider">
                  <span>or share the invite code</span>
                </div>
                <div className="invite-block">
                  <code>{group.inviteCode}</code>
                  <CopyButton value={group.inviteCode} label="Copy code" />
                </div>
              </>
            ) : (
              <p className="muted small">Only team admins can add members. Ask an admin to add you, or share the invite code above.</p>
            )}
          </section>
        </div>
      )}

      <AssignTaskModal
        open={assignOpen}
        members={members}
        currentUserId={user.id}
        onClose={() => setAssignOpen(false)}
        onSubmit={async (input) => {
          await api.assignTask(id, input);
          setAssignOpen(false);
          await load();
          notify('Task assigned', 'success', `Sent to ${input.assigneeIds.length} ${input.assigneeIds.length === 1 ? 'member' : 'members'}.`);
        }}
      />
    </div>
  );
}

function AssignTaskModal({
  open,
  members,
  currentUserId,
  onClose,
  onSubmit,
}: {
  open: boolean;
  members: Member[];
  currentUserId: string;
  onClose: () => void;
  onSubmit: (input: { title: string; dueAt: number | null; priority: Priority; assigneeIds: string[] }) => Promise<void>;
}) {
  const [title, setTitle] = useState('');
  const [due, setDue] = useState('');
  const [priority, setPriority] = useState<Priority>('normal');
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setTitle('');
    setDue('');
    setPriority('normal');
    setSelected(members.map((member) => member.id));
    setError(null);
    setBusy(false);
  }, [open, members]);

  const toggle = (id: string) => {
    setSelected((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]));
  };

  const submit = async () => {
    if (!title.trim()) {
      setError('Give the task a title.');
      return;
    }
    if (!selected.length) {
      setError('Choose at least one member.');
      return;
    }
    setBusy(true);
    try {
      await onSubmit({
        title: title.trim(),
        dueAt: fromLocalInput(due),
        priority,
        assigneeIds: selected,
      });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not assign that task.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      title="Assign a team task"
      subtitle="The task is copied into each selected member's own list."
      onClose={onClose}
      footer={
        <>
          <span className="spacer" />
          <button type="button" className="btn ghost" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="button" className="btn primary" onClick={submit} disabled={busy}>
            {busy ? 'Assigning…' : 'Assign task'}
          </button>
        </>
      }
    >
      <label className="field">
        <span className="label">Task</span>
        <input
          className="input"
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          placeholder="e.g. Submit the weekly stock count"
          autoFocus
          maxLength={200}
        />
      </label>
      <div className="field-row">
        <label className="field">
          <span className="label">Deadline</span>
          <input className="input" type="datetime-local" value={due} onChange={(event) => setDue(event.target.value)} />
        </label>
        <div className="field">
          <span className="label">Priority</span>
          <Segmented
            ariaLabel="Priority"
            value={priority}
            onChange={setPriority}
            options={[
              { value: 'low', label: 'Low' },
              { value: 'normal', label: 'Normal' },
              { value: 'high', label: 'High' },
            ]}
          />
        </div>
      </div>
      <div className="field">
        <span className="label">Assign to</span>
        <div className="assignees">
          {members.map((member) => (
            <label key={member.id} className={`assignee ${selected.includes(member.id) ? 'checked' : ''}`}>
              <input type="checkbox" checked={selected.includes(member.id)} onChange={() => toggle(member.id)} />
              <Avatar name={member.name} picture={member.picture} size={24} />
              <span>{member.name}{member.id === currentUserId ? ' (you)' : ''}</span>
            </label>
          ))}
        </div>
      </div>
      {error && <p className="inline-error">{error}</p>}
    </Modal>
  );
}
