import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  api,
  ApiError,
  restoreSessionToken,
  setSessionToken,
  type Config,
  type Group,
  type Task,
  type ThemePref,
  type User,
} from './lib/api';
import { formatDue, sameDay } from './lib/format';
import { readLeadMinutes, showSystemNotification } from './lib/notify';
import { LoginPage } from './pages/Login';
import { HomePage } from './pages/Home';
import { TasksPage } from './pages/Tasks';
import { TeamsPage } from './pages/Teams';
import { TeamPage } from './pages/Team';
import { ProfilePage } from './pages/Profile';
import { TaskEditor } from './components/TaskEditor';
import { ToastStack, type ToastItem, type ToastTone } from './components/ui';
import { Header } from './components/Header';
import { IconHome, IconList, IconUser, IconUsers } from './components/icons';

function usePath() {
  const [path, setPath] = useState(() => window.location.pathname);
  useEffect(() => {
    const update = () => setPath(window.location.pathname);
    window.addEventListener('popstate', update);
    return () => window.removeEventListener('popstate', update);
  }, []);
  return path;
}

function navigate(to: string) {
  if (window.location.pathname === to) return;
  window.history.pushState({}, '', to);
  window.dispatchEvent(new PopStateEvent('popstate'));
  window.scrollTo(0, 0);
}

const MOBILE_NAV = [
  { to: '/', label: 'Home', icon: IconHome },
  { to: '/tasks', label: 'Tasks', icon: IconList },
  { to: '/teams', label: 'Teams', icon: IconUsers },
  { to: '/profile', label: 'Profile', icon: IconUser },
];

export default function App() {
  const [booted, setBooted] = useState(false);
  const [config, setConfig] = useState<Config | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [groups, setGroups] = useState<Group[]>([]);
  const [theme, setTheme] = useState<ThemePref>('system');
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [editor, setEditor] = useState<{ open: boolean; task: Task | null }>({ open: false, task: null });
  const [loginError, setLoginError] = useState<string | null>(null);
  const [leadMinutes, setLeadMinutes] = useState<number>(readLeadMinutes);
  const path = usePath();
  const toastId = useRef(0);

  const notify = useCallback((message: string, tone: ToastTone = 'default', detail?: string) => {
    const id = toastId.current + 1;
    toastId.current = id;
    setToasts((prev) => [...prev.slice(-2), { id, message, tone, detail }]);
    window.setTimeout(
      () => setToasts((prev) => prev.filter((item) => item.id !== id)),
      tone === 'reminder' ? 9000 : 4800,
    );
  }, []);

  const dismissToast = useCallback((id: number) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const refresh = useCallback(async () => {
    try {
      const [taskRes, groupRes] = await Promise.all([api.tasks(), api.groups()]);
      setTasks(taskRes.tasks);
      setGroups(groupRes.groups);
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) {
        setSessionToken(null);
        setUser(null);
      }
    }
  }, []);

  useEffect(() => {
    let alive = true;
    restoreSessionToken();
    (async () => {
      try {
        const [cfg, me] = await Promise.all([api.config(), api.me()]);
        if (!alive) return;
        setConfig(cfg);
        setUser(me.user);
      } catch {
        if (!alive) return;
        setConfig({ google: false, demo: true, ai: false, appName: 'DBS Operations' });
      } finally {
        if (alive) setBooted(true);
      }
    })();
    return () => {
      alive = false;
    };
  }, []);

  /* The Google handshake finishes in a popup (or another tab) and posts the
     session back here, because the app may be framed and Google will not render
     in a frame. */
  useEffect(() => {
    const complete = async (token: string) => {
      setSessionToken(token);
      try {
        const me = await api.me();
        if (me.user) {
          setLoginError(null);
          setUser(me.user);
          setTheme(me.user.theme);
          navigate('/');
        } else {
          setLoginError('That sign-in has expired. Please try again.');
        }
      } catch {
        setLoginError('Signed in, but the workspace did not load. Reload the page.');
      }
    };

    const onMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      const data = event.data as { type?: unknown; token?: unknown; message?: unknown } | null;
      if (!data || typeof data.type !== 'string') return;
      if (data.type === 'dbs:auth-token' && typeof data.token === 'string' && data.token) {
        void complete(data.token);
      }
      if (data.type === 'dbs:auth-error') {
        setLoginError(typeof data.message === 'string' ? data.message : 'Google sign-in did not finish.');
      }
    };

    const onStorage = (event: StorageEvent) => {
      if (event.key === 'dbs.token' && event.newValue) void complete(event.newValue);
    };

    window.addEventListener('message', onMessage);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener('message', onMessage);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  useEffect(() => {
    if (user) {
      setTheme(user.theme);
      void refresh();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id, refresh]);

  useEffect(() => {
    const apply = () => {
      const dark =
        theme === 'dark' || (theme === 'system' && window.matchMedia('(prefers-color-scheme: dark)').matches);
      document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    };
    apply();
    try {
      localStorage.setItem('dbs.theme', theme);
    } catch {
      /* storage may be blocked */
    }
    if (theme !== 'system') return;
    const query = window.matchMedia('(prefers-color-scheme: dark)');
    query.addEventListener('change', apply);
    return () => query.removeEventListener('change', apply);
  }, [theme]);

  /* ------------------------------------------------------------ reminders */

  useEffect(() => {
    if (!('serviceWorker' in navigator)) return;
    void navigator.serviceWorker.register('/sw.js').catch(() => undefined);
  }, []);

  const notifyRef = useRef(notify);
  useEffect(() => {
    notifyRef.current = notify;
  }, [notify]);

  useEffect(() => {
    if (!user) return;
    let fired: string[] = [];
    try {
      fired = JSON.parse(localStorage.getItem('dbs.notified') || '[]');
    } catch {
      fired = [];
    }
    const seen = new Set(fired);

    const check = () => {
      const now = Date.now();
      let changed = false;
      for (const task of tasks) {
        if (task.status !== 'open' || !task.dueAt) continue;
        const remaining = task.dueAt - now;
        if (remaining > leadMinutes * 60000 || remaining < -24 * 60 * 60 * 1000) continue;
        const key = `${task.id}:${task.dueAt}`;
        if (seen.has(key)) continue;
        seen.add(key);
        changed = true;
        const detail = remaining < 0 ? `“${task.title}” is ${formatDue(task.dueAt, now)}` : `“${task.title}” is due ${formatDue(task.dueAt, now)}`;
        notifyRef.current('Task reminder', 'reminder', detail);
        void showSystemNotification('DBS Operations reminder', detail, key);
      }
      if (changed) {
        try {
          localStorage.setItem('dbs.notified', JSON.stringify([...seen].slice(-300)));
        } catch {
          /* ignore */
        }
      }
    };

    check();
    const timer = window.setInterval(check, 60000);
    return () => window.clearInterval(timer);
  }, [tasks, user, leadMinutes]);

  useEffect(() => {
    if (!user || tasks.length === 0) return;
    const key = `dbs.digest:${user.id}:${new Date().toDateString()}`;
    try {
      if (localStorage.getItem(key)) return;
    } catch {
      return;
    }
    const now = Date.now();
    const dueToday = tasks.filter((task) => task.status === 'open' && task.dueAt && sameDay(task.dueAt, now)).length;
    const overdue = tasks.filter((task) => task.status === 'open' && task.dueAt && task.dueAt < now).length;
    if (!dueToday && !overdue) return;
    try {
      localStorage.setItem(key, '1');
    } catch {
      /* ignore */
    }
    notify('Today at a glance', 'reminder', `${dueToday} due today · ${overdue} overdue`);
  }, [user, tasks, notify]);

  /* -------------------------------------------------------------- actions */

  const changeTheme = (pref: ThemePref) => {
    setTheme(pref);
    if (user) {
      setUser({ ...user, theme: pref });
      void api.updateMe({ theme: pref }).catch(() => undefined);
    }
  };

  const toggleTask = async (task: Task) => {
    const status = task.status === 'done' ? 'open' : 'done';
    setTasks((prev) =>
      prev.map((item) =>
        item.id === task.id ? { ...item, status, completedAt: status === 'done' ? Date.now() : null } : item,
      ),
    );
    try {
      await api.updateTask(task.id, { status });
      if (status === 'done') notify('One down', 'success', task.title);
    } catch {
      setTasks((prev) => prev.map((item) => (item.id === task.id ? task : item)));
      notify('Could not update that task', 'error');
    }
  };

  const openTask = (task: Task) => {
    if (task.userId && user && task.userId !== user.id) {
      notify('This task belongs to a teammate', 'default', `${task.assigneeName || 'Another member'} can close it.`);
      return;
    }
    setEditor({ open: true, task });
  };

  const signOut = async () => {
    try {
      await api.logout();
    } catch {
      /* ignore */
    }
    setSessionToken(null);
    setUser(null);
    setTasks([]);
    setGroups([]);
    navigate('/');
  };

  const handleAuthenticated = (nextUser: User) => {
    setUser(nextUser);
    setTheme(nextUser.theme);
    navigate('/');
  };

  const enableNotifications = async () => {
    if (typeof Notification === 'undefined') {
      notify('This browser has no notification support', 'error');
      return;
    }
    const result = await Notification.requestPermission();
    if (result === 'granted') {
      notify('Phone reminders are on', 'success', 'You will be warned before a deadline.');
      await showSystemNotification(
        'DBS Operations',
        'Phone reminders are working. We will warn you before a deadline.',
        `test:${Date.now()}`,
      );
    } else {
      notify('Notifications stayed off', 'default', 'In-app reminders still work.');
    }
  };

  const changeLead = (minutes: number) => {
    setLeadMinutes(minutes);
    try {
      localStorage.setItem('dbs.lead', String(minutes));
    } catch {
      /* storage may be blocked */
    }
  };

  const teamId = useMemo(() => {
    const match = /^\/teams\/([^/]+)\/?$/.exec(path);
    return match ? decodeURIComponent(match[1]) : null;
  }, [path]);

  const activeNav = teamId ? '/teams' : path;

  /* ----------------------------------------------------------------- views */

  if (!booted || !config) {
    return (
      <div className="boot">
        <span className="brand-mark boot-mark">
          <img className="brand-logo" src="/icon-192.png" alt="DBS Operations" />
        </span>
        <p className="muted small">Loading DBS Operations…</p>
      </div>
    );
  }

  if (!user) {
    return <LoginPage config={config} onAuthenticated={handleAuthenticated} initialError={loginError} />;
  }

  let page: React.ReactNode;
  if (teamId) {
    page = (
      <TeamPage
        key={teamId}
        id={teamId}
        user={user}
        onBack={() => {
          navigate('/teams');
          void refresh();
        }}
        notify={notify}
        onOpenTask={openTask}
      />
    );
  } else if (path === '/tasks') {
    page = <TasksPage tasks={tasks} onOpenTask={openTask} onToggleTask={toggleTask} onNewTask={() => setEditor({ open: true, task: null })} />;
  } else if (path === '/teams') {
    page = <TeamsPage groups={groups} onOpenTeam={(id) => navigate(`/teams/${id}`)} onChanged={refresh} notify={notify} />;
  } else if (path === '/profile') {
    page = (
      <ProfilePage
        user={user}
        tasks={tasks}
        groups={groups}
        theme={theme}
        onChangeTheme={changeTheme}
        onSignOut={signOut}
        onEnableNotifications={enableNotifications}
        onUserUpdated={setUser}
        notify={notify}
        leadMinutes={leadMinutes}
        onChangeLead={changeLead}
      />
    );
  } else {
    page = (
      <HomePage
        user={user}
        config={config}
        tasks={tasks}
        groups={groups}
        notify={notify}
        onOpenTask={openTask}
        onToggleTask={toggleTask}
        onNewTask={() => setEditor({ open: true, task: null })}
        onCreated={(task) => setTasks((prev) => [task, ...prev])}
        onRemoved={(id) => setTasks((prev) => prev.filter((task) => task.id !== id))}
        onOpenTeams={() => navigate('/teams')}
      />
    );
  }

  return (
    <>
      <div className="shell">
        <Header
          path={activeNav}
          user={user}
          theme={theme}
          onChangeTheme={changeTheme}
          onNavigate={navigate}
          onNewTask={() => setEditor({ open: true, task: null })}
        />

        <main className="main">{page}</main>

        <nav className="mobilebar" aria-label="Main">
          {MOBILE_NAV.map((item) => {
            const Icon = item.icon;
            const active = activeNav === item.to;
            return (
              <button
                key={item.to}
                type="button"
                className={`mobilebar-item ${active ? 'active' : ''}`}
                onClick={() => navigate(item.to)}
                aria-current={active ? 'page' : undefined}
              >
                <Icon size={20} />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>
      </div>

      <TaskEditor
        open={editor.open}
        task={editor.task}
        onClose={() => setEditor({ open: false, task: null })}
        onSaved={() => {
          void refresh();
        }}
        onDeleted={(id) => {
          setTasks((prev) => prev.filter((task) => task.id !== id));
          void refresh();
        }}
        notify={notify}
      />

      <ToastStack items={toasts} onDismiss={dismissToast} />
    </>
  );
}
