export type Priority = 'low' | 'normal' | 'high';
export type TaskStatus = 'open' | 'done';
export type TaskSource = 'manual' | 'voice' | 'team';
export type ThemePref = 'light' | 'dark' | 'system';

export interface User {
  id: string;
  name: string;
  email: string | null;
  picture: string | null;
  profileCode: string;
  theme: ThemePref;
  isDemo: boolean;
  createdAt: number;
}

export interface Task {
  id: string;
  title: string;
  notes: string | null;
  dueAt: number | null;
  priority: Priority;
  status: TaskStatus;
  source: TaskSource;
  groupId: string | null;
  groupName: string | null;
  createdBy: string | null;
  userId: string;
  createdAt: number;
  completedAt: number | null;
  assigneeName?: string | null;
  assigneeCode?: string | null;
}

export interface Group {
  id: string;
  name: string;
  inviteCode: string;
  ownerId: string;
  role: 'admin' | 'member';
  memberCount: number;
  openTasks?: number;
  createdAt: number;
}

export interface Member {
  id: string;
  name: string;
  email: string | null;
  picture: string | null;
  profileCode: string;
  role: 'admin' | 'member';
  joinedAt: number;
}

export interface TeamDetail {
  group: Group & { isAdmin: boolean };
  members: Member[];
  tasks: Task[];
}

export type MessageKind = 'chat' | 'system' | 'task' | 'sticker' | 'voice';

export interface Message {
  id: string;
  /** Text for chat, sticker key for stickers, attachment id for voice notes. */
  body: string;
  kind: MessageKind;
  createdAt: number;
  /** Length of a voice note, when the sender reported it. */
  durationMs?: number | null;
  user: { id: string; name: string; picture: string | null; profileCode: string };
}

export interface Config {
  google: boolean;
  demo: boolean;
  ai: boolean;
  appName: string;
  googleRedirectUri?: string;
}

export interface ParsedCapture {
  title: string;
  notes: string | null;
  dueAt: number | null;
  priority: Priority;
  engine: string;
  /** Set when the OpenAI reader was configured but could not answer. */
  aiError?: 'credits' | 'auth' | 'unavailable' | null;
}

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

interface RequestOptions {
  method?: string;
  body?: unknown;
  form?: FormData;
}

let sessionToken: string | null = null;
const voiceCache = new Map<string, Promise<Blob>>();

/** Stores the session token for this device (used as a bearer header). */
export function setSessionToken(value: string | null) {
  sessionToken = value;
  try {
    if (value) localStorage.setItem('dbs.token', value);
    else localStorage.removeItem('dbs.token');
  } catch {
    /* storage can be blocked */
  }
}

/** Picks up a token returned by the Google handshake, or the saved one. */
export function restoreSessionToken(): string | null {
  try {
    const hash = window.location.hash;
    if (hash.startsWith('#token=')) {
      const value = decodeURIComponent(hash.slice('#token='.length));
      window.history.replaceState({}, '', window.location.pathname + window.location.search);
      setSessionToken(value);
      return value;
    }
    const stored = localStorage.getItem('dbs.token');
    if (stored) sessionToken = stored;
    return stored;
  } catch {
    return null;
  }
}

async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const init: RequestInit = {
    method: options.method || 'GET',
    credentials: 'same-origin',
  };
  const headers: Record<string, string> = {};
  if (options.form) {
    init.body = options.form;
  } else if (options.body !== undefined) {
    init.body = JSON.stringify(options.body);
    headers['content-type'] = 'application/json';
  }
  if (sessionToken) headers.authorization = `Bearer ${sessionToken}`;
  if (Object.keys(headers).length) init.headers = headers;
  const res = await fetch(path, init);
  const raw = await res.text();
  let data: unknown = null;
  if (raw) {
    try {
      data = JSON.parse(raw);
    } catch {
      data = null;
    }
  }
  if (!res.ok) {
    const message =
      data && typeof data === 'object' && 'error' in data && typeof (data as { error: unknown }).error === 'string'
        ? (data as { error: string }).error
        : `Request failed (${res.status})`;
    throw new ApiError(message, res.status);
  }
  return data as T;
}

export const api = {
  config: () => request<Config>('/api/config'),
  me: () => request<{ user: User | null }>('/api/me'),
  updateMe: (patch: { name?: string; theme?: ThemePref; picture?: string | null }) =>
    request<{ user: User }>('/api/me', { method: 'PATCH', body: patch }),
  demoLogin: (name: string) =>
    request<{ user: User; token: string }>('/api/auth/demo', { method: 'POST', body: { name } }),
  logout: () => request<{ ok: boolean }>('/api/auth/logout', { method: 'POST' }),

  tasks: () => request<{ tasks: Task[] }>('/api/tasks'),
  createTask: (input: {
    title: string;
    notes?: string | null;
    dueAt?: number | null;
    priority?: Priority;
    source?: TaskSource;
  }) => request<{ task: Task }>('/api/tasks', { method: 'POST', body: input }),
  updateTask: (id: string, patch: Partial<Pick<Task, 'title' | 'notes' | 'dueAt' | 'priority' | 'status'>>) =>
    request<{ task: Task }>(`/api/tasks/${id}`, { method: 'PATCH', body: patch }),
  deleteTask: (id: string) => request<{ ok: boolean }>(`/api/tasks/${id}`, { method: 'DELETE' }),

  capture: (text: string) =>
    request<{ task: Task; parsed: ParsedCapture }>('/api/capture', {
      method: 'POST',
      body: { text, now: new Date().toISOString(), tzOffset: new Date().getTimezoneOffset() },
    }),
  /** Reads the sentence without saving it, so it can be confirmed first. */
  parseCapture: (text: string) =>
    request<{ text: string; parsed: ParsedCapture }>('/api/capture/parse', {
      method: 'POST',
      body: { text, now: new Date().toISOString(), tzOffset: new Date().getTimezoneOffset() },
    }),
  transcribe: (audio: Blob, lang?: string) => {
    const form = new FormData();
    form.append('audio', audio, 'clip.webm');
    if (lang) form.append('lang', lang);
    return request<{ text: string }>('/api/transcribe', { method: 'POST', form });
  },

  groups: () => request<{ groups: Group[] }>('/api/groups'),
  createGroup: (name: string) => request<{ group: Group }>('/api/groups', { method: 'POST', body: { name } }),
  joinGroup: (code: string) => request<{ group: { id: string; name: string } }>('/api/groups/join', { method: 'POST', body: { code } }),
  group: (id: string) => request<TeamDetail>(`/api/groups/${id}`),
  addMember: (id: string, profileCode: string) =>
    request<{ member: Member }>(`/api/groups/${id}/members`, { method: 'POST', body: { profileCode } }),
  setRole: (id: string, userId: string, role: 'admin' | 'member') =>
    request<{ ok: boolean }>(`/api/groups/${id}/members/${userId}`, { method: 'PATCH', body: { role } }),
  removeMember: (id: string, userId: string) =>
    request<{ ok: boolean }>(`/api/groups/${id}/members/${userId}`, { method: 'DELETE' }),
  messages: (id: string, after = 0) =>
    request<{ messages: Message[] }>(`/api/groups/${id}/messages${after ? `?after=${after}` : ''}`),
  sendMessage: (id: string, body: string) =>
    request<{ message: Message }>(`/api/groups/${id}/messages`, { method: 'POST', body: { body } }),
  sendSticker: (id: string, sticker: string) =>
    request<{ message: Message }>(`/api/groups/${id}/stickers`, { method: 'POST', body: { sticker } }),
  sendVoice: (id: string, clip: Blob, durationMs: number) => {
    const form = new FormData();
    form.append('audio', clip, 'voice.webm');
    form.append('duration', String(Math.round(durationMs)));
    return request<{ message: Message }>(`/api/groups/${id}/voice`, { method: 'POST', form });
  },
  /** Sends a member's own picture or GIF as a sticker, at the chosen size. */
  sendStickerImage: (id: string, image: Blob, scale: number) => {
    const form = new FormData();
    const ext = (image.type.split('/')[1] || 'png').replace('jpeg', 'jpg');
    form.append('image', image, `sticker.${ext}`);
    form.append('scale', String(Math.round(scale)));
    return request<{ message: Message }>(`/api/groups/${id}/stickers/upload`, { method: 'POST', form });
  },
  /** Fetches a chat file (voice note or sticker) once per session. */
  attachmentBlob: (attachmentId: string) => {
    const cached = voiceCache.get(attachmentId);
    if (cached) return cached;
    const pending = (async () => {
      const headers: Record<string, string> = {};
      if (sessionToken) headers.authorization = `Bearer ${sessionToken}`;
      const res = await fetch(`/api/attachments/${attachmentId}`, { headers, credentials: 'same-origin' });
      if (!res.ok) throw new ApiError('That voice note did not load.', res.status);
      return res.blob();
    })();
    voiceCache.set(attachmentId, pending);
    pending.catch(() => voiceCache.delete(attachmentId));
    return pending;
  },
  assignTask: (
    id: string,
    input: { title: string; dueAt: number | null; priority: Priority; assigneeIds: string[]; notes?: string | null },
  ) => request<{ created: number }>(`/api/groups/${id}/tasks`, { method: 'POST', body: input }),
};
