import { useEffect, useRef, useState, type ReactNode } from 'react';
import { dueTone, formatDue } from '../lib/format';
import type { Task } from '../lib/api';
import { IconCheck, IconX, IconClock, IconChevronRight } from './icons';

/* ---------------------------------------------------------------- avatars */

export function Avatar({ name, picture, size = 34 }: { name: string; picture?: string | null; size?: number }) {
  const style = { width: size, height: size, fontSize: Math.round(size * 0.38) };
  if (picture) {
    return <img className="avatar" src={picture} alt="" style={style} referrerPolicy="no-referrer" />;
  }
  const letters = name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((p) => p.charAt(0).toUpperCase())
    .join('');
  return (
    <span className="avatar avatar-fallback" style={style} aria-hidden="true">
      {letters || '?'}
    </span>
  );
}

/* ------------------------------------------------------------------ modal */

export function Modal({
  open,
  title,
  subtitle,
  onClose,
  children,
  footer,
}: {
  open: boolean;
  title: string;
  subtitle?: string;
  onClose: () => void;
  children: ReactNode;
  footer?: ReactNode;
}) {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKey);
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = '';
    };
  }, [open, onClose]);

  if (!open) return null;
  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="modal" role="dialog" aria-modal="true" aria-label={title} ref={ref}>
        <header className="modal-head">
          <div>
            <h2>{title}</h2>
            {subtitle && <p className="muted small">{subtitle}</p>}
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
            <IconX size={18} />
          </button>
        </header>
        <div className="modal-body">{children}</div>
        {footer && <footer className="modal-foot">{footer}</footer>}
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ toast */

export type ToastTone = 'default' | 'success' | 'error' | 'reminder';

export interface ToastItem {
  id: number;
  message: string;
  tone: ToastTone;
  detail?: string;
}

export function ToastStack({ items, onDismiss }: { items: ToastItem[]; onDismiss: (id: number) => void }) {
  return (
    <div className="toast-wrap" role="status" aria-live="polite">
      {items.map((item) => (
        <div key={item.id} className={`toast ${item.tone}`}>
          <div className="toast-body">
            <strong>{item.message}</strong>
            {item.detail && <span>{item.detail}</span>}
          </div>
          <button type="button" className="icon-btn tiny" onClick={() => onDismiss(item.id)} aria-label="Dismiss">
            <IconX size={14} />
          </button>
        </div>
      ))}
    </div>
  );
}

/* -------------------------------------------------------------- due badge */

export function DueChip({ task, now = Date.now() }: { task: Task; now?: number }) {
  const tone = dueTone(task, now);
  if (!task.dueAt) {
    return (
      <span className="due none">
        <IconClock size={13} /> No deadline
      </span>
    );
  }
  return (
    <span className={`due ${tone}`}>
      <span className="due-dot" />
      {formatDue(task.dueAt, now)}
    </span>
  );
}

/* --------------------------------------------------------------- task row */

export function TaskRow({
  task,
  now,
  onToggle,
  onOpen,
  showAssignee,
}: {
  task: Task;
  now: number;
  onToggle: (task: Task) => void;
  onOpen?: (task: Task) => void;
  showAssignee?: boolean;
}) {
  const tone = dueTone(task, now);
  return (
    <li className={`task ${task.status === 'done' ? 'is-done' : ''} tone-${tone}`}>
      <button
        type="button"
        className="checkbox"
        onClick={() => onToggle(task)}
        aria-label={task.status === 'done' ? `Mark ${task.title} as not done` : `Complete ${task.title}`}
        aria-pressed={task.status === 'done'}
      >
        {task.status === 'done' && <IconCheck size={13} />}
      </button>
      <button type="button" className="task-main" onClick={() => onOpen?.(task)}>
        <span className="task-title">{task.title}</span>
        <span className="task-meta">
          <DueChip task={task} now={now} />
          {task.priority === 'high' && task.status === 'open' && <span className="badge high">High</span>}
          {task.groupName && <span className="badge group">{task.groupName}</span>}
          {task.source === 'voice' && <span className="badge soft">Voice</span>}
          {showAssignee && task.assigneeName && <span className="badge soft">{task.assigneeName}</span>}
        </span>
      </button>
      {onOpen && (
        <button type="button" className="icon-btn row-open" onClick={() => onOpen(task)} aria-label="Open task">
          <IconChevronRight size={16} />
        </button>
      )}
    </li>
  );
}

/* ---------------------------------------------------------------- toggle */

export function Segmented<T extends string>({
  value,
  options,
  onChange,
  ariaLabel,
}: {
  value: T;
  options: { value: T; label: string; icon?: ReactNode }[];
  onChange: (value: T) => void;
  ariaLabel: string;
}) {
  return (
    <div className="segmented" role="group" aria-label={ariaLabel}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          className={option.value === value ? 'active' : ''}
          onClick={() => onChange(option.value)}
        >
          {option.icon}
          {option.label}
        </button>
      ))}
    </div>
  );
}

/* ------------------------------------------------------------ copy button */

export function CopyButton({ value, label = 'Copy', small }: { value: string; label?: string; small?: boolean }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<number | null>(null);

  useEffect(() => () => {
    if (timer.current) window.clearTimeout(timer.current);
  }, []);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      return;
    }
    setCopied(true);
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setCopied(false), 1600);
  };

  return (
    <button type="button" className={`btn ghost ${small ? 'sm' : ''}`} onClick={copy}>
      {copied ? <IconCheck size={14} /> : null}
      {copied ? 'Copied' : label}
    </button>
  );
}
