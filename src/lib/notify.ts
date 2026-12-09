/** Phone/browser notifications for deadline reminders. */

/** Shows a system notification through the service worker when the browser has one. */
export async function showSystemNotification(title: string, body: string, tag: string): Promise<boolean> {
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return false;
  try {
    // Never wait forever on a worker that never activates; fall back to the
    // plain constructor instead.
    const registration = await Promise.race([
      navigator.serviceWorker?.ready ?? Promise.resolve(null),
      new Promise<null>((resolve) => setTimeout(() => resolve(null), 1500)),
    ]);
    if (registration?.showNotification) {
      await registration.showNotification(title, {
        body,
        tag,
        icon: '/icon-192.png',
        badge: '/icon-192.png',
        data: { url: '/tasks' },
      });
      return true;
    }
  } catch {
    /* fall through to the plain constructor */
  }
  try {
    new Notification(title, { body, tag, icon: '/icon-192.png' });
    return true;
  } catch {
    return false;
  }
}

export function notificationPermission(): NotificationPermission | 'unsupported' {
  return typeof Notification === 'undefined' ? 'unsupported' : Notification.permission;
}

export const LEAD_OPTIONS = [
  { value: 15, label: '15 minutes before' },
  { value: 60, label: '1 hour before' },
  { value: 1440, label: '1 day before' },
];

/** How early the reminder fires, in minutes (stored on this device). */
export function readLeadMinutes(): number {
  try {
    const stored = Number(localStorage.getItem('dbs.lead'));
    return LEAD_OPTIONS.some((option) => option.value === stored) ? stored : 60;
  } catch {
    return 60;
  }
}
