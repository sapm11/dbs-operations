import { useState } from 'react';
import { api, type Group } from '../lib/api';
import { CopyButton, Modal } from '../components/ui';
import { IconChevronRight, IconLink, IconPlus, IconShield, IconUsers } from '../components/icons';

export function TeamsPage({
  groups,
  onOpenTeam,
  onChanged,
  notify,
}: {
  groups: Group[];
  onOpenTeam: (id: string) => void;
  onChanged: () => Promise<void>;
  notify: (message: string, tone?: 'default' | 'success' | 'error' | 'reminder', detail?: string) => void;
}) {
  const [mode, setMode] = useState<'create' | 'join' | null>(null);
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const close = () => {
    setMode(null);
    setName('');
    setCode('');
    setError(null);
  };

  const create = async () => {
    if (!name.trim()) {
      setError('Give the team a name.');
      return;
    }
    setBusy(true);
    try {
      const res = await api.createGroup(name.trim());
      await onChanged();
      notify(`${res.group.name} created`, 'success', 'Share the invite code or add people by profile code.');
      close();
      onOpenTeam(res.group.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not create the team.');
    } finally {
      setBusy(false);
    }
  };

  const join = async () => {
    if (!code.trim()) {
      setError('Enter the invite code.');
      return;
    }
    setBusy(true);
    try {
      const res = await api.joinGroup(code.trim());
      await onChanged();
      notify(`Joined ${res.group.name}`, 'success');
      close();
      onOpenTeam(res.group.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not join that team.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <p className="eyebrow">Teams</p>
          <h1>Groups and shared work</h1>
          <p className="muted">Admins assign tasks here; each assignment lands in the member's own list.</p>
        </div>
        <div className="head-actions">
          <button type="button" className="btn ghost" onClick={() => setMode('join')}>
            <IconLink size={16} /> Join
          </button>
          <button type="button" className="btn primary" onClick={() => setMode('create')}>
            <IconPlus size={16} /> New team
          </button>
        </div>
      </header>

      {groups.length === 0 ? (
        <section className="card empty-card">
          <span className="empty-icon">
            <IconUsers size={22} />
          </span>
          <h2>No teams yet</h2>
          <p className="muted">
            Create your first group, then share its invite code — or open someone's profile in the team and add them
            with their profile code.
          </p>
          <div className="head-actions">
            <button type="button" className="btn primary" onClick={() => setMode('create')}>
              Create a team
            </button>
            <button type="button" className="btn ghost" onClick={() => setMode('join')}>
              I have an invite code
            </button>
          </div>
        </section>
      ) : (
        <div className="team-grid">
          {groups.map((group) => (
            <div
              key={group.id}
              className="team-card"
              role="link"
              tabIndex={0}
              onClick={() => onOpenTeam(group.id)}
              onKeyDown={(event) => {
                if (event.key === 'Enter' || event.key === ' ') {
                  event.preventDefault();
                  onOpenTeam(group.id);
                }
              }}
            >
              <div className="team-card-top">
                <span className="team-avatar">{group.name.charAt(0).toUpperCase()}</span>
                <div className="team-card-name">
                  <strong>{group.name}</strong>
                  <span className="muted small">
                    {group.memberCount} {group.memberCount === 1 ? 'member' : 'members'}
                  </span>
                </div>
                <IconChevronRight size={17} />
              </div>
              <div className="team-card-meta">
                {group.role === 'admin' ? (
                  <span className="badge admin">
                    <IconShield size={12} /> Admin
                  </span>
                ) : (
                  <span className="badge soft">Member</span>
                )}
                <span className="badge soft">{group.openTasks ?? 0} open tasks</span>
              </div>
              <div className="team-card-code">
                <span className="muted small">Invite code</span>
                <code>{group.inviteCode}</code>
                <span
                  onClick={(event) => event.stopPropagation()}
                  onKeyDown={(event) => event.stopPropagation()}
                  role="presentation"
                >
                  <CopyButton value={group.inviteCode} label="Copy" small />
                </span>
              </div>
            </div>
          ))}
        </div>
      )}

      <Modal
        open={mode === 'create'}
        title="New team"
        subtitle="You will be the owner and first admin."
        onClose={close}
        footer={
          <>
            <span className="spacer" />
            <button type="button" className="btn ghost" onClick={close} disabled={busy}>
              Cancel
            </button>
            <button type="button" className="btn primary" onClick={create} disabled={busy}>
              {busy ? 'Creating…' : 'Create team'}
            </button>
          </>
        }
      >
        <label className="field">
          <span className="label">Team name</span>
          <input
            className="input"
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="e.g. DBS Field Operations"
            maxLength={60}
            autoFocus
          />
        </label>
        {error && <p className="inline-error">{error}</p>}
      </Modal>

      <Modal
        open={mode === 'join'}
        title="Join a team"
        subtitle="Ask an admin for the team's invite code."
        onClose={close}
        footer={
          <>
            <span className="spacer" />
            <button type="button" className="btn ghost" onClick={close} disabled={busy}>
              Cancel
            </button>
            <button type="button" className="btn primary" onClick={join} disabled={busy}>
              {busy ? 'Joining…' : 'Join team'}
            </button>
          </>
        }
      >
        <label className="field">
          <span className="label">Invite code</span>
          <input
            className="input mono"
            value={code}
            onChange={(event) => setCode(event.target.value.toUpperCase())}
            placeholder="ABCD1234"
            maxLength={20}
            autoFocus
          />
        </label>
        {error && <p className="inline-error">{error}</p>}
      </Modal>
    </div>
  );
}
