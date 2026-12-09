import { useEffect, useState } from 'react';
import { api, setSessionToken, type Config, type User } from '../lib/api';
import { Mosaic } from '../components/Mosaic';
import { IconCheck, IconGoogle, IconSparkles } from '../components/icons';

export function LoginPage({
  config,
  onAuthenticated,
  initialError,
}: {
  config: Config;
  onAuthenticated: (user: User) => void;
  initialError?: string | null;
}) {
  const [name, setName] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(initialError ?? null);
  const [setupOpen, setSetupOpen] = useState(false);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (initialError) setError(initialError);
  }, [initialError]);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const authError = params.get('auth_error');
    if (authError) {
      setError(authError);
      window.history.replaceState({}, '', '/');
    }
  }, []);

  const redirectUri = config.googleRedirectUri || `${window.location.origin}/auth/google/callback`;

  /** Opens Google in a popup: the app is often framed, and Google refuses to render inside a frame. */
  const googleSignIn = () => {
    setError(null);
    if (!config.google) {
      setSetupOpen(true);
      return;
    }
    const popup = window.open('/auth/google', 'dbs-google-signin', 'width=520,height=680');
    if (!popup) {
      window.location.href = '/auth/google';
      return;
    }
    popup.focus?.();
  };

  const copyRedirect = async () => {
    try {
      await navigator.clipboard.writeText(redirectUri);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
    }
  };

  const demo = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await api.demoLogin(name.trim() || 'Guest Operator');
      setSessionToken(res.token);
      onAuthenticated(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not sign you in.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="auth">
      <section className="auth-brand">
        <div className="auth-glow" aria-hidden="true" />
        <Mosaic className="auth-mosaic" />
        <div className="auth-brand-top">
          <span className="brand-mark">
            <img className="brand-logo" src="/icon-192.png" alt="" />
          </span>
          <span className="brand-word">DBS Operations</span>
        </div>
        <div className="auth-pitch">
          <h1>
            Say it once.
            <br />
            We make sure it happens.
          </h1>
          <p>
            A voice-first task list for operators and their teams. Speak a task, get the deadline pulled out
            automatically, and stay ahead of the ones that matter.
          </p>
          <ul className="auth-points">
            <li>
              <IconSparkles size={16} />
              <span>Voice capture that understands dates, times and urgency</span>
            </li>
            <li>
              <IconCheck size={16} />
              <span>Reminders before a deadline slips, not after</span>
            </li>
            <li>
              <IconCheck size={16} />
              <span>Team groups where admins assign work in one move</span>
            </li>
          </ul>
        </div>
        <p className="auth-foot">DBS Operations · internal task control</p>
      </section>

      <section className="auth-panel">
        <div className="auth-card">
          <header>
            <h2>Sign in</h2>
            <p className="muted">Use your Google account to open your workspace.</p>
          </header>

          {error && <p className="inline-error">{error}</p>}

          <button type="button" className="btn google" onClick={googleSignIn}>
            <IconGoogle size={18} /> Continue with Google
          </button>

          {setupOpen && !config.google && (
            <div className="auth-setup">
              <strong>Google sign-in still needs its OAuth client</strong>
              <p className="muted small">
                Google only accepts a sign-in from an app it knows about. It is a one-time, two-minute setup:
              </p>
              <ol>
                <li>
                  Open the Google Cloud console → <em>APIs &amp; Services</em> → <em>Credentials</em> →{' '}
                  <em>Create credentials</em> → <em>OAuth client ID</em> → <em>Web application</em>.
                </li>
                <li>
                  Add this exact authorised redirect URI:
                  <code className="auth-uri">{redirectUri}</code>
                  <button type="button" className="btn ghost sm" onClick={() => void copyRedirect()}>
                    {copied ? 'Copied' : 'Copy URI'}
                  </button>
                </li>
                <li>
                  Put <code className="mono">GOOGLE_CLIENT_ID</code> and{' '}
                  <code className="mono">GOOGLE_CLIENT_SECRET</code> in this deployment's secrets (or{' '}
                  <code className="mono">.dev.vars</code> while developing), then reload this page.
                </li>
              </ol>
              <p className="muted small">
                The button above already runs the whole handshake — it starts working the moment those two values are
                present.
              </p>
            </div>
          )}

          {config.demo ? (
            <>
              <div className="divider">
                <span>or</span>
              </div>
              <p className="muted small">
                Google sign-in is not connected to this deployment yet, so you can open a local workspace to try DBS
                Operations right now.
              </p>
              <label className="field">
                <span className="label">Your name</span>
                <input
                  className="input"
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  placeholder="e.g. Sara from operations"
                  maxLength={60}
                />
              </label>
              <button type="button" className="btn primary block" onClick={demo} disabled={busy}>
                {busy ? 'Opening…' : 'Open demo workspace'}
              </button>
            </>
          ) : (
            <p className="muted small center">
              Your tasks, teams and profile code stay attached to your Google account.
            </p>
          )}
        </div>
        <p className="auth-legal muted small">
          DBS Operations · tasks are private to each operator, team tasks are shared only with the group you join.
        </p>
      </section>
    </div>
  );
}
