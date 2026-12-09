import { useRef, useState } from 'react';
import { api, type Group, type Task, type ThemePref, type User } from '../lib/api';
import { Avatar, CopyButton, Segmented } from '../components/ui';
import { PhotoCropper } from '../components/PhotoCropper';
import {
  IconBell,
  IconCamera,
  IconCheck,
  IconGoogle,
  IconLogout,
  IconMoon,
  IconMonitor,
  IconShield,
  IconSun,
  IconX,
} from '../components/icons';
import { LEAD_OPTIONS, notificationPermission } from '../lib/notify';

export function ProfilePage({
  user,
  tasks,
  groups,
  theme,
  onChangeTheme,
  onSignOut,
  onEnableNotifications,
  onUserUpdated,
  notify,
  leadMinutes,
  onChangeLead,
}: {
  user: User;
  tasks: Task[];
  groups: Group[];
  theme: ThemePref;
  onChangeTheme: (theme: ThemePref) => void;
  onSignOut: () => void;
  onEnableNotifications: () => Promise<unknown>;
  onUserUpdated: (user: User) => void;
  notify: (message: string, tone?: 'default' | 'success' | 'error' | 'reminder', detail?: string) => void;
  leadMinutes: number;
  onChangeLead: (minutes: number) => void;
}) {
  const [permission, setPermission] = useState<string>(notificationPermission());
  const [editingName, setEditingName] = useState(false);
  const [nameDraft, setNameDraft] = useState(user.name);
  const [savingName, setSavingName] = useState(false);
  const [savingPhoto, setSavingPhoto] = useState(false);
  const [cropSrc, setCropSrc] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  const open = tasks.filter((task) => task.status === 'open').length;
  const done = tasks.filter((task) => task.status === 'done').length;

  const saveName = async () => {
    const name = nameDraft.trim();
    if (!name) {
      notify('Your name cannot be empty', 'error');
      return;
    }
    setSavingName(true);
    try {
      const res = await api.updateMe({ name });
      onUserUpdated(res.user);
      setEditingName(false);
      notify('Name updated', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not save your name', 'error');
    } finally {
      setSavingName(false);
    }
  };

  /* The picture opens in the cropper, where the member zooms and drags it. */
  const pickPhoto = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      notify('Pick an image file', 'error');
      return;
    }
    if (file.size > 15 * 1024 * 1024) {
      notify('That picture is too large', 'error', 'Use a file smaller than 15 MB.');
      return;
    }
    setCropSrc(URL.createObjectURL(file));
  };

  const closeCropper = () => {
    setCropSrc((current) => {
      if (current && current.startsWith('blob:')) URL.revokeObjectURL(current);
      return null;
    });
  };

  const saveCroppedPhoto = async (picture: string) => {
    setSavingPhoto(true);
    try {
      const res = await api.updateMe({ picture });
      onUserUpdated(res.user);
      closeCropper();
      notify('Profile picture updated', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not save that picture', 'error');
      throw err;
    } finally {
      setSavingPhoto(false);
    }
  };

  const removePhoto = async () => {
    setSavingPhoto(true);
    try {
      const res = await api.updateMe({ picture: null });
      onUserUpdated(res.user);
      notify('Profile picture removed', 'success');
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Could not remove that picture', 'error');
    } finally {
      setSavingPhoto(false);
    }
  };

  const enable = async () => {
    await onEnableNotifications();
    setPermission(notificationPermission());
  };

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <p className="eyebrow">Profile</p>
          <h1>Your operator card</h1>
          <p className="muted">Share your profile code so an admin can add you to a team.</p>
        </div>
        <button type="button" className="btn ghost" onClick={onSignOut}>
          <IconLogout size={16} /> Sign out
        </button>
      </header>

      <section className="card profile-card">
        <div className="profile-identity">
          <div className="profile-photo">
            <Avatar name={user.name} picture={user.picture} size={64} />
            <button
              type="button"
              className="photo-btn"
              onClick={() => fileRef.current?.click()}
              disabled={savingPhoto}
              aria-label="Change profile picture"
              title="Change profile picture"
            >
              <IconCamera size={15} />
            </button>
            <input
              ref={fileRef}
              type="file"
              accept="image/*"
              capture={undefined}
              onChange={(event) => void pickPhoto(event)}
              hidden
            />
          </div>
          <div className="profile-name-block">
            {editingName ? (
              <div className="profile-name-form">
                <input
                  className="input"
                  value={nameDraft}
                  onChange={(event) => setNameDraft(event.target.value)}
                  maxLength={60}
                  autoFocus
                  dir="auto"
                  aria-label="Your name"
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') void saveName();
                    if (event.key === 'Escape') {
                      setNameDraft(user.name);
                      setEditingName(false);
                    }
                  }}
                />
                <button type="button" className="btn primary sm" onClick={() => void saveName()} disabled={savingName}>
                  <IconCheck size={15} /> Save
                </button>
                <button
                  type="button"
                  className="icon-btn"
                  onClick={() => {
                    setNameDraft(user.name);
                    setEditingName(false);
                  }}
                  aria-label="Cancel name change"
                >
                  <IconX size={15} />
                </button>
              </div>
            ) : (
              <div className="profile-name-row">
                <h2 dir="auto">{user.name}</h2>
                <button
                  type="button"
                  className="btn ghost sm"
                  onClick={() => {
                    setNameDraft(user.name);
                    setEditingName(true);
                  }}
                >
                  Edit name
                </button>
              </div>
            )}
            <p className="muted small">{user.email || 'Local workspace account'}</p>
            <div className="profile-tags">
              {user.isDemo ? (
                <span className="badge soft">Demo account</span>
              ) : (
                <span className="badge soft">
                  <IconGoogle size={12} /> Google account
                </span>
              )}
              <span className="badge soft">{groups.length} teams</span>
            </div>
            <p className="muted small">
              {savingPhoto
                ? 'Saving your picture…'
                : 'Tap the camera to add a picture. Then zoom and drag it to the place you like.'}
            </p>
            {user.picture && !savingPhoto && (
              <div className="profile-photo-actions">
                <button type="button" className="btn ghost sm" onClick={() => setCropSrc(user.picture)}>
                  Adjust picture
                </button>
                <button type="button" className="btn ghost sm" onClick={() => void removePhoto()}>
                  Remove picture
                </button>
              </div>
            )}
          </div>
        </div>
        <div className="profile-code">
          <span className="muted small">Profile code</span>
          <code>{user.profileCode}</code>
          <CopyButton value={user.profileCode} label="Copy code" />
        </div>
      </section>

      <div className="stats">
        <div className="stat">
          <span className="stat-value">{open}</span>
          <span className="stat-label">Open tasks</span>
        </div>
        <div className="stat">
          <span className="stat-value">{done}</span>
          <span className="stat-label">Completed</span>
        </div>
        <div className="stat">
          <span className="stat-value">{groups.filter((group) => group.role === 'admin').length}</span>
          <span className="stat-label">Teams you admin</span>
        </div>
      </div>

      <div className="two-col">
        <section className="card">
          <div className="card-head">
            <h2>Appearance</h2>
          </div>
          <p className="muted small">Choose how DBS Operations looks on this device.</p>
          <Segmented
            ariaLabel="Theme"
            value={theme}
            onChange={onChangeTheme}
            options={[
              { value: 'light', label: 'Light', icon: <IconSun size={14} /> },
              { value: 'dark', label: 'Dark', icon: <IconMoon size={14} /> },
              { value: 'system', label: 'System', icon: <IconMonitor size={14} /> },
            ]}
          />
        </section>

        <section className="card">
          <div className="card-head">
            <h2>
              <IconBell size={16} /> Deadline alerts
            </h2>
          </div>
          <p className="muted small">
            DBS Operations checks your list every minute and sends a phone notification before a deadline gets close.
          </p>
          {permission === 'granted' ? (
            <>
              <p className="ok-line">Phone notifications are on for this device.</p>
              <label className="field">
                <span className="label">Warn me</span>
                <select
                  className="input"
                  value={leadMinutes}
                  onChange={(event) => onChangeLead(Number(event.target.value))}
                >
                  {LEAD_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>
              <button type="button" className="btn secondary" onClick={() => void enable()}>
                Send a test notification
              </button>
            </>
          ) : permission === 'unsupported' ? (
            <p className="muted small">This browser does not support notifications; in-app reminders still work.</p>
          ) : (
            <>
              <button type="button" className="btn secondary" onClick={() => void enable()}>
                <IconBell size={15} /> Turn on phone notifications
              </button>
              <p className="muted small">
                On iPhone, first add DBS Operations to your Home Screen (Share → Add to Home Screen); Safari only
                delivers notifications to installed apps.
              </p>
            </>
          )}
        </section>
      </div>

      <section className="card">
        <div className="card-head">
          <h2>
            <IconShield size={16} /> How your account is set up
          </h2>
        </div>
        <ul className="plain-list">
          <li>
            <strong>Profile picture</strong> — your own square crop. Zoom and drag it until it looks right, and you
            can adjust it again at any time.
          </li>
          <li>
            <strong>Profile code</strong> — your permanent identifier inside DBS Operations. Team admins use it to add
            you; nobody can see your tasks through it.
          </li>
          <li>
            <strong>Personal tasks</strong> — visible only to you. Team admins only see the tasks they assigned to the
            shared group.
          </li>
          <li>
            <strong>Team tasks</strong> — an admin assigns them once and each chosen member receives their own copy,
            with its own deadline and reminder.
          </li>
        </ul>
      </section>

      <PhotoCropper src={cropSrc} onClose={closeCropper} onDone={saveCroppedPhoto} />
    </div>
  );
}
