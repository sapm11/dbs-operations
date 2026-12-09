import { useEffect, useRef, useState } from 'react';
import type { ThemePref, User } from '../lib/api';
import { Avatar } from './ui';
import { IconMoon, IconPlus, IconSun } from './icons';

export const NAV = [
  { to: '/', label: 'Home' },
  { to: '/tasks', label: 'Tasks' },
  { to: '/teams', label: 'Teams' },
  { to: '/profile', label: 'Profile' },
];

const dateFmt = new Intl.DateTimeFormat(undefined, { weekday: 'long', day: 'numeric', month: 'long' });

export function Header({
  path,
  user,
  theme,
  onChangeTheme,
  onNavigate,
  onNewTask,
}: {
  path: string;
  user: User;
  theme: ThemePref;
  onChangeTheme: (theme: ThemePref) => void;
  onNavigate: (to: string) => void;
  onNewTask: () => void;
}) {
  const [open, setOpen] = useState(false);
  const header = useRef<HTMLElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const active = path.startsWith('/teams') ? '/teams' : path;
  const dark = document.documentElement.dataset.theme === 'dark';

  useEffect(() => {
    setOpen(false);
  }, [path]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    const onDown = (event: MouseEvent) => {
      if (!header.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('mousedown', onDown);
    panel.current?.querySelector<HTMLButtonElement>('button')?.focus();
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('mousedown', onDown);
    };
  }, [open]);

  const go = (to: string) => {
    setOpen(false);
    onNavigate(to);
  };

  return (
    <header className="hdr" ref={header}>
      <div className="util">
        <span className="util-strong">
          <span
            style={{
              width: 6,
              height: 6,
              borderRadius: 50,
              background: 'var(--red)',
              display: 'inline-block',
            }}
          />
          DBS Operations
        </span>
        <span className="util-rule" />
        <span className="util-date">{dateFmt.format(new Date())}</span>
        <div className="util-tail">
          <nav className="unav" aria-label="Useful links">
            <button type="button" onClick={() => go('/tasks')}>
              Task list
            </button>
            <button type="button" onClick={() => go('/teams')}>
              Groups
            </button>
            <button type="button" onClick={() => go('/profile')}>
              Alerts
            </button>
          </nav>
          <button
            type="button"
            className="icon-btn"
            onClick={() => onChangeTheme(theme === 'dark' ? 'light' : 'dark')}
            aria-label={dark ? 'Switch to light theme' : 'Switch to dark theme'}
          >
            {dark ? <IconSun size={15} /> : <IconMoon size={15} />}
          </button>
          <button type="button" onClick={() => go('/profile')} aria-label="Open your profile" style={{ border: 0, background: 'none', padding: 0, cursor: 'pointer' }}>
            <Avatar name={user.name} picture={user.picture} size={26} />
          </button>
        </div>
      </div>

      <div className="hdr-main">
        <button type="button" className="logo" onClick={() => go('/')} aria-label="DBS Operations home">
          <span className="logo-mark">
            <img src="/icon-192.png" alt="" width={40} height={40} />
          </span>
          <span>
            <span className="logo-type">DBS Operations</span>
            <span className="logo-sub">Say it once · we make sure it happens</span>
          </span>
        </button>

        <nav className="hnav" aria-label="Main navigation">
          {NAV.map((item) => (
            <button
              key={item.to}
              type="button"
              className={`hnav-item ${active === item.to ? 'active' : ''}`}
              onClick={() => go(item.to)}
              aria-current={active === item.to ? 'page' : undefined}
            >
              {item.label}
            </button>
          ))}
        </nav>

        <div className="hdr-actions">
          <button type="button" className="cta" onClick={onNewTask}>
            <IconPlus size={15} /> New task
          </button>
          <button type="button" className="circle-btn" onClick={() => go('/tasks')} aria-label="Open the task list">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ transform: 'rotate(-45deg)' }}>
              <path d="M5 12h14M13 6l6 6-6 6" />
            </svg>
          </button>
        </div>

        <button
          type="button"
          className="menu-btn"
          onClick={() => setOpen((value) => !value)}
          aria-expanded={open}
          aria-controls="hdr-panel"
          aria-label="Menu"
        >
          Menu
          <span className="burger" aria-hidden="true">
            <i />
            <i />
          </span>
        </button>
      </div>

      <div className={`panel ${open ? 'open' : ''}`} id="hdr-panel" ref={panel}>
        <nav className="panel-nav" aria-label="Main navigation, small screens">
          {NAV.map((item) => (
            <button key={item.to} type="button" onClick={() => go(item.to)} aria-current={active === item.to ? 'page' : undefined}>
              {item.label}
            </button>
          ))}
        </nav>
        <div className="panel-foot">
          <button type="button" className="btn primary" onClick={() => { setOpen(false); onNewTask(); }}>
            <IconPlus size={15} /> New task
          </button>
          <button type="button" className="btn ghost" onClick={() => onChangeTheme(theme === 'dark' ? 'light' : 'dark')}>
            {dark ? <IconSun size={15} /> : <IconMoon size={15} />} {dark ? 'Light' : 'Dark'}
          </button>
        </div>
      </div>
    </header>
  );
}
