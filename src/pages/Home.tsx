import type { Config, Group, Task, User } from '../lib/api';
import { formatLongDate, sameDay, sortTasks } from '../lib/format';
import { TaskRow } from '../components/ui';
import { VoiceCapture } from '../components/VoiceCapture';
import { Mosaic } from '../components/Mosaic';
import { IconAlert, IconCheck, IconClock, IconPlus, IconSparkles, IconUsers } from '../components/icons';

interface Props {
  user: User;
  config: Config;
  tasks: Task[];
  groups: Group[];
  notify: (message: string, tone?: 'default' | 'success' | 'error' | 'reminder', detail?: string) => void;
  onOpenTask: (task: Task) => void;
  onToggleTask: (task: Task) => void;
  onNewTask: () => void;
  onCreated: (task: Task) => void;
  onRemoved: (id: string) => void;
  onOpenTeams: () => void;
}

export function HomePage({
  user,
  config,
  tasks,
  groups,
  notify,
  onOpenTask,
  onToggleTask,
  onNewTask,
  onCreated,
  onRemoved,
  onOpenTeams,
}: Props) {
  const now = Date.now();
  const open = tasks.filter((task) => task.status === 'open');
  const overdue = open.filter((task) => task.dueAt && task.dueAt < now);
  const soon = open.filter((task) => task.dueAt && task.dueAt >= now && task.dueAt - now <= 60 * 60 * 1000);
  const dueToday = open.filter((task) => task.dueAt && sameDay(task.dueAt, now));
  const upcoming = sortTasks(open.filter((task) => task.dueAt && task.dueAt > now && !sameDay(task.dueAt, now))).slice(0, 5);
  const noDeadline = sortTasks(open.filter((task) => !task.dueAt)).slice(0, 4);
  const doneToday = tasks.filter((task) => task.status === 'done' && task.completedAt && sameDay(task.completedAt, now));
  const attention = sortTasks([...overdue, ...soon]);
  const firstName = user.name.split(' ')[0];

  const speak = () => {
    document.getElementById('capture')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    window.setTimeout(() => document.querySelector<HTMLButtonElement>('.mic')?.focus(), 380);
  };

  return (
    <>
      <section className="hero">
        <div className="hero-copy">
          <p className="eyebrow">
            <IconSparkles size={13} /> {formatLongDate(now)} · {firstName}
          </p>
          <h1>
            <span className="ln">
              <span>Say it once.</span>
            </span>
            <span className="ln">
              <span>We make sure</span>
            </span>
            <span className="ln">
              <span>
                it <em>happens.</em>
              </span>
            </span>
          </h1>
          <p className="lede">
            DBS Operations turns one spoken sentence — Iraqi Arabic or English — into a task with a deadline, a
            reminder before it slips, and a team chat that keeps everyone in step. An archive of work, ready to open.
          </p>
          <div className="acts">
            <button type="button" className="cta" onClick={speak}>
              Speak a task
            </button>
            <button type="button" className="circle-btn soft" onClick={speak} aria-label="Go to voice capture">
              <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d="M5 12h14M13 6l6 6-6 6" />
              </svg>
            </button>
            <button type="button" className="acts-link" onClick={onNewTask}>
              Type it instead
              <span className="ring">
                <IconPlus size={15} />
              </span>
            </button>
          </div>
          <div className="hero-meta">
            <div>
              <b>{open.length}</b>
              <span>Open</span>
            </div>
            <div>
              <b>{dueToday.length}</b>
              <span>Due today</span>
            </div>
            <div>
              <b>{overdue.length}</b>
              <span>Overdue</span>
            </div>
          </div>
        </div>
        <Mosaic />
      </section>

      <div className="page">
        <div id="capture">
          <VoiceCapture onCreated={onCreated} onRemoved={onRemoved} notify={notify} aiAvailable={config.ai} />
        </div>

        <div className="stats">
          <Stat icon={<IconClock size={16} />} value={dueToday.length} label="Due today" tone={dueToday.length ? 'brand' : 'plain'} />
          <Stat icon={<IconAlert size={16} />} value={overdue.length} label="Overdue" tone={overdue.length ? 'danger' : 'plain'} />
          <Stat icon={<IconBellDot />} value={soon.length} label="Next hour" tone={soon.length ? 'warn' : 'plain'} />
          <Stat icon={<IconCheck size={16} />} value={doneToday.length} label="Done today" tone="ok" />
        </div>

        {attention.length > 0 && (
          <section className="card attention-card">
            <div className="card-head">
              <h2>
                <IconAlert size={16} /> Needs attention
              </h2>
              <span className="muted small">{attention.length} open</span>
            </div>
            <ul className="task-list">
              {attention.slice(0, 5).map((task) => (
                <TaskRow key={task.id} task={task} now={now} onToggle={onToggleTask} onOpen={onOpenTask} />
              ))}
            </ul>
          </section>
        )}

        <div className="two-col">
          <section className="card">
            <div className="card-head">
              <h2>Today</h2>
              <span className="muted small">{dueToday.length}</span>
            </div>
            {dueToday.length ? (
              <ul className="task-list">
                {sortTasks(dueToday).map((task) => (
                  <TaskRow key={task.id} task={task} now={now} onToggle={onToggleTask} onOpen={onOpenTask} />
                ))}
              </ul>
            ) : (
              <p className="empty-note">
                <IconSparkles size={15} /> Nothing scheduled for today.
              </p>
            )}
          </section>

          <section className="card">
            <div className="card-head">
              <h2>Upcoming</h2>
              <span className="muted small">{upcoming.length}</span>
            </div>
            {upcoming.length ? (
              <ul className="task-list">
                {upcoming.map((task) => (
                  <TaskRow key={task.id} task={task} now={now} onToggle={onToggleTask} onOpen={onOpenTask} />
                ))}
              </ul>
            ) : (
              <p className="empty-note">No later deadlines on the books.</p>
            )}
          </section>
        </div>

        {noDeadline.length > 0 && (
          <section className="card">
            <div className="card-head">
              <h2>
                <IconClock size={16} /> Someday
              </h2>
              <span className="muted small">No deadline yet</span>
            </div>
            <ul className="task-list">
              {noDeadline.map((task) => (
                <TaskRow key={task.id} task={task} now={now} onToggle={onToggleTask} onOpen={onOpenTask} />
              ))}
            </ul>
          </section>
        )}

        {groups.length === 0 && (
          <section className="card cta-card">
            <div>
              <h2>
                <IconUsers size={17} /> Run your team from here
              </h2>
              <p className="muted">
                Create a group, share your profile code, and assign tasks to everyone at once — they land in each
                member's own list.
              </p>
            </div>
            <button type="button" className="btn secondary" onClick={onOpenTeams}>
              Set up a team
            </button>
          </section>
        )}
      </div>
    </>
  );
}

function Stat({
  icon,
  value,
  label,
  tone = 'plain',
}: {
  icon: React.ReactNode;
  value: number;
  label: string;
  tone?: 'plain' | 'brand' | 'danger' | 'warn' | 'ok';
}) {
  return (
    <div className={`stat ${tone}`}>
      <span className="stat-icon">{icon}</span>
      <span className="stat-value">{value}</span>
      <span className="stat-label">{label}</span>
    </div>
  );
}

function IconBellDot() {
  return (
    <svg width={16} height={16} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round">
      <path d="M6 9a6 6 0 0 1 12 0c0 4 1.5 5.5 2 6H4c.5-.5 2-2 2-6Z" />
      <path d="M10 19a2 2 0 0 0 4 0" />
    </svg>
  );
}
