import { useMemo, useState } from 'react';
import type { Task } from '../lib/api';
import { sameDay, sortTasks } from '../lib/format';
import { TaskRow } from '../components/ui';
import { IconSearch } from '../components/icons';

type Filter = 'all' | 'today' | 'upcoming' | 'overdue' | 'done';

const FILTERS: { value: Filter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'today', label: 'Today' },
  { value: 'upcoming', label: 'Upcoming' },
  { value: 'overdue', label: 'Overdue' },
  { value: 'done', label: 'Done' },
];

export function TasksPage({
  tasks,
  onOpenTask,
  onToggleTask,
  onNewTask,
}: {
  tasks: Task[];
  onOpenTask: (task: Task) => void;
  onToggleTask: (task: Task) => void;
  onNewTask: () => void;
}) {
  const [filter, setFilter] = useState<Filter>('all');
  const [query, setQuery] = useState('');
  const now = Date.now();

  const matches = (task: Task) => {
    if (query) {
      const haystack = `${task.title} ${task.notes || ''} ${task.groupName || ''}`.toLowerCase();
      if (!haystack.includes(query.toLowerCase())) return false;
    }
    switch (filter) {
      case 'today':
        return task.status === 'open' && !!task.dueAt && sameDay(task.dueAt, now);
      case 'upcoming':
        return task.status === 'open' && !!task.dueAt && task.dueAt > now && !sameDay(task.dueAt, now);
      case 'overdue':
        return task.status === 'open' && !!task.dueAt && task.dueAt < now;
      case 'done':
        return task.status === 'done';
      default:
        return true;
    }
  };

  const visible = useMemo(() => sortTasks(tasks.filter(matches)), [tasks, filter, query, now]);

  const counts = {
    all: tasks.filter((task) => task.status === 'open').length,
    today: tasks.filter((task) => task.status === 'open' && task.dueAt && sameDay(task.dueAt, now)).length,
    upcoming: tasks.filter((task) => task.status === 'open' && task.dueAt && task.dueAt > now && !sameDay(task.dueAt, now)).length,
    overdue: tasks.filter((task) => task.status === 'open' && task.dueAt && task.dueAt < now).length,
    done: tasks.filter((task) => task.status === 'done').length,
  };

  return (
    <div className="page">
      <header className="page-head">
        <div>
          <p className="eyebrow">Task list</p>
          <h1>Everything on your plate</h1>
          <p className="muted">
            {counts.all} open · {counts.overdue} overdue · {counts.done} done
          </p>
        </div>
      </header>

      <div className="toolbar">
        <div className="filters" role="tablist" aria-label="Filter tasks">
          {FILTERS.map((item) => (
            <button
              key={item.value}
              type="button"
              role="tab"
              aria-selected={filter === item.value}
              className={`filter ${filter === item.value ? 'active' : ''}`}
              onClick={() => setFilter(item.value)}
            >
              {item.label}
              <span className="filter-count">{counts[item.value]}</span>
            </button>
          ))}
        </div>
        <label className="search">
          <IconSearch size={16} />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search tasks"
            aria-label="Search tasks"
          />
        </label>
      </div>

      <section className="card">
        {visible.length ? (
          <ul className="task-list roomy">
            {visible.map((task) => (
              <TaskRow key={task.id} task={task} now={now} onToggle={onToggleTask} onOpen={onOpenTask} />
            ))}
          </ul>
        ) : (
          <div className="empty">
            <p className="empty-title">Nothing here</p>
            <p className="muted small">
              {query ? 'No task matches that search.' : 'This view is empty. Capture a task by voice from the home screen.'}
            </p>
          </div>
        )}
      </section>
    </div>
  );
}
