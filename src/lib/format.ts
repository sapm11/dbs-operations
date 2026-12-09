import type { Task } from './api';

const timeFmt = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' });
const dayFmt = new Intl.DateTimeFormat(undefined, { weekday: 'short', day: 'numeric', month: 'short' });
const longDayFmt = new Intl.DateTimeFormat(undefined, { weekday: 'long', day: 'numeric', month: 'long' });
const clockFmt = new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit', hour12: undefined });

export function startOfDay(ms: number): number {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

export function sameDay(a: number, b: number): boolean {
  return startOfDay(a) === startOfDay(b);
}

export function isToday(ms: number, now = Date.now()): boolean {
  return sameDay(ms, now);
}

export function formatTime(ms: number): string {
  return timeFmt.format(new Date(ms));
}

export function formatDayLabel(ms: number, now = Date.now()): string {
  if (sameDay(ms, now)) return 'Today';
  if (sameDay(ms, now + 86400000)) return 'Tomorrow';
  if (sameDay(ms, now - 86400000)) return 'Yesterday';
  return dayFmt.format(new Date(ms));
}

export function formatDue(ms: number | null, now = Date.now()): string {
  if (!ms) return 'No deadline';
  const day = formatDayLabel(ms, now);
  const time = formatTime(ms);
  if (sameDay(ms, now) || sameDay(ms, now + 86400000)) return `${day} · ${time}`;
  return `${day} · ${time}`;
}

export function formatLongDate(ms: number): string {
  return longDayFmt.format(new Date(ms));
}

export function formatClock(ms: number): string {
  return clockFmt.format(new Date(ms));
}

export function timeAgo(ms: number, now = Date.now()): string {
  const diff = now - ms;
  if (diff < 45000) return 'just now';
  const minutes = Math.round(diff / 60000);
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.round(hours / 24);
  if (days < 7) return `${days}d ago`;
  return dayFmt.format(new Date(ms));
}

export function untilLabel(ms: number, now = Date.now()): string {
  const diff = ms - now;
  const abs = Math.abs(diff);
  const minutes = Math.round(abs / 60000);
  const hours = Math.round(abs / 3600000);
  const days = Math.round(abs / 86400000);
  let value: string;
  if (minutes < 60) value = `${minutes} min`;
  else if (hours < 36) value = `${hours} hr`;
  else value = `${days} days`;
  return diff < 0 ? `${value} late` : `in ${value}`;
}

export type DueTone = 'overdue' | 'soon' | 'today' | 'upcoming' | 'none' | 'done';

export function dueTone(task: Task, now = Date.now()): DueTone {
  if (task.status === 'done') return 'done';
  if (!task.dueAt) return 'none';
  if (task.dueAt < now) return 'overdue';
  if (task.dueAt - now <= 60 * 60 * 1000) return 'soon';
  if (sameDay(task.dueAt, now)) return 'today';
  return 'upcoming';
}

export function toLocalInput(ms: number | null): string {
  if (!ms) return '';
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function fromLocalInput(value: string): number | null {
  if (!value) return null;
  const time = new Date(value).getTime();
  return Number.isNaN(time) ? null : time;
}

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).slice(0, 2);
  return parts.map((p) => p.charAt(0).toUpperCase()).join('') || '?';
}

export function greeting(now = new Date()): string {
  const hour = now.getHours();
  if (hour < 5) return 'Working late';
  if (hour < 12) return 'Good morning';
  if (hour < 18) return 'Good afternoon';
  return 'Good evening';
}

export function pluralize(count: number, singular: string, plural?: string): string {
  return count === 1 ? singular : plural || `${singular}s`;
}

export function sortTasks(tasks: Task[]): Task[] {
  const weight = (t: Task) => (t.status === 'done' ? 3 : t.dueAt ? 0 : 2);
  return [...tasks].sort((a, b) => {
    const wa = weight(a);
    const wb = weight(b);
    if (wa !== wb) return wa - wb;
    if (a.dueAt && b.dueAt) return a.dueAt - b.dueAt;
    if (a.dueAt) return -1;
    if (b.dueAt) return 1;
    return b.createdAt - a.createdAt;
  });
}
