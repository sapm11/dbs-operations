/**
 * DBS Operations — Cloudflare Worker.
 *
 * Serves the JSON API under /api and the Google OAuth handshake under /auth.
 * Everything else is handed to the static asset binding (the built Vite app).
 *
 * Bindings:
 *   DB                 D1 database (schema is created on first request)
 *   ASSETS             static assets
 *   OPENAI_API_KEY     optional — enables AI parsing + server transcription
 *   GOOGLE_CLIENT_ID   optional — enables "Continue with Google"
 *   GOOGLE_CLIENT_SECRET
 *   SESSION_SECRET     optional — set it in production (cookies are signed with it)
 *   APP_ORIGIN         optional — public origin, injected by Sites
 */

const SESSION_COOKIE = 'dbs_session';
const SESSION_TTL_SECONDS = 60 * 60 * 24 * 30;
const STATE_COOKIE = 'dbs_oauth_state';
const MAX_BODY_BYTES = 24 * 1024 * 1024;

const enc = new TextEncoder();

/* ------------------------------------------------------- arabic helpers */

const AR_WEEKDAY_NAMES = [
  ['الاحد', 0],
  ['الاثنين', 1],
  ['الثلاثاء', 2],
  ['الاربعاء', 3],
  ['الخميس', 4],
  ['الجمعه', 5],
  ['السبت', 6],
];

// Iraqi month names, matched longest first so "كانون الثاني" wins over "كانون".
const AR_MONTH_NAMES = [
  ['كانون الثاني', 0],
  ['تشرين الثاني', 10],
  ['تشرين الاول', 9],
  ['كانون الاول', 11],
  ['شباط', 1],
  ['اذار', 2],
  ['نيسان', 3],
  ['ايار', 4],
  ['حزيران', 5],
  ['تموز', 6],
  ['ايلول', 8],
];

const AR_HOUR_WORDS = {
  'واحد': 1, 'واحده': 1, 'وحده': 1,
  'اثنين': 2, 'ثنتين': 2, 'اثنتين': 2,
  'ثلاث': 3, 'ثلاثه': 3,
  'اربع': 4, 'اربعه': 4,
  'خمس': 5, 'خمسه': 5,
  'ست': 6, 'سته': 6,
  'سبع': 7, 'سبعه': 7,
  'ثمان': 8, 'ثمانيه': 8,
  'تسع': 9, 'تسعه': 9,
  'عشر': 10, 'عشره': 10,
  'احدعشر': 11, 'اثناعشر': 12,
};

/**
 * Flattens Arabic for phrase matching: Arabic-Indic digits become ASCII and
 * letter variants collapse (أ/إ/آ → ا, ة → ه, چ → ج, ى → ي). The original
 * text is kept for titles; this form is only used to look for deadlines.
 */
function foldArabic(input) {
  return String(input || '')
    .replace(/[\u064B-\u0652\u0670\u0640]/g, '')
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[\u0623\u0625\u0622\u0671]/g, 'ا')
    .replace(/\u0649/g, 'ي')
    .replace(/\u0629/g, 'ه')
    .replace(/\u0686/g, 'ج')
    .replace(/\u06AF/g, 'ك')
    .replace(/\u06C6/g, 'و')
    .replace(/[\u06D0\u06CC]/g, 'ي')
    .toLowerCase();
}

const AR_PM = /(?:العصر|مساء|مساءا|الليل|ليلا|بعد الظهر|العشيه)/;
const AR_AM = /(?:الصبح|صباحا|الفجر|صباح)/;

const AR_DURATION_UNITS = {
  دقيقه: 60000, دقايق: 60000, دقائق: 60000,
  ساعه: 3600000, ساعات: 3600000,
  يوم: 86400000, ايام: 86400000,
  اسبوع: 604800000, اسابيع: 604800000,
  شهر: 2592000000, اشهر: 2592000000,
};
// Dual forms (ساعتين, يومين…) do not follow the "number + unit" shape.
const AR_DUAL_DURATIONS = [
  [/نص\s+ساعه|نصف\s+ساعه/, 1800000],
  [/ربع\s+ساعه/, 900000],
  [/ساعتين/, 7200000],
  [/دقيقتين/, 120000],
  [/يومين/, 172800000],
  [/اسبوعين/, 1209600000],
  [/شهرين/, 5184000000],
];
const AR_COUNT_WORDS = Object.keys(AR_HOUR_WORDS).join('|');
const AR_DURATION_RE = new RegExp(
  `(?:بعد|خلال)\\s+(?:(\\d{1,3}|${AR_COUNT_WORDS})\\s+)?(${Object.keys(AR_DURATION_UNITS).join('|')})`,
);

/** Reads "بعد ساعتين", "بعد ٢٠ دقيقة", "بعد يوم" … into milliseconds. */
function arabicDuration(text) {
  for (const [pattern, ms] of AR_DUAL_DURATIONS) {
    if (pattern.test(text)) return ms;
  }
  const match = text.match(AR_DURATION_RE);
  if (!match) return null;
  const token = match[1] ?? '1';
  const count = /^\d+$/.test(token) ? Number(token) : AR_HOUR_WORDS[token] ?? 1;
  return count * AR_DURATION_UNITS[match[2]];
}

/** Reads an Iraqi Arabic deadline such as "باچر الساعة ٥ العصر" or "بعد نص ساعة". */
function parseWhenArabic(text, base, tzOffset, nowMs) {
  const todayMs = Date.UTC(base.getUTCFullYear(), base.getUTCMonth(), base.getUTCDate());
  const todayDow = base.getUTCDay();
  let explicit = null;
  let dayOffset = null;
  let hour = null;
  let minute = 0;
  const durationMs = arabicDuration(text);

  const iso = text.match(/(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (iso) {
    explicit = { year: Number(iso[1]), month: Number(iso[2]) - 1, date: Number(iso[3]) };
  }

  if (!explicit) {
    const numeric = text.match(/(\d{1,2})\s*[\/.-]\s*(\d{1,2})(?:\s*[\/.-]\s*(\d{2,4}))?/);
    if (numeric) {
      const dayNumber = Number(numeric[1]);
      const monthIndex = Number(numeric[2]) - 1;
      if (dayNumber >= 1 && dayNumber <= 31 && monthIndex >= 0 && monthIndex <= 11) {
        let yearNumber = base.getUTCFullYear();
        if (numeric[3]) {
          const y = Number(numeric[3]);
          yearNumber = y < 100 ? 2000 + y : y;
        }
        explicit = { year: yearNumber, month: monthIndex, date: dayNumber };
      }
    }
  }

  if (!explicit) {
    for (const [name, monthIndex] of AR_MONTH_NAMES) {
      const pattern = new RegExp(`(?:^|\\s)(?:(\\d{1,2})\\s+)?${name.replace(' ', '\\s+')}(?=\\s|$)`);
      const hit = text.match(pattern);
      if (hit) {
        explicit = {
          year: base.getUTCFullYear(),
          month: monthIndex,
          date: hit[1] ? Math.min(31, Math.max(1, Number(hit[1]))) : 1,
        };
        break;
      }
    }
  }

  if (/بعد\s+(?:باجر|بكره|غد)/.test(text)) dayOffset = 2;
  else if (/باجر|بكره|غدا/.test(text)) dayOffset = 1;
  else if (/اليوم|هسه|الان|هالوقت/.test(text)) dayOffset = 0;

  if (dayOffset === null && !explicit) {
    for (const [name, target] of AR_WEEKDAY_NAMES) {
      if (!text.includes(name)) continue;
      let diff = (target - todayDow + 7) % 7;
      if (diff === 0 && /الجاي|الجايي|القادم|القادمه/.test(text)) diff = 7;
      dayOffset = diff;
      break;
    }
  }

  if (/اخر\s+الدوام|نهايه\s+الدوام|اخر\s+النهار|نهايه\s+النهار/.test(text)) {
    hour = 17;
    if (dayOffset === null && !explicit) dayOffset = 0;
  }

  const clock =
    text.match(/الساعه\s*(\d{1,2})(?::(\d{2}))?/) ||
    text.match(/(\d{1,2})(?::(\d{2}))?\s*(?:الصبح|صباحا|العصر|مساء|مساءا|الليل|ليلا)/);
  if (clock) {
    hour = Math.min(23, Number(clock[1]));
    minute = clock[2] ? Math.min(59, Number(clock[2])) : 0;
  } else {
    const word = text.match(
      /الساعه\s*(واحد|واحده|اثنين|ثنتين|ثلاث|ثلاثه|اربع|اربعه|خمس|خمسه|ست|سته|سبع|سبعه|ثمان|ثمانيه|تسع|تسعه|عشر|عشره)/,
    );
    if (word) hour = AR_HOUR_WORDS[word[1]] ?? null;
  }

  if (hour !== null) {
    if (AR_PM.test(text)) {
      if (hour < 12) hour += 12;
    } else if (AR_AM.test(text)) {
      if (hour === 12) hour = 0;
    } else if (hour >= 1 && hour <= 6) {
      // A bare "الساعة ٥" means the afternoon, like the English reader's "at 5".
      hour += 12;
    }
    if (/ونص/.test(text)) minute = 30;
    else if (/والربع/.test(text)) minute = 15;
    else if (/الا\s+ربع/.test(text)) {
      hour = Math.max(0, hour - 1);
      minute = 45;
    }
  }

  const hasDate = Boolean(explicit) || dayOffset !== null;
  const hasTime = hour !== null;
  if (durationMs !== null && !hasDate && !hasTime) return nowMs + durationMs;
  if (!hasDate && !hasTime) return null;

  const dayMs = explicit
    ? Date.UTC(explicit.year, explicit.month, explicit.date)
    : todayMs + (dayOffset ?? 0) * 86400000;
  const hourFinal = hasTime ? Math.min(23, Math.max(0, hour)) : 18;
  const minuteFinal = hasTime ? Math.min(59, Math.max(0, minute)) : 0;
  let localMs = dayMs + hourFinal * 3600000 + minuteFinal * 60000;

  if (!explicit && dayOffset === null && hasTime && localMs <= base.getTime()) {
    localMs += 86400000;
  }
  if (explicit && !hasTime && localMs < base.getTime() - 12 * 3600000) {
    localMs = Date.UTC(explicit.year + 1, explicit.month, explicit.date) + 18 * 3600000;
  }
  return localMs + tzOffset * 60000;
}

/* ------------------------------------------------------------------ schema */

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS users (
     id TEXT PRIMARY KEY,
     google_sub TEXT UNIQUE,
     email TEXT,
     name TEXT NOT NULL,
     picture TEXT,
     profile_code TEXT NOT NULL UNIQUE,
     theme TEXT NOT NULL DEFAULT 'system',
     created_at INTEGER NOT NULL
   )`,
  `CREATE TABLE IF NOT EXISTS tasks (
     id TEXT PRIMARY KEY,
     user_id TEXT NOT NULL,
     group_id TEXT,
     created_by TEXT,
     title TEXT NOT NULL,
     notes TEXT,
     due_at INTEGER,
     priority TEXT NOT NULL DEFAULT 'normal',
     status TEXT NOT NULL DEFAULT 'open',
     source TEXT NOT NULL DEFAULT 'manual',
     created_at INTEGER NOT NULL,
     completed_at INTEGER
   )`,
  `CREATE INDEX IF NOT EXISTS idx_tasks_user ON tasks(user_id, status, due_at)`,
  `CREATE INDEX IF NOT EXISTS idx_tasks_group ON tasks(group_id)`,
  `CREATE TABLE IF NOT EXISTS groups (
     id TEXT PRIMARY KEY,
     name TEXT NOT NULL,
     invite_code TEXT NOT NULL UNIQUE,
     owner_id TEXT NOT NULL,
     created_at INTEGER NOT NULL
   )`,
  `CREATE TABLE IF NOT EXISTS group_members (
     group_id TEXT NOT NULL,
     user_id TEXT NOT NULL,
     role TEXT NOT NULL DEFAULT 'member',
     joined_at INTEGER NOT NULL,
     PRIMARY KEY (group_id, user_id)
   )`,
  `CREATE TABLE IF NOT EXISTS messages (
     id TEXT PRIMARY KEY,
     group_id TEXT NOT NULL,
     user_id TEXT NOT NULL,
     body TEXT NOT NULL,
     kind TEXT NOT NULL DEFAULT 'chat',
     created_at INTEGER NOT NULL
   )`,
  `CREATE INDEX IF NOT EXISTS idx_messages_group ON messages(group_id, created_at)`,
  // Voice notes live here; the chat message only keeps the attachment id.
  `CREATE TABLE IF NOT EXISTS attachments (
     id TEXT PRIMARY KEY,
     group_id TEXT NOT NULL,
     user_id TEXT NOT NULL,
     mime TEXT NOT NULL,
     data TEXT NOT NULL,
     bytes INTEGER NOT NULL,
     duration_ms INTEGER,
     created_at INTEGER NOT NULL
   )`,
  // The session signing key lives here when SESSION_SECRET is not set, so the
  // app never has to sign cookies with a constant that is in the source code.
  `CREATE TABLE IF NOT EXISTS app_secrets (
     name TEXT PRIMARY KEY,
     value TEXT NOT NULL
   )`,
  // Fixed-window counters for the demo sign-up and AI request limits.
  `CREATE TABLE IF NOT EXISTS rate_events (
     key TEXT NOT NULL,
     at INTEGER NOT NULL
   )`,
  `CREATE INDEX IF NOT EXISTS idx_rate_events ON rate_events(key, at)`,
];

let schemaPromise = null;
function ensureSchema(env) {
  if (!env.DB) return Promise.reject(new Error('DB binding missing'));
  if (!schemaPromise) {
    schemaPromise = env.DB.batch(SCHEMA.map((sql) => env.DB.prepare(sql))).catch((err) => {
      schemaPromise = null;
      throw err;
    });
  }
  return schemaPromise;
}

/* ----------------------------------------------------------------- helpers */

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
      ...headers,
    },
  });
}

const bad = (message, status = 400) => json({ error: message }, status);

function readCookie(request, name) {
  const header = request.headers.get('cookie') || '';
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i === -1) continue;
    if (part.slice(0, i).trim() === name) return decodeURIComponent(part.slice(i + 1).trim());
  }
  return null;
}

function cookieHeader(request, name, value, maxAge, extra = '') {
  const secure = new URL(request.url).protocol === 'https:' ? '; Secure' : '';
  return `${name}=${encodeURIComponent(value)}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAge}${secure}${extra}`;
}

// A random key, made once and kept in D1. A constant fallback would let anyone
// who reads the code sign their own cookies for any user id.
let sessionSecretPromise = null;
function sessionSecret(env) {
  if (env.SESSION_SECRET) return Promise.resolve(String(env.SESSION_SECRET));
  if (!sessionSecretPromise) {
    sessionSecretPromise = (async () => {
      const read = () => first(env, "SELECT value FROM app_secrets WHERE name = 'session'");
      const found = await read();
      if (found && found.value) return found.value;
      const bytes = crypto.getRandomValues(new Uint8Array(32));
      const value = [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
      await run(env, "INSERT OR IGNORE INTO app_secrets (name, value) VALUES ('session', ?)", value);
      const saved = await read();
      return (saved && saved.value) || value;
    })().catch((err) => {
      sessionSecretPromise = null;
      throw err;
    });
  }
  return sessionSecretPromise;
}

// Small fixed-window limiter. It caps floods of demo sign-ups and AI calls that
// would spend the OpenAI credit.
async function allowRequest(env, key, limit, windowMs) {
  const now = Date.now();
  const since = now - windowMs;
  const row = await first(env, 'SELECT COUNT(*) AS n FROM rate_events WHERE key = ? AND at > ?', key, since);
  const count = row && row.n ? Number(row.n) : 0;
  if (count >= limit) return false;
  await run(env, 'INSERT INTO rate_events (key, at) VALUES (?, ?)', key, now);
  if (Math.random() < 0.05) await run(env, 'DELETE FROM rate_events WHERE at < ?', now - 86400000).catch(() => {});
  return true;
}

function clientIp(request) {
  const raw = request.headers.get('cf-connecting-ip') || request.headers.get('x-forwarded-for') || '';
  return raw.split(',')[0].trim() || 'unknown';
}

async function hmacSign(env, data) {
  const secret = await sessionSecret(env);
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign('HMAC', key, enc.encode(data));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function originOf(request, env) {
  if (env.APP_ORIGIN) return String(env.APP_ORIGIN).replace(/\/+$/, '');
  const forwarded = request.headers.get('x-forwarded-host');
  const host = forwarded || request.headers.get('host');
  if (host) {
    const forwardedProto = (request.headers.get('x-forwarded-proto') || '').split(',')[0].trim();
    const local = /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(host);
    const privateHost = /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host);
    // A tunnel or proxy forwards over plain http while the browser is on https,
    // so only loopback and LAN hosts count as insecure origins.
    const proto = forwardedProto === 'https' ? 'https' : local || privateHost ? 'http' : 'https';
    return `${proto}://${host}`;
  }
  return new URL(request.url).origin;
}

function toMs(value) {
  if (value === null || value === undefined || value === '') return null;
  if (typeof value === 'number' && Number.isFinite(value)) return Math.round(value);
  const parsed = Date.parse(String(value));
  return Number.isNaN(parsed) ? null : parsed;
}

function str(value, max) {
  if (typeof value !== 'string') return '';
  return value.trim().slice(0, max);
}

async function all(env, sql, ...params) {
  const res = await env.DB.prepare(sql).bind(...params).all();
  return res.results || [];
}
function first(env, sql, ...params) {
  return env.DB.prepare(sql).bind(...params).first();
}
function run(env, sql, ...params) {
  return env.DB.prepare(sql).bind(...params).run();
}

function taskOut(row) {
  return {
    id: row.id,
    title: row.title,
    notes: row.notes ?? null,
    dueAt: row.due_at ?? null,
    priority: row.priority || 'normal',
    status: row.status || 'open',
    source: row.source || 'manual',
    groupId: row.group_id ?? null,
    groupName: row.group_name ?? null,
    createdBy: row.created_by ?? null,
    userId: row.user_id,
    createdAt: row.created_at,
    completedAt: row.completed_at ?? null,
    assigneeName: row.assignee_name ?? null,
    assigneeCode: row.assignee_code ?? null,
  };
}

function userOut(row) {
  return {
    id: row.id,
    name: row.name,
    email: row.email ?? null,
    picture: row.picture ?? null,
    profileCode: row.profile_code,
    theme: row.theme || 'system',
    isDemo: !row.google_sub,
    createdAt: row.created_at,
  };
}

function memberOut(row) {
  return {
    id: row.id,
    name: row.name,
    email: row.email ?? null,
    picture: row.picture ?? null,
    profileCode: row.profile_code,
    role: row.role,
    joinedAt: row.joined_at,
  };
}

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function randomCode(length) {
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  let out = '';
  for (let i = 0; i < length; i += 1) out += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  return out;
}

async function uniqueProfileCode(env) {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const code = `DBS-${randomCode(6)}`;
    const found = await first(env, 'SELECT id FROM users WHERE profile_code = ?', code);
    if (!found) return code;
  }
  return `DBS-${randomCode(8)}`;
}

async function createUser(env, { googleSub, email, name, picture }) {
  const existing = googleSub
    ? await first(env, 'SELECT * FROM users WHERE google_sub = ? OR (email IS NOT NULL AND email = ?)', googleSub, email)
    : email
      ? await first(env, 'SELECT * FROM users WHERE email = ?', email)
      : null;

  if (existing) {
    if (googleSub && !existing.google_sub) {
      await run(
        env,
        'UPDATE users SET google_sub = ?, name = COALESCE(?, name), picture = COALESCE(?, picture) WHERE id = ?',
        googleSub,
        name || null,
        picture || null,
        existing.id,
      );
      return first(env, 'SELECT * FROM users WHERE id = ?', existing.id);
    }
    return existing;
  }

  const id = crypto.randomUUID();
  const profileCode = await uniqueProfileCode(env);
  await run(
    env,
    'INSERT INTO users (id, google_sub, email, name, picture, profile_code, theme, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    id,
    googleSub || null,
    email || null,
    name || 'Operator',
    picture || null,
    profileCode,
    'system',
    Date.now(),
  );
  return first(env, 'SELECT * FROM users WHERE id = ?', id);
}

async function currentUser(env, request) {
  if (!env.DB) return null;
  const header = request.headers.get('authorization') || '';
  const bearer = header.toLowerCase().startsWith('bearer ') ? header.slice(7).trim() : '';
  const raw = bearer || readCookie(request, SESSION_COOKIE);
  if (!raw) return null;
  const [uid, expRaw, sig] = raw.split('.');
  if (!uid || !expRaw || !sig) return null;
  const exp = Number(expRaw);
  if (!Number.isFinite(exp) || exp < Date.now()) return null;
  const expected = await hmacSign(env, `${uid}.${expRaw}`);
  if (!safeEqual(expected, sig)) return null;
  const row = await first(env, 'SELECT * FROM users WHERE id = ?', uid);
  return row || null;
}

async function sessionToken(env, userId) {
  const exp = Date.now() + SESSION_TTL_SECONDS * 1000;
  const sig = await hmacSign(env, `${userId}.${exp}`);
  return `${userId}.${exp}.${sig}`;
}

async function sessionCookie(env, request, userId) {
  const token = await sessionToken(env, userId);
  return cookieHeader(request, SESSION_COOKIE, token, SESSION_TTL_SECONDS);
}

const withUser = (handler) => async (ctx) => {
  const user = await currentUser(ctx.env, ctx.request);
  if (!user) return json({ error: 'Not signed in' }, 401);
  return handler({ ...ctx, user });
};

/* ----------------------------------------------------------------- router */

const routes = [];
function on(method, pattern, handler) {
  const keys = [];
  const body = pattern
    .split('/')
    .filter(Boolean)
    .map((seg) => {
      if (seg.startsWith(':')) {
        keys.push(seg.slice(1));
        return '([^/]+)';
      }
      return seg.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    })
    .join('/');
  routes.push({ method, regex: new RegExp(`^${body}$`), keys, handler });
}

/* ------------------------------------------------------------------- auth */

function googleEnabled(env) {
  return Boolean(env.GOOGLE_CLIENT_ID && env.GOOGLE_CLIENT_SECRET);
}

on('GET', 'api/config', async ({ env, request }) => {
  return json({
    google: googleEnabled(env),
    demo: !googleEnabled(env),
    ai: Boolean(env.OPENAI_API_KEY),
    appName: 'DBS Operations',
    googleRedirectUri: `${originOf(request, env)}/auth/google/callback`,
  });
});

on('GET', 'api/me', async ({ env, request }) => {
  const user = await currentUser(env, request);
  return json({ user: user ? userOut(user) : null });
});

on('GET', 'auth/google', async ({ env, request }) => {
  if (!googleEnabled(env)) {
    const origin = originOf(request, env);
    return new Response(null, {
      status: 302,
      headers: {
        location: `${origin}/auth/done#error=${encodeURIComponent(
          'Google sign-in is not connected yet. Add GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET to this deployment, then try again.',
        )}`,
        'cache-control': 'no-store',
      },
    });
  }
  const origin = originOf(request, env);
  const state = randomCode(24);
  const url = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  url.searchParams.set('client_id', env.GOOGLE_CLIENT_ID);
  url.searchParams.set('redirect_uri', `${origin}/auth/google/callback`);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', 'openid email profile');
  url.searchParams.set('state', state);
  url.searchParams.set('prompt', 'select_account');
  return new Response(null, {
    status: 302,
    headers: {
      location: url.toString(),
      'set-cookie': cookieHeader(request, STATE_COOKIE, state, 600),
      'cache-control': 'no-store',
    },
  });
});

on('GET', 'auth/google/callback', async ({ env, request, url }) => {
  if (!googleEnabled(env)) return bad('Google sign-in is not configured on this deployment.', 501);
  const origin = originOf(request, env);
  const code = url.searchParams.get('code');
  const state = url.searchParams.get('state');
  const expectedState = readCookie(request, STATE_COOKIE);

  const fail = (message) =>
    new Response(null, {
      status: 302,
      headers: {
        location: `${origin}/auth/done#error=${encodeURIComponent(message)}`,
        'set-cookie': cookieHeader(request, STATE_COOKIE, '', 0),
        'cache-control': 'no-store',
      },
    });

  if (!code) return fail('Google did not return an authorization code.');
  if (!state || !expectedState || !safeEqual(state, expectedState)) {
    return fail('The sign-in request expired. Please try again.');
  }

  const tokenRes = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      code,
      client_id: env.GOOGLE_CLIENT_ID,
      client_secret: env.GOOGLE_CLIENT_SECRET,
      redirect_uri: `${origin}/auth/google/callback`,
      grant_type: 'authorization_code',
    }),
  });
  if (!tokenRes.ok) return fail('Google rejected the sign-in attempt.');
  const tokens = await tokenRes.json();

  let payload = null;
  try {
    const part = String(tokens.id_token || '').split('.')[1];
    const padded = part.replace(/-/g, '+').replace(/_/g, '/');
    payload = JSON.parse(atob(padded + '='.repeat((4 - (padded.length % 4)) % 4)));
  } catch {
    payload = null;
  }
  // The token was obtained over TLS directly from Google's token endpoint, so the
  // payload is trusted; we still verify audience and issuer below.
  if (!payload || !payload.sub) return fail('Google did not return an account.');
  const audiences = [].concat(payload.aud || []);
  if (!audiences.includes(env.GOOGLE_CLIENT_ID)) return fail('This Google token is for another app.');
  if (!['accounts.google.com', 'https://accounts.google.com'].includes(payload.iss)) {
    return fail('This Google token came from an unexpected issuer.');
  }

  const user = await createUser(env, {
    googleSub: `google:${payload.sub}`,
    email: payload.email || null,
    name: payload.name || payload.email || 'Operator',
    picture: payload.picture || null,
  });

  const token = await sessionToken(env, user.id);
  return new Response(null, {
    status: 302,
    headers: {
      // The token travels in the fragment so it never reaches a server log; the
      // HttpOnly cookie is kept as a fallback for same-site navigation.
      location: `${origin}/auth/done#token=${encodeURIComponent(token)}`,
      'set-cookie': cookieHeader(request, SESSION_COOKIE, token, SESSION_TTL_SECONDS),
      'cache-control': 'no-store',
    },
  });
});

// Landing step of the Google handshake. It runs inside a popup (the app is
// often embedded in an iframe, where Google refuses to render), hands the
// session to the app window, then closes itself.
const AUTH_DONE_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Signing in…</title>
<style>
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: #f7f7f8; color: #16161a;
         font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; }
  p { font-size: 14px; }
</style>
</head>
<body>
<p id="note">Signing you in…</p>
<script>
(function () {
  var params = new URLSearchParams(location.hash.slice(1));
  var token = params.get('token');
  var error = params.get('error');
  var payload = token
    ? { type: 'dbs:auth-token', token: token }
    : { type: 'dbs:auth-error', message: error || 'Google sign-in did not finish.' };
  try {
    if (token) localStorage.setItem('dbs.token', token);
    if (!token) localStorage.removeItem('dbs.token');
  } catch (e) {}
  if (window.opener && !window.opener.closed) {
    try { window.opener.postMessage(payload, location.origin); } catch (e) {}
    setTimeout(function () { window.close(); }, 300);
    return;
  }
  if (token) location.replace('/');
  else location.replace('/?auth_error=' + encodeURIComponent(payload.message));
})();
</script>
</body>
</html>`;

on('GET', 'auth/done', async () => {
  return new Response(AUTH_DONE_HTML, {
    status: 200,
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'no-store',
      'referrer-policy': 'no-referrer',
    },
  });
});

on('POST', 'api/auth/demo', async ({ env, request }) => {
  if (googleEnabled(env) && env.ALLOW_DEMO_LOGIN !== '1') {
    return bad('Google sign-in is required on this deployment.', 403);
  }
  if (!(await allowRequest(env, `demo:${clientIp(request)}`, 10, 60 * 60 * 1000))) {
    return bad('Too many new accounts from this device. Try again in one hour.', 429);
  }
  let body = {};
  try {
    body = await request.json();
  } catch {
    body = {};
  }
  const name = str(body.name, 60) || 'Guest Operator';
  const user = await createUser(env, { googleSub: null, email: null, name, picture: null });
  const token = await sessionToken(env, user.id);
  return json(
    { user: userOut(user), token },
    200,
    { 'set-cookie': cookieHeader(request, SESSION_COOKIE, token, SESSION_TTL_SECONDS) },
  );
});

on('POST', 'api/auth/logout', async ({ request }) => {
  return json(
    { ok: true },
    200,
    { 'set-cookie': cookieHeader(request, SESSION_COOKIE, '', 0) },
  );
});

on('PATCH', 'api/me', withUser(async ({ env, request, user }) => {
  let body = {};
  try {
    body = await request.json();
  } catch {
    body = {};
  }
  const theme = ['light', 'dark', 'system'].includes(body.theme) ? body.theme : null;
  const name = typeof body.name === 'string' ? str(body.name, 60) : null;
  if (theme) await run(env, 'UPDATE users SET theme = ? WHERE id = ?', theme, user.id);
  if (name) await run(env, 'UPDATE users SET name = ? WHERE id = ?', name, user.id);

  if (body.picture === null || body.picture === '') {
    await run(env, 'UPDATE users SET picture = NULL WHERE id = ?', user.id);
  } else if (typeof body.picture === 'string') {
    if (!/^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/.test(body.picture)) {
      return bad('That image format is not supported. Use a JPEG, PNG or WebP photo.');
    }
    if (body.picture.length > 900000) return bad('That photo is too large. Pick a smaller one.', 413);
    await run(env, 'UPDATE users SET picture = ? WHERE id = ?', body.picture, user.id);
  }

  const fresh = await first(env, 'SELECT * FROM users WHERE id = ?', user.id);
  return json({ user: userOut(fresh) });
}));

/* ------------------------------------------------------------------ tasks */

const TASK_SELECT = `
  SELECT t.*, g.name AS group_name
  FROM tasks t
  LEFT JOIN groups g ON g.id = t.group_id
`;

on('GET', 'api/tasks', withUser(async ({ env, user }) => {
  const rows = await all(
    env,
    `${TASK_SELECT} WHERE t.user_id = ? ORDER BY (t.status = 'done'), (t.due_at IS NULL), t.due_at ASC, t.created_at DESC`,
    user.id,
  );
  return json({ tasks: rows.map(taskOut) });
}));

on('POST', 'api/tasks', withUser(async ({ env, request, user }) => {
  let body = {};
  try {
    body = await request.json();
  } catch {
    body = {};
  }
  const title = str(body.title, 200);
  if (!title) return bad('A task needs a title.');
  const id = crypto.randomUUID();
  const dueAt = toMs(body.dueAt);
  const priority = ['low', 'normal', 'high'].includes(body.priority) ? body.priority : 'normal';
  const source = ['voice', 'manual', 'team'].includes(body.source) ? body.source : 'manual';
  await run(
    env,
    'INSERT INTO tasks (id, user_id, group_id, created_by, title, notes, due_at, priority, status, source, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    id,
    user.id,
    null,
    user.id,
    title,
    str(body.notes, 1000) || null,
    dueAt,
    priority,
    'open',
    source,
    Date.now(),
  );
  const row = await first(env, `${TASK_SELECT} WHERE t.id = ?`, id);
  return json({ task: taskOut(row) }, 201);
}));

on('PATCH', 'api/tasks/:id', withUser(async ({ env, request, params, user }) => {
  const existing = await first(env, 'SELECT * FROM tasks WHERE id = ? AND user_id = ?', params.id, user.id);
  if (!existing) return bad('Task not found.', 404);
  let body = {};
  try {
    body = await request.json();
  } catch {
    body = {};
  }

  const updates = [];
  const values = [];
  if (typeof body.title === 'string') {
    const title = str(body.title, 200);
    if (!title) return bad('A task needs a title.');
    updates.push('title = ?');
    values.push(title);
  }
  if (typeof body.notes === 'string' || body.notes === null) {
    updates.push('notes = ?');
    values.push(body.notes ? str(body.notes, 1000) : null);
  }
  if (body.dueAt !== undefined) {
    updates.push('due_at = ?');
    values.push(toMs(body.dueAt));
  }
  if (['low', 'normal', 'high'].includes(body.priority)) {
    updates.push('priority = ?');
    values.push(body.priority);
  }
  if (['open', 'done'].includes(body.status)) {
    updates.push('status = ?');
    values.push(body.status);
    updates.push('completed_at = ?');
    values.push(body.status === 'done' ? Date.now() : null);
  }
  if (!updates.length) return bad('Nothing to update.');

  await run(env, `UPDATE tasks SET ${updates.join(', ')} WHERE id = ? AND user_id = ?`, ...values, params.id, user.id);
  const row = await first(env, `${TASK_SELECT} WHERE t.id = ?`, params.id);
  return json({ task: taskOut(row) });
}));

on('DELETE', 'api/tasks/:id', withUser(async ({ env, params, user }) => {
  await run(env, 'DELETE FROM tasks WHERE id = ? AND user_id = ?', params.id, user.id);
  return json({ ok: true });
}));

on('POST', 'api/tasks/:id/restore', withUser(async ({ env, params, user }) => {
  await run(env, "UPDATE tasks SET status = 'open', completed_at = NULL WHERE id = ? AND user_id = ?", params.id, user.id);
  const row = await first(env, `${TASK_SELECT} WHERE t.id = ?`, params.id);
  return json({ task: taskOut(row) });
}));

/* ------------------------------------------------------------- capture/AI */

function localNow(nowMs, tzOffset) {
  return new Date(nowMs - tzOffset * 60000);
}

const WEEKDAYS = {
  sunday: 0, sun: 0,
  monday: 1, mon: 1,
  tuesday: 2, tues: 2, tue: 2,
  wednesday: 3, wed: 3,
  thursday: 4, thurs: 4, thur: 4, thu: 4,
  friday: 5, fri: 5,
  saturday: 6, sat: 6,
};
const MONTHS = {
  january: 0, jan: 0, february: 1, feb: 1, march: 2, mar: 2, april: 3, apr: 3, may: 4,
  june: 5, jun: 5, july: 6, jul: 6, august: 7, aug: 7, september: 8, sept: 8, sep: 8,
  october: 9, oct: 9, november: 10, nov: 10, december: 11, dec: 11,
};
const NUMBER_WORDS = {
  a: 1, an: 1, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6,
  seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12,
};
const MONTH_WORD =
  '(?:january|jan|february|feb|march|mar|april|apr|may|june|jun|july|jul|august|aug|september|sept|sep|october|oct|november|nov|december|dec)';
const WEEKDAY_WORD =
  '(?:sunday|sun|monday|mon|tuesday|tues|tue|wednesday|wed|thursday|thurs|thur|thu|friday|fri|saturday|sat)';
const COUNT_WORD = '(?:\\d{1,3}|an?|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|a\\s+few)';

// Strips the request framing and every deadline phrase so only the task remains.
const TITLE_NOISE = [
  /\b(?:please\s+)?remind\s+me\s+(?:to\s+|about\s+|that\s+)?/gi,
  /\b(?:please\s+)?(?:add|create|make|set)\s+(?:a\s+)?(?:new\s+)?(?:task|reminder|to-?do)\s*(?:to\s+|for\s+|that\s+)?/gi,
  /\bi\s+(?:need|have|want|must|should|gotta|got)\s+to\s+/gi,
  /\b(?:don'?t\s+forget\s+to|remember\s+to|note\s+to)\s+/gi,
  /[,;]?\s*\b(?:it'?s|it\s+is|that'?s|this\s+is)\s+(?:very\s+|really\s+|super\s+|so\s+)?(?:urgent|important|critical|asap)\b/gi,
  /\bday\s+after\s+tomorrow\b/gi,
  /\b(?:tomorrow|tmrrw|tmrw|today|tonight)\b/gi,
  /\b(?:this|next)\s+(?:morning|afternoon|evening|night|week|weekend|month)\b/gi,
  /\b(?:end\s+of\s+(?:the\s+)?(?:day|week|business)|close\s+of\s+business|eod|cob|eow)\b/gi,
  new RegExp(`\\b(?:on\\s+|by\\s+|this\\s+|next\\s+|coming\\s+)?${WEEKDAY_WORD}\\b`, 'gi'),
  new RegExp(`\\b${MONTH_WORD}\\.?\\s+\\d{1,2}(?:st|nd|rd|th)?\\b`, 'gi'),
  new RegExp(`\\b\\d{1,2}(?:st|nd|rd|th)?\\s+(?:of\\s+)?${MONTH_WORD}\\b`, 'gi'),
  new RegExp(`\\b${MONTH_WORD}\\b`, 'gi'),
  /\b(?:on|by|before|until|the)\s+(?:the\s+)?\d{1,2}(?:st|nd|rd|th)\b/gi,
  /\b\d{4}-\d{1,2}-\d{1,2}\b/g,
  /\b\d{1,2}[\/.]\d{1,2}(?:[\/.]\d{2,4})?\b/g,
  /\b(?:at|by|around|before|until|@|from)\s+\d{1,2}(?::\d{2})?\s*(?:a\.?m\.?|p\.?m\.?|o'?clock)?\b/gi,
  /\b\d{1,2}(?::\d{2})?\s*(?:a\.?m\.?|p\.?m\.?|o'?clock)\b/gi,
  /\b\d{1,2}:\d{2}\b/g,
  new RegExp(`\\bin\\s+${COUNT_WORD}\\s+(?:minutes?|mins?|hours?|hrs?|days?|weeks?)\\b`, 'gi'),
  /\b(?:noon|midday|midnight|morning|afternoon|evening)\b/gi,
  /\b(?:asap|urgent|urgently|immediately|high\s+priority|low\s+priority)\b/gi,
  /\b(?:no|without\s+(?:a\s+)?)\s*deadline\b/gi,
  /\b(?:no\s+rush|whenever|someday|if\s+possible)\b/gi,
  /\b(?:due|deadline|by|before|until|on|at|for|around)\s*$/i,
];

const AR_TITLE_NOISE = [
  // Request framing. The connectors need a word boundary, otherwise "ذكرني انظف"
  // would lose the first letters of the verb.
  /(?:^|\s)(?:يا\s+)?(?:ذكرني|ذكريني|فكرني|فكريني)(?:\s+(?:ان|اني|بأن|باني|انه))?(?=\s|$)/gu,
  /(?:^|\s)(?:اضف|أضف|ضيف|سوي|سو|اعمل|أعمل|اضيف|أضيف)\s+(?:لي\s+)?(?:مهم[ةه]|تاسك|تذكير)\s*[:：-]?(?:\s+(?:ان|اني|بأن|باني|على|عل[ىي]|ل))?(?=\s|$)/gu,
  /(?:^|\s)(?:لازم|لازم\s+اني|اريد|أريد|عندي|علي[يّ])\s+/gu,
  /(?:^|\s)(?:لا\s+تنسى|لا\s+تنس|ما\s+تنسى)\s*/gu,
  /^\s+(?:مهم[ةه])\s*[:：-]?\s*/gu,
  // Day words, with a following time of day ("باچر العصر").
  /(?:بعد\s+)?(?:باچر|باجر|بكره|غدا|غداً|اليوم|هسة|هسه|الان|الآن)\s+(?:الصبح|العصر|مساء|مساءً|الليل|ليلاً|صباحا)(?=\s|$)/gu,
  /(?:بعد\s+)?(?:باچر|باجر|بكره|غدا|غداً|اليوم|هسة|هسه|الان|الآن|هالوقت)(?=\s|$)/gu,
  // Clock: "الساعة ٥ العصر", "٥ مساءً", "١٢ ونص".
  /(?:الساعة|الساعه)\s*[0-9\u0660-\u0669]{1,2}(?::[0-9\u0660-\u0669]{2})?\s*(?:الصبح|صباحا|صباحاً|العصر|مساء|مساءً|الليل|ليلاً)?/gu,
  /[0-9\u0660-\u0669]{1,2}(?::[0-9\u0660-\u0669]{2})?\s*(?:الصبح|صباحا|صباحاً|العصر|مساء|مساءً|الليل|ليلاً)/gu,
  // Durations: half/quarter, dual forms, then "number + unit".
  /(?:بعد|خلال)\s+(?:نص|نصف|ربع)\s+ساع[ةه]/gu,
  /(?:بعد|خلال)\s+(?:ساعتين|دقيقتين|يومين|اسبوعين|شهرين)/gu,
  /(?:بعد|خلال)\s+(?:[0-9\u0660-\u0669]{1,3}\s+)?(?:دقيق[ةه]|دقايق|دقائق|ساع[ةه]|ساعات|يوم|ايام|أيام|اسبوع|اسابيع|أسابيع|شهر|اشهر|أشهر)/gu,
  // Weekdays, numeric dates, end of workday, no-deadline phrases.
  /(?:يوم\s+)?(?:الاحد|الأحد|الاثنين|الثلاثاء|الاربعاء|الأربعاء|الخميس|الجمعة|الجمعه|السبت)(?:\s+(?:الجاي|الجايي|القادم|القادمة|القادمه))?/gu,
  /[0-9\u0660-\u0669]{4}\s*-\s*[0-9\u0660-\u0669]{1,2}\s*-\s*[0-9\u0660-\u0669]{1,2}/gu,
  /[0-9\u0660-\u0669]{1,2}\s*[\/.-]\s*[0-9\u0660-\u0669]{1,2}(?:\s*[\/.-]\s*[0-9\u0660-\u0669]{2,4})?/gu,
  /(?:اخر|آخر|نهاي[ةه])\s+(?:الدوام|النهار|اليوم)/gu,
  /(?:بلا|بدون|ماكو)\s+(?:موعد|ديدلاين|وقت)/gu,
  // Urgency words, then a half/quarter marker left behind by the clock.
  /(?:مستعجل[ةه]?|عاجل|ضروري|بسرع[ةه]|حيل\s+مهم|مهم\s+جدا|مهم\s+جداً)/gu,
  /(?:^|\s)(?:ونص|والربع|الا\s+ربع)(?=\s|$)/gu,
];

const HAS_ARABIC = /[\u0600-\u06FF]/;

function cleanTitle(text) {
  let out = ` ${text} `;
  for (const pattern of TITLE_NOISE) out = out.replace(pattern, ' ');
  if (HAS_ARABIC.test(text)) {
    for (const pattern of AR_TITLE_NOISE) out = out.replace(pattern, ' ');
  }
  out = out
    .replace(/\s+/g, ' ')
    .replace(/\s+([,.;:!?])/g, '$1')
    .replace(/[,;:.\-]+\s*$/g, '')
    .replace(/^[\s,.;:\-]+|[\s,.;:\-]+$/g, '')
    .trim();
  // Drop connector words left dangling by a removed date phrase.
  for (let pass = 0; pass < 4; pass += 1) {
    const next = out
      .replace(/[\s,;:.،؛\-]+$/g, '')
      .replace(/\b(?:by|on|at|before|until|due|deadline|for|around|the|and|then|no)\s*$/i, '')
      .replace(/(?:^|\s)(?:الساع[ةه]|على|علي|في|بعد|قبل|يوم|من|و|ال|عند|ل)\s*$/u, '')
      .trim();
    if (next === out) break;
    out = next;
  }
  if (!out) out = text.replace(/\s+/g, ' ').trim();
  if (out.length > 100) out = `${out.slice(0, 97)}…`;
  return out.charAt(0).toUpperCase() + out.slice(1);
}

/**
 * Resolves the deadline in a sentence to an absolute timestamp.
 * `base` is the user's wall clock expressed through UTC getters, so all the
 * arithmetic below stays in the user's own timezone.
 */
function parseWhen(lower, base, tzOffset, nowMs) {
  const todayMs = Date.UTC(base.getUTCFullYear(), base.getUTCMonth(), base.getUTCDate());
  const todayDow = base.getUTCDay();
  let explicit = null;
  let dayOffset = null;
  let hour = null;
  let minute = 0;
  let durationMs = null;

  const iso = lower.match(/\b(\d{4})-(\d{1,2})-(\d{1,2})\b/);
  if (iso) {
    explicit = { year: Number(iso[1]), month: Number(iso[2]) - 1, date: Number(iso[3]) };
  }

  if (!explicit) {
    const numeric = lower.match(/\b(\d{1,2})[\/.](\d{1,2})(?:[\/.](\d{2,4}))?\b/);
    if (numeric) {
      const first = Number(numeric[1]);
      const second = Number(numeric[2]);
      const dayNumber = first > 12 ? first : second;
      const monthIndex = first > 12 ? second - 1 : first - 1;
      let yearNumber = base.getUTCFullYear();
      if (numeric[3]) {
        const y = Number(numeric[3]);
        yearNumber = y < 100 ? 2000 + y : y;
      }
      explicit = {
        year: yearNumber,
        month: Math.min(11, Math.max(0, monthIndex)),
        date: Math.min(31, Math.max(1, dayNumber)),
      };
    }
  }

  if (!explicit) {
    const monthFirst = lower.match(new RegExp(`\\b(${MONTH_WORD})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b`));
    const dayFirst = lower.match(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(?:of\\s+)?(${MONTH_WORD})\\b`));
    if (monthFirst) {
      explicit = {
        year: base.getUTCFullYear(),
        month: MONTHS[monthFirst[1]],
        date: Math.min(31, Math.max(1, Number(monthFirst[2]))),
      };
    } else if (dayFirst) {
      explicit = {
        year: base.getUTCFullYear(),
        month: MONTHS[dayFirst[2]],
        date: Math.min(31, Math.max(1, Number(dayFirst[1]))),
      };
    }
  }

  if (!explicit) {
    const ordinal = lower.match(/\b(?:on|by|before|until|the)\s+(?:the\s+)?(\d{1,2})(?:st|nd|rd|th)\b/);
    if (ordinal) {
      const dayNumber = Math.min(31, Math.max(1, Number(ordinal[1])));
      let monthIndex = base.getUTCMonth();
      let yearNumber = base.getUTCFullYear();
      if (Date.UTC(yearNumber, monthIndex, dayNumber) < todayMs) {
        monthIndex += 1;
        if (monthIndex > 11) {
          monthIndex = 0;
          yearNumber += 1;
        }
      }
      const rolled = new Date(Date.UTC(yearNumber, monthIndex, dayNumber));
      explicit = { year: rolled.getUTCFullYear(), month: rolled.getUTCMonth(), date: rolled.getUTCDate() };
    }
  }

  if (!explicit) {
    const monthOnly = lower.match(new RegExp(`\\b(?:in|by|on|during|for)\\s+(?:the\\s+month\\s+of\\s+)?(${MONTH_WORD})\\b`));
    if (monthOnly) {
      explicit = { year: base.getUTCFullYear(), month: MONTHS[monthOnly[1]], date: 1 };
    }
  }

  const rel = lower.match(new RegExp(`\\bin\\s+(${COUNT_WORD})\\s+(minutes?|mins?|hours?|hrs?|days?|weeks?)\\b`));
  if (rel) {
    const token = rel[1].replace(/\s+/g, ' ');
    const count = /\d/.test(token) ? Number(token) : NUMBER_WORDS[token] ?? 3;
    const unit = rel[2];
    if (/^min/.test(unit)) durationMs = count * 60000;
    else if (/^h/.test(unit)) durationMs = count * 3600000;
    else if (/^d/.test(unit)) dayOffset = count;
    else if (/^w/.test(unit)) dayOffset = count * 7;
  }

  if (dayOffset === null && !explicit) {
    if (/\bday\s+after\s+tomorrow\b/.test(lower)) dayOffset = 2;
    else if (/\b(tomorrow|tmrw|tmrrw)\b/.test(lower)) dayOffset = 1;
    else if (/\b(today|tonight|this\s+(morning|afternoon|evening|night))\b/.test(lower)) dayOffset = 0;
  }

  if (dayOffset === null && !explicit) {
    const weekday =
      lower.match(new RegExp(`\\b(next|this|coming|on)\\s+(${WEEKDAY_WORD})\\b`)) ||
      lower.match(new RegExp(`\\b(${WEEKDAY_WORD})\\b`));
    if (weekday) {
      const prefix = weekday.length > 2 ? weekday[1] : null;
      const name = weekday.length > 2 ? weekday[2] : weekday[1];
      const target = WEEKDAYS[name];
      if (target !== undefined) {
        let diff = (target - todayDow + 7) % 7;
        if (prefix === 'next' && diff === 0) diff = 7;
        dayOffset = diff;
      }
    }
  }

  if (dayOffset === null && !explicit && /\b(end\s+of\s+(?:the\s+)?week|weekend|eow)\b/.test(lower)) {
    dayOffset = ((/\bweekend\b/.test(lower) ? 6 : 5) - todayDow + 7) % 7;
  }
  if (dayOffset === null && !explicit && /\bnext\s+week\b/.test(lower)) dayOffset = 7;
  if (dayOffset === null && !explicit && /\bnext\s+month\b/.test(lower)) {
    const next = new Date(Date.UTC(base.getUTCFullYear(), base.getUTCMonth() + 1, 1));
    explicit = { year: next.getUTCFullYear(), month: next.getUTCMonth(), date: 1 };
  }

  if (/\b(end\s+of\s+(?:the\s+)?day|end\s+of\s+(?:the\s+)?business|close\s+of\s+business|eod|cob)\b/.test(lower)) {
    hour = 17;
    if (dayOffset === null && !explicit) dayOffset = 0;
  }

  const meridiem = lower.match(/\b(\d{1,2})(?::(\d{2}))?\s*(a\.?m\.?|p\.?m\.?)\b/);
  if (meridiem) {
    const raw = Number(meridiem[1]) % 12;
    hour = /^p/.test(meridiem[3]) ? raw + 12 : raw;
    minute = meridiem[2] ? Number(meridiem[2]) : 0;
  } else {
    const clock = lower.match(/\b(\d{1,2}):(\d{2})\b/);
    if (clock) {
      hour = Math.min(23, Number(clock[1]));
      minute = Math.min(59, Number(clock[2]));
    }
  }

  if (hour === null) {
    if (/\b(noon|midday)\b/.test(lower)) hour = 12;
    else if (/\bmidnight\b/.test(lower)) hour = 0;
    else if (/\bmorning\b/.test(lower)) hour = 9;
    else if (/\bafternoon\b/.test(lower)) hour = 14;
    else if (/\b(evening|night|tonight)\b/.test(lower)) hour = 19;
  }

  if (hour === null) {
    const atHour = lower.match(/\b(?:at|by|around|before|until|@|from)\s+(\d{1,2})(?::(\d{2}))?\b/);
    if (atHour) {
      let value = Number(atHour[1]);
      if (value >= 1 && value <= 6) value += 12;
      if (value >= 0 && value <= 23) {
        hour = value;
        minute = atHour[2] ? Math.min(59, Number(atHour[2])) : 0;
      }
    }
  }

  const hasDate = Boolean(explicit) || dayOffset !== null;
  const hasTime = hour !== null;
  if (durationMs !== null && !hasDate && !hasTime) return nowMs + durationMs;
  if (!hasDate && !hasTime) return null;

  const dayMs = explicit
    ? Date.UTC(explicit.year, explicit.month, explicit.date)
    : todayMs + (dayOffset ?? 0) * 86400000;
  const hourFinal = hasTime ? Math.min(23, Math.max(0, hour)) : 18;
  const minuteFinal = hasTime ? Math.min(59, Math.max(0, minute)) : 0;
  let localMs = dayMs + hourFinal * 3600000 + minuteFinal * 60000;

  if (!explicit && dayOffset === null && hasTime && localMs <= base.getTime()) {
    localMs += 86400000;
  }
  if (explicit && !hasTime && localMs < base.getTime() - 12 * 3600000) {
    const bumped = new Date(Date.UTC(explicit.year + 1, explicit.month, explicit.date));
    localMs = bumped.getTime() + 18 * 3600000;
  }
  return localMs + tzOffset * 60000;
}

function heuristicParse(text, nowMs, tzOffset) {
  const raw = String(text || '').trim();
  const lower = ` ${raw.toLowerCase().replace(/\s+/g, ' ')} `;
  const folded = ` ${foldArabic(raw).replace(/\s+/g, ' ')} `;
  const base = new Date(nowMs - tzOffset * 60000);
  let dueAt = parseWhen(lower, base, tzOffset, nowMs);
  if (HAS_ARABIC.test(raw)) {
    // A mixed sentence may hold an English or an Arabic deadline; the Arabic
    // reader wins when it finds one, because it also understands the dialect.
    const arabicDue = parseWhenArabic(folded, base, tzOffset, nowMs);
    if (arabicDue !== null) dueAt = arabicDue;
  }
  const urgent =
    /\b(urgent|urgently|asap|immediately|right away|critical|do not forget|high priority)\b/.test(lower) ||
    /(?:مستعجل|عاجل|ضروري|بسرعه|حيل\s+مهم|مهم\s+جدا)/.test(folded);
  const low =
    /\b(low priority|no rush|whenever|someday|if possible)\b/.test(lower) ||
    /(?:مو\s+مستعجل|مو\s+ضروري|وقت\s+ما\s+تكدر|علي\s+راحتك|بعدين)/.test(folded);
  return {
    title: cleanTitle(raw),
    notes: null,
    dueAt,
    priority: urgent ? 'high' : low ? 'low' : 'normal',
    engine: 'local',
  };
}

function normalizeParse(parsed, fallback) {
  if (!parsed || typeof parsed !== 'object') return fallback;
  const title = str(parsed.title, 200) || fallback.title;
  const dueAt = toMs(parsed.dueAt);
  return {
    title,
    notes: parsed.notes ? str(parsed.notes, 500) : null,
    dueAt,
    priority: ['low', 'normal', 'high'].includes(parsed.priority) ? parsed.priority : 'normal',
    engine: 'ai',
  };
}

async function aiParse(env, text, nowMs, tzOffset) {
  const fallback = heuristicParse(text, nowMs, tzOffset);
  if (!env.OPENAI_API_KEY) return fallback;
  const local = localNow(nowMs, tzOffset);
  const localIso = local.toISOString().replace('Z', '');
  const offsetLabel = `${tzOffset} minutes (local = UTC - offset)`;
  try {
    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        authorization: `Bearer ${env.OPENAI_API_KEY}`,
      },
      body: JSON.stringify({
        model: 'gpt-4o-mini',
        temperature: 0.1,
        response_format: { type: 'json_object' },
        messages: [
          {
            role: 'system',
            content: [
              'You turn a spoken or typed request into exactly one task for a task manager.',
              'The speaker usually talks Iraqi Arabic (Baghdad dialect) and may mix in English words. Understand the meaning, not just the words.',
              `The user's current local time is ${localIso} (ISO, no timezone suffix). Their timezone offset is ${offsetLabel}.`,
              'Reply with JSON only: {"title": string, "notes": string|null, "dueAt": string|null, "priority": "low"|"normal"|"high"}.',
              'Rules:',
              '- title: a short imperative phrase (max 80 chars) with no date or time words.',
              '- Write the title in the language the user spoke: Iraqi Arabic stays in Arabic script, English stays English. Never translate one into the other.',
              '- dueAt: ISO 8601 in UTC ending with Z, resolved from relative words.',
              '- Iraqi Arabic time words you must resolve: باچر / باجر / بكرة = tomorrow, بعد باچر = day after tomorrow, هسة = now, اليوم = today, بعد ساعة = in one hour, بعد نص ساعة = in 30 minutes, بعد ربع ساعة = in 15 minutes, بعد يومين = in two days, الساعة ٥ العصر = 5pm today, الساعة ٩ الصبح = 9am, الخميس الجاي = next Thursday, آخر الدوام = end of the workday (17:00).',
              '- When only a date is given, use 18:00 local time. When only a time is given and it already passed today, use tomorrow.',
              '- If no deadline is implied at all, dueAt must be null. Never invent a deadline. بلا موعد / ماكو موعد / بدون موعد mean no deadline.',
              '- notes: extra detail from the request, or null (same language rule as the title).',
              '- priority: "high" when it sounds urgent (مستعجل، عاجل، ضروري، بسرعة, urgent, asap), "low" for مو مستعجل / no rush, otherwise "normal".',
            ].join('\n'),
          },
          { role: 'user', content: text },
        ],
      }),
    });
    if (!res.ok) {
      const status = res.status;
      const detail = await res.text().catch(() => '');
      console.log('AI parse failed', status, detail.slice(0, 200));
      return {
        ...fallback,
        aiError: status === 429 ? 'credits' : status === 401 || status === 403 ? 'auth' : 'unavailable',
      };
    }
    const data = await res.json();
    const content = data?.choices?.[0]?.message?.content || '{}';
    return normalizeParse(JSON.parse(content), fallback);
  } catch (err) {
    console.log('AI parse fallback', String(err));
    return { ...fallback, aiError: 'unavailable' };
  }
}

on('POST', 'api/capture/parse', withUser(async ({ env, request, user }) => {
  if (!(await allowRequest(env, `ai:${user.id}`, 60, 60 * 60 * 1000))) {
    return bad('You reached the hourly limit for AI requests. Type the task instead.', 429);
  }
  let body = {};
  try {
    body = await request.json();
  } catch {
    body = {};
  }
  const text = str(body.text, 1000);
  if (!text) return bad('Say or type what you would like to do.');
  const nowMs = toMs(body.now) || Date.now();
  const tzOffset = Number.isFinite(Number(body.tzOffset)) ? Number(body.tzOffset) : 0;
  const parsed = await aiParse(env, text, nowMs, tzOffset);
  return json({ text, parsed });
}));

on('POST', 'api/capture', withUser(async ({ env, request, user }) => {
  if (!(await allowRequest(env, `ai:${user.id}`, 60, 60 * 60 * 1000))) {
    return bad('You reached the hourly limit for AI requests. Type the task instead.', 429);
  }
  let body = {};
  try {
    body = await request.json();
  } catch {
    body = {};
  }
  const text = str(body.text, 1000);
  if (!text) return bad('Say or type what you would like to do.');

  const nowMs = toMs(body.now) || Date.now();
  const tzOffset = Number.isFinite(Number(body.tzOffset)) ? Number(body.tzOffset) : 0;
  const parsed = await aiParse(env, text, nowMs, tzOffset);

  const id = crypto.randomUUID();
  await run(
    env,
    'INSERT INTO tasks (id, user_id, group_id, created_by, title, notes, due_at, priority, status, source, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    id,
    user.id,
    null,
    user.id,
    parsed.title,
    parsed.notes,
    parsed.dueAt,
    parsed.priority,
    'open',
    'voice',
    Date.now(),
  );
  const row = await first(env, `${TASK_SELECT} WHERE t.id = ?`, id);
  return json({ task: taskOut(row), parsed }, 201);
}));

on('POST', 'api/transcribe', withUser(async ({ env, request, user }) => {
  if (!(await allowRequest(env, `ai:${user.id}`, 60, 60 * 60 * 1000))) {
    return bad('You reached the hourly limit for AI requests. Type the task instead.', 429);
  }
  if (!env.OPENAI_API_KEY) {
    return bad('Server transcription needs an OPENAI_API_KEY. Use a browser with speech recognition, or type the task.', 501);
  }
  const length = Number(request.headers.get('content-length') || 0);
  if (length > MAX_BODY_BYTES) return bad('Recording is too large.', 413);
  let form;
  try {
    form = await request.formData();
  } catch {
    return bad('Expected an audio upload.');
  }
  const audio = form.get('audio');
  if (!audio || typeof audio === 'string') return bad('No audio was uploaded.');

  // The speaker is Iraqi, so the recording is usually Iraqi Arabic with a few
  // English words. The hint keeps the model from transliterating or translating.
  const requested = String(form.get('lang') || '').trim();
  const language = /^ar/i.test(requested) ? 'ar' : /^en/i.test(requested) ? 'en' : null;
  const prompt =
    language === 'ar'
      ? 'المتحدث عراقي يتكلم باللهجة العراقية. اكتب النص بالحروف العربية كما قيل تماماً، مع كلمات المواعيد مثل باچر، هسة، الساعة، بعد ساعة.'
      : 'A short task dictated by an operator, sometimes with a deadline.';

  const out = new FormData();
  out.append('file', audio, 'clip.webm');
  out.append('model', 'gpt-4o-mini-transcribe');
  if (language) out.append('language', language);
  out.append('prompt', prompt);

  let res = await fetch('https://api.openai.com/v1/audio/transcriptions', {
    method: 'POST',
    headers: { authorization: `Bearer ${env.OPENAI_API_KEY}` },
    body: out,
  });
  if (!res.ok) {
    const retry = new FormData();
    retry.append('file', audio, 'clip.webm');
    retry.append('model', 'whisper-1');
    if (language) retry.append('language', language);
    retry.append('prompt', prompt);
    res = await fetch('https://api.openai.com/v1/audio/transcriptions', {
      method: 'POST',
      headers: { authorization: `Bearer ${env.OPENAI_API_KEY}` },
      body: retry,
    });
  }
  if (!res.ok) {
    if (res.status === 429) {
      return bad('The transcription service has no credits left. Add credits to OpenAI, or type the task instead.', 503);
    }
    return bad('The transcription service is unavailable right now.', 502);
  }
  const data = await res.json();
  return json({ text: String(data.text || '').trim() });
}));

/* ----------------------------------------------------------------- groups */

async function membership(env, groupId, userId) {
  return first(env, 'SELECT * FROM group_members WHERE group_id = ? AND user_id = ?', groupId, userId);
}

function canManage(member, group, userId) {
  return group.owner_id === userId || member.role === 'admin';
}

on('GET', 'api/groups', withUser(async ({ env, user }) => {
  const rows = await all(
    env,
    `SELECT g.*, m.role AS role,
       (SELECT COUNT(*) FROM group_members gm WHERE gm.group_id = g.id) AS member_count,
       (SELECT COUNT(*) FROM tasks t WHERE t.group_id = g.id AND t.status = 'open') AS open_tasks
     FROM groups g
     JOIN group_members m ON m.group_id = g.id
     WHERE m.user_id = ?
     ORDER BY g.created_at ASC`,
    user.id,
  );
  return json({
    groups: rows.map((row) => ({
      id: row.id,
      name: row.name,
      inviteCode: row.invite_code,
      ownerId: row.owner_id,
      role: row.role,
      memberCount: row.member_count,
      openTasks: row.open_tasks,
      createdAt: row.created_at,
    })),
  });
}));

on('POST', 'api/groups', withUser(async ({ env, request, user }) => {
  let body = {};
  try {
    body = await request.json();
  } catch {
    body = {};
  }
  const name = str(body.name, 60);
  if (!name) return bad('Give the team a name.');
  const id = crypto.randomUUID();
  const inviteCode = randomCode(8);
  const now = Date.now();
  await run(env, 'INSERT INTO groups (id, name, invite_code, owner_id, created_at) VALUES (?, ?, ?, ?, ?)', id, name, inviteCode, user.id, now);
  await run(env, "INSERT INTO group_members (group_id, user_id, role, joined_at) VALUES (?, ?, 'admin', ?)", id, user.id, now);
  await run(
    env,
    'INSERT INTO messages (id, group_id, user_id, body, kind, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    crypto.randomUUID(),
    id,
    user.id,
    `created the team “${name}”.`,
    'system',
    now,
  );
  return json({ group: { id, name, inviteCode, ownerId: user.id, role: 'admin', memberCount: 1, openTasks: 0, createdAt: now } }, 201);
}));

on('POST', 'api/groups/join', withUser(async ({ env, request, user }) => {
  let body = {};
  try {
    body = await request.json();
  } catch {
    body = {};
  }
  const code = str(body.code, 30).toUpperCase();
  if (!code) return bad('Enter an invite code.');
  const group = await first(env, 'SELECT * FROM groups WHERE invite_code = ?', code);
  if (!group) return bad('That invite code does not match a team.', 404);
  const existing = await membership(env, group.id, user.id);
  if (!existing) {
    const now = Date.now();
    await run(env, "INSERT INTO group_members (group_id, user_id, role, joined_at) VALUES (?, ?, 'member', ?)", group.id, user.id, now);
    await run(
      env,
      'INSERT INTO messages (id, group_id, user_id, body, kind, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      crypto.randomUUID(),
      group.id,
      user.id,
      'joined the team.',
      'system',
      now,
    );
  }
  return json({ group: { id: group.id, name: group.name } });
}));

async function loadGroup(env, groupId, userId) {
  const group = await first(env, 'SELECT * FROM groups WHERE id = ?', groupId);
  if (!group) return { error: bad('Team not found.', 404) };
  const member = await membership(env, groupId, userId);
  if (!member) return { error: bad('You are not a member of this team.', 403) };
  return { group, member };
}

on('GET', 'api/groups/:id', withUser(async ({ env, params, user }) => {
  const { group, member, error } = await loadGroup(env, params.id, user.id);
  if (error) return error;
  const members = await all(
    env,
    `SELECT u.id, u.name, u.email, u.picture, u.profile_code, m.role, m.joined_at
     FROM group_members m JOIN users u ON u.id = m.user_id
     WHERE m.group_id = ?
     ORDER BY (m.role = 'admin') DESC, m.joined_at ASC`,
    group.id,
  );
  const tasks = await all(
    env,
    `SELECT t.*, u.name AS assignee_name, u.profile_code AS assignee_code
     FROM tasks t JOIN users u ON u.id = t.user_id
     WHERE t.group_id = ?
     ORDER BY (t.status = 'done'), (t.due_at IS NULL), t.due_at ASC, t.created_at DESC`,
    group.id,
  );
  return json({
    group: {
      id: group.id,
      name: group.name,
      inviteCode: group.invite_code,
      ownerId: group.owner_id,
      role: member.role,
      isAdmin: canManage(member, group, user.id),
      memberCount: members.length,
      createdAt: group.created_at,
    },
    members: members.map(memberOut),
    tasks: tasks.map(taskOut),
  });
}));

on('PATCH', 'api/groups/:id', withUser(async ({ env, params, request, user }) => {
  const { group, member, error } = await loadGroup(env, params.id, user.id);
  if (error) return error;
  if (!canManage(member, group, user.id)) return bad('Only team admins can change this.', 403);
  let body = {};
  try {
    body = await request.json();
  } catch {
    body = {};
  }
  const name = str(body.name, 60);
  if (name) await run(env, 'UPDATE groups SET name = ? WHERE id = ?', name, group.id);
  return json({ ok: true });
}));

on('POST', 'api/groups/:id/members', withUser(async ({ env, params, request, user }) => {
  const { group, member, error } = await loadGroup(env, params.id, user.id);
  if (error) return error;
  if (!canManage(member, group, user.id)) return bad('Only team admins can add people.', 403);
  let body = {};
  try {
    body = await request.json();
  } catch {
    body = {};
  }
  const code = str(body.profileCode, 30).toUpperCase();
  if (!code) return bad('Enter a profile code.');
  const target = await first(env, 'SELECT * FROM users WHERE UPPER(profile_code) = ?', code);
  if (!target) return bad('No operator has that profile code.', 404);
  const existing = await membership(env, group.id, target.id);
  if (existing) return bad('That operator is already in the team.', 409);
  const now = Date.now();
  await run(env, "INSERT INTO group_members (group_id, user_id, role, joined_at) VALUES (?, ?, 'member', ?)", group.id, target.id, now);
  await run(
    env,
    'INSERT INTO messages (id, group_id, user_id, body, kind, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    crypto.randomUUID(),
    group.id,
    user.id,
    `added ${target.name} to the team.`,
    'system',
    now,
  );
  return json({ member: memberOut({ ...target, role: 'member', joined_at: now }) }, 201);
}));

on('PATCH', 'api/groups/:id/members/:userId', withUser(async ({ env, params, request, user }) => {
  const { group, member, error } = await loadGroup(env, params.id, user.id);
  if (error) return error;
  if (group.owner_id !== user.id) return bad('Only the team owner can change roles.', 403);
  if (params.userId === group.owner_id) return bad('The owner is always an admin.', 400);
  let body = {};
  try {
    body = await request.json();
  } catch {
    body = {};
  }
  const role = body.role === 'admin' ? 'admin' : 'member';
  const target = await membership(env, group.id, params.userId);
  if (!target) return bad('That person is not in this team.', 404);
  await run(env, 'UPDATE group_members SET role = ? WHERE group_id = ? AND user_id = ?', role, group.id, params.userId);
  return json({ ok: true, role });
}));

on('DELETE', 'api/groups/:id/members/:userId', withUser(async ({ env, params, user }) => {
  const { group, member, error } = await loadGroup(env, params.id, user.id);
  if (error) return error;
  const isSelf = params.userId === user.id;
  if (!isSelf && !canManage(member, group, user.id)) return bad('Only team admins can remove people.', 403);
  if (params.userId === group.owner_id) return bad('The owner cannot leave their own team.', 400);
  await run(env, 'DELETE FROM group_members WHERE group_id = ? AND user_id = ?', group.id, params.userId);
  return json({ ok: true });
}));

on('GET', 'api/groups/:id/messages', withUser(async ({ env, params, url, user }) => {
  const { group, error } = await loadGroup(env, params.id, user.id);
  if (error) return error;
  const after = Number(url.searchParams.get('after') || 0) || 0;
  const rows = after
    ? await all(
        env,
        `SELECT m.*, u.name AS user_name, u.picture AS user_picture, u.profile_code AS user_code,
                a.duration_ms AS audio_ms
         FROM messages m JOIN users u ON u.id = m.user_id
         LEFT JOIN attachments a ON m.kind = 'voice' AND a.id = m.body
         WHERE m.group_id = ? AND m.created_at > ?
         ORDER BY m.created_at ASC LIMIT 200`,
        group.id,
        after,
      )
    : await all(
        env,
        `SELECT * FROM (
           SELECT m.*, u.name AS user_name, u.picture AS user_picture, u.profile_code AS user_code,
                  a.duration_ms AS audio_ms
           FROM messages m JOIN users u ON u.id = m.user_id
           LEFT JOIN attachments a ON m.kind = 'voice' AND a.id = m.body
           WHERE m.group_id = ?
           ORDER BY m.created_at DESC LIMIT 100
         ) ORDER BY created_at ASC`,
        group.id,
      );
  return json({
    messages: rows.map((row) => ({
      id: row.id,
      body: row.body,
      kind: row.kind,
      createdAt: row.created_at,
      durationMs: row.kind === 'voice' ? row.audio_ms ?? null : null,
      user: {
        id: row.user_id,
        name: row.user_name,
        picture: row.user_picture,
        profileCode: row.user_code,
      },
    })),
  });
}));

on('POST', 'api/groups/:id/messages', withUser(async ({ env, params, request, user }) => {
  const { group, error } = await loadGroup(env, params.id, user.id);
  if (error) return error;
  let body = {};
  try {
    body = await request.json();
  } catch {
    body = {};
  }
  const text = str(body.body, 2000);
  if (!text) return bad('Write a message first.');
  const id = crypto.randomUUID();
  const now = Date.now();
  await run(env, 'INSERT INTO messages (id, group_id, user_id, body, kind, created_at) VALUES (?, ?, ?, ?, ?, ?)', id, group.id, user.id, text, 'chat', now);
  return json(
    {
      message: {
        id,
        body: text,
        kind: 'chat',
        createdAt: now,
        user: { id: user.id, name: user.name, picture: user.picture, profileCode: user.profile_code },
      },
    },
    201,
  );
}));

/* ------------------------------------------------------- stickers / voice */

const STICKER_KEYS = new Set(['wave', 'thumb', 'heart', 'star', 'check', 'clock', 'coffee', 'fire', 'party']);
const MAX_VOICE_BYTES = 700000;
// Uploaded stickers are kept as attachments; base64 costs a third more.
const MAX_STICKER_BYTES = 550000;
const IMAGE_MIME = /^image\/(png|jpe?g|webp|gif)$/i;

function toBase64(bytes) {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function fromBase64(text) {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function chatMessage(id, body, kind, now, user, durationMs = null) {
  return {
    id,
    body,
    kind,
    createdAt: now,
    durationMs,
    user: { id: user.id, name: user.name, picture: user.picture, profileCode: user.profile_code },
  };
}

on('POST', 'api/groups/:id/stickers', withUser(async ({ env, params, request, user }) => {
  const { group, error } = await loadGroup(env, params.id, user.id);
  if (error) return error;
  let body = {};
  try {
    body = await request.json();
  } catch {
    body = {};
  }
  const sticker = str(body.sticker, 30);
  if (!STICKER_KEYS.has(sticker)) return bad('Pick a sticker from the tray.');
  const id = crypto.randomUUID();
  const now = Date.now();
  await run(
    env,
    'INSERT INTO messages (id, group_id, user_id, body, kind, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    id,
    group.id,
    user.id,
    sticker,
    'sticker',
    now,
  );
  return json({ message: chatMessage(id, sticker, 'sticker', now, user) }, 201);
}));

// A member's own sticker: the message body is "img:<attachment id>:<size in px>".
on('POST', 'api/groups/:id/stickers/upload', withUser(async ({ env, params, request, user }) => {
  const { group, error } = await loadGroup(env, params.id, user.id);
  if (error) return error;
  const length = Number(request.headers.get('content-length') || 0);
  if (length > MAX_STICKER_BYTES + 8192) return bad('That sticker file is too large. Use a file under 500 KB.', 413);
  let form;
  try {
    form = await request.formData();
  } catch {
    return bad('Expected a picture or GIF.');
  }
  const image = form.get('image');
  if (!image || typeof image === 'string') return bad('No picture was uploaded.');
  if (!image.size) return bad('That file was empty. Try another one.');
  if (image.size > MAX_STICKER_BYTES) return bad('That sticker file is too large. Use a file under 500 KB.', 413);
  const mime = (image.type || '').toLowerCase();
  if (!IMAGE_MIME.test(mime)) return bad('Stickers must be a PNG, JPEG, WEBP or GIF file.');
  const scale = Math.round(Math.min(280, Math.max(70, Number(form.get('scale')) || 150)));

  const bytes = new Uint8Array(await image.arrayBuffer());
  const attachmentId = crypto.randomUUID();
  const messageId = crypto.randomUUID();
  const body = `img:${attachmentId}:${scale}`;
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare(
      'INSERT INTO attachments (id, group_id, user_id, mime, data, bytes, duration_ms, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    ).bind(attachmentId, group.id, user.id, mime, toBase64(bytes), bytes.length, null, now),
    env.DB.prepare('INSERT INTO messages (id, group_id, user_id, body, kind, created_at) VALUES (?, ?, ?, ?, ?, ?)').bind(
      messageId,
      group.id,
      user.id,
      body,
      'sticker',
      now,
    ),
  ]);
  return json({ message: chatMessage(messageId, body, 'sticker', now, user) }, 201);
}));

on('POST', 'api/groups/:id/voice', withUser(async ({ env, params, request, user }) => {
  const { group, error } = await loadGroup(env, params.id, user.id);
  if (error) return error;
  const length = Number(request.headers.get('content-length') || 0);
  if (length > MAX_VOICE_BYTES + 4096) return bad('That voice note is too long. Keep it under about three minutes.', 413);
  let form;
  try {
    form = await request.formData();
  } catch {
    return bad('Expected a voice recording.');
  }
  const audio = form.get('audio');
  if (!audio || typeof audio === 'string') return bad('No recording was uploaded.');
  if (!audio.size) return bad('The recording was empty. Try again.');
  if (audio.size > MAX_VOICE_BYTES) return bad('That voice note is too long. Keep it under about three minutes.', 413);

  const mime = /^audio\/[a-z0-9.+-]+$/i.test(audio.type || '') ? audio.type : 'audio/webm';
  const duration = Math.max(0, Math.min(600000, Number(form.get('duration')) || 0));
  const bytes = new Uint8Array(await audio.arrayBuffer());
  const attachmentId = crypto.randomUUID();
  const messageId = crypto.randomUUID();
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare(
      'INSERT INTO attachments (id, group_id, user_id, mime, data, bytes, duration_ms, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    ).bind(attachmentId, group.id, user.id, mime, toBase64(bytes), bytes.length, duration, now),
    env.DB.prepare('INSERT INTO messages (id, group_id, user_id, body, kind, created_at) VALUES (?, ?, ?, ?, ?, ?)').bind(
      messageId,
      group.id,
      user.id,
      attachmentId,
      'voice',
      now,
    ),
  ]);
  return json({ message: chatMessage(messageId, attachmentId, 'voice', now, user, duration) }, 201);
}));

on('GET', 'api/attachments/:id', withUser(async ({ env, params, user }) => {
  const row = await first(env, 'SELECT * FROM attachments WHERE id = ?', params.id);
  if (!row) return bad('That file was not found.', 404);
  const member = await membership(env, row.group_id, user.id);
  if (!member) return bad('You are not a member of this team.', 403);
  return new Response(fromBase64(row.data), {
    headers: {
      'content-type': row.mime || 'audio/webm',
      'content-length': String(row.bytes || 0),
      'cache-control': 'private, max-age=604800',
    },
  });
}));

on('POST', 'api/groups/:id/tasks', withUser(async ({ env, params, request, user }) => {
  const { group, member, error } = await loadGroup(env, params.id, user.id);
  if (error) return error;
  if (!canManage(member, group, user.id)) return bad('Only team admins can assign tasks.', 403);
  let body = {};
  try {
    body = await request.json();
  } catch {
    body = {};
  }
  const title = str(body.title, 200);
  if (!title) return bad('A task needs a title.');
  const dueAt = toMs(body.dueAt);
  const priority = ['low', 'normal', 'high'].includes(body.priority) ? body.priority : 'normal';
  const requested = Array.isArray(body.assigneeIds) ? body.assigneeIds.filter((v) => typeof v === 'string') : [];
  const assignees = requested.length ? requested : [user.id];

  const members = await all(env, 'SELECT user_id FROM group_members WHERE group_id = ?', group.id);
  const allowed = new Set(members.map((m) => m.user_id));
  const targets = assignees.filter((id) => allowed.has(id));
  if (!targets.length) return bad('Pick at least one team member.');

  const now = Date.now();
  const created = [];
  const statements = [];
  for (const targetId of targets) {
    const id = crypto.randomUUID();
    created.push(id);
    statements.push(
      env.DB.prepare(
        'INSERT INTO tasks (id, user_id, group_id, created_by, title, notes, due_at, priority, status, source, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      ).bind(id, targetId, group.id, user.id, title, str(body.notes, 1000) || null, dueAt, priority, 'open', 'team', now),
    );
  }
  const names = await all(
    env,
    `SELECT name FROM users WHERE id IN (${targets.map(() => '?').join(',')})`,
    ...targets,
  );
  const list = names.map((n) => n.name).join(', ');
  statements.push(
    env.DB.prepare('INSERT INTO messages (id, group_id, user_id, body, kind, created_at) VALUES (?, ?, ?, ?, ?, ?)').bind(
      crypto.randomUUID(),
      group.id,
      user.id,
      `assigned “${title}” to ${list}.`,
      'task',
      now,
    ),
  );
  await env.DB.batch(statements);
  return json({ created: created.length }, 201);
}));

/* ------------------------------------------------------------------ entry */

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const pathname = url.pathname.replace(/^\/+/, '');

    const isApi = pathname.startsWith('api/') || pathname.startsWith('auth/');
    if (!isApi) {
      if (env.ASSETS) return env.ASSETS.fetch(request);
      return new Response('DBS Operations API. The app is served by Vite during development.', {
        status: 200,
        headers: { 'content-type': 'text/plain; charset=utf-8' },
      });
    }

    let route = null;
    let params = null;
    for (const candidate of routes) {
      if (candidate.method !== request.method) continue;
      const match = candidate.regex.exec(pathname);
      if (match) {
        route = candidate;
        params = {};
        candidate.keys.forEach((key, i) => {
          params[key] = decodeURIComponent(match[i + 1]);
        });
        break;
      }
    }
    if (!route) return json({ error: 'Not found' }, 404);

    try {
      await ensureSchema(env);
    } catch (err) {
      console.error('schema error', err);
      return json({ error: 'The database is not available on this deployment.' }, 503);
    }

    try {
      return await route.handler({ request, env, url, params });
    } catch (err) {
      console.error('handler error', pathname, err);
      return json({ error: 'Something went wrong on our side.' }, 500);
    }
  },
};
