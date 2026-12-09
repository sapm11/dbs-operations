import { useEffect, useState } from 'react';
import { api, type Priority, type Task } from '../lib/api';
import { fromLocalInput, toLocalInput } from '../lib/format';
import { Modal, Segmented } from './ui';
import { IconTrash } from './icons';

export interface TaskDraft {
  title: string;
  notes: string;
  dueAt: number | null;
  priority: Priority;
}

export function TaskEditor({
  open,
  task,
  initial,
  onClose,
  onSaved,
  onDeleted,
  notify,
}: {
  open: boolean;
  task: Task | null;
  initial?: Partial<TaskDraft> | null;
  onClose: () => void;
  onSaved: (task: Task) => void;
  onDeleted: (id: string) => void;
  notify: (message: string, tone?: 'default' | 'success' | 'error' | 'reminder', detail?: string) => void;
}) {
  const [title, setTitle] = useState('');
  const [notes, setNotes] = useState('');
  const [due, setDue] = useState('');
  const [priority, setPriority] = useState<Priority>('normal');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setTitle(task?.title ?? initial?.title ?? '');
    setNotes(task?.notes ?? initial?.notes ?? '');
    setDue(toLocalInput(task ? task.dueAt : (initial?.dueAt ?? null)));
    setPriority(task?.priority ?? initial?.priority ?? 'normal');
    setError(null);
    setBusy(false);
  }, [open, task, initial]);

  const submit = async () => {
    if (!title.trim()) {
      setError('Give the task a title.');
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const payload = {
        title: title.trim(),
        notes: notes.trim() || null,
        dueAt: fromLocalInput(due),
        priority,
      };
      if (task) {
        const res = await api.updateTask(task.id, payload);
        onSaved(res.task);
        notify('Task updated', 'success');
      } else {
        const res = await api.createTask(payload);
        onSaved(res.task);
        notify('Task added', 'success');
      }
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not save the task.');
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    if (!task) return;
    setBusy(true);
    try {
      await api.deleteTask(task.id);
      onDeleted(task.id);
      notify('Task deleted', 'success');
      onClose();
    } catch {
      setError('Could not delete the task.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      title={task ? 'Edit task' : 'New task'}
      subtitle={task?.groupName ? `Assigned by ${task.groupName}` : undefined}
      onClose={onClose}
      footer={
        <>
          {task && (
            <button type="button" className="btn danger ghost" onClick={remove} disabled={busy}>
              <IconTrash size={15} /> Delete
            </button>
          )}
          <span className="spacer" />
          <button type="button" className="btn ghost" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="button" className="btn primary" onClick={submit} disabled={busy}>
            {busy ? 'Saving…' : task ? 'Save changes' : 'Add task'}
          </button>
        </>
      }
    >
      <label className="field">
        <span className="label">Task</span>
        <input
          className="input"
          value={title}
          onChange={(event) => setTitle(event.target.value)}
          placeholder="What needs to happen?"
          autoFocus
          maxLength={200}
        />
      </label>
      <label className="field">
        <span className="label">Deadline</span>
        <input className="input" type="datetime-local" value={due} onChange={(event) => setDue(event.target.value)} />
        <span className="hint">Leave empty if there is no deadline.</span>
      </label>
      <div className="field">
        <span className="label">Priority</span>
        <Segmented
          ariaLabel="Priority"
          value={priority}
          onChange={setPriority}
          options={[
            { value: 'low', label: 'Low' },
            { value: 'normal', label: 'Normal' },
            { value: 'high', label: 'High' },
          ]}
        />
      </div>
      <label className="field">
        <span className="label">Notes</span>
        <textarea
          className="input textarea"
          rows={3}
          value={notes}
          onChange={(event) => setNotes(event.target.value)}
          placeholder="Optional detail"
          maxLength={1000}
        />
      </label>
      {error && <p className="inline-error">{error}</p>}
    </Modal>
  );
}
