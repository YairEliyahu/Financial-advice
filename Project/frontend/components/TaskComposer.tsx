'use client';

import { useEffect, useState, type FormEvent } from 'react';
import { labels } from '../../shared/labels';
import { useClientOptions, useTaskKinds } from '../hooks/useAppData';
import { useAppMutation } from '../hooks/useAppMutation';
import { api, ApiError } from '../lib/api';
import { jerusalemToday } from '../lib/format';
import { DateField } from './DateField';
import { PendingButton } from './PendingButton';
import { SearchSelect } from './SearchSelect';

const text = labels.tasks;

const REMIND_OPTIONS = [
  { value: 'due', label: text.remindDue },
  { value: '1', label: text.remindDayBefore },
  { value: '3', label: text.remindThreeDays },
  { value: '7', label: text.remindWeek },
  { value: 'none', label: text.remindNone },
] as const;

export function TaskComposer({
  clientId,
  lockClient = false,
  onSaved,
}: {
  clientId?: string;
  lockClient?: boolean;
  onSaved?: () => void;
}) {
  const kinds = (useTaskKinds().data?.taskKinds ?? []).filter((kind) => kind.active);
  const clients = useClientOptions().data ?? [];
  const [selectedClient, setSelectedClient] = useState(clientId ?? '');
  const [kindId, setKindId] = useState('');
  const [title, setTitle] = useState('');
  const [dueOn, setDueOn] = useState(jerusalemToday());
  const [remindLead, setRemindLead] = useState<(typeof REMIND_OPTIONS)[number]['value']>('due');
  const [error, setError] = useState<string | null>(null);
  const createTask = useAppMutation(
    'saveTask',
    (body: object) => api('/api/tasks', { method: 'POST', body: JSON.stringify(body) }),
    selectedClient ? { clientId: selectedClient } : {},
  );

  useEffect(() => {
    if (clientId) setSelectedClient(clientId);
  }, [clientId]);

  useEffect(() => {
    if (kindId || kinds.length === 0) return;
    setKindId(kinds.find((kind) => kind.nameHe === 'שיחה')?.id || kinds[0]?.id || '');
  }, [kindId, kinds]);

  async function save(event: FormEvent) {
    event.preventDefault();
    setError(null);
    try {
      await createTask.mutateAsync({
        clientId: selectedClient || null,
        taskKindId: kindId,
        title,
        dueOn,
        remindLead,
      });
      setTitle('');
      setDueOn(jerusalemToday());
      setRemindLead('due');
      if (!lockClient) setSelectedClient(clientId ?? '');
      onSaved?.();
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'שמירת המשימה נכשלה');
    }
  }

  return (
    <form className="card follow-up-form task-composer" onSubmit={(event) => void save(event)}>
      <div className="form-grid follow-up-grid">
        {lockClient ? null : (
          <div className="follow-client">
            <label htmlFor="task-client">{text.client}</label>
            <SearchSelect
              id="task-client"
              value={selectedClient}
              onChange={setSelectedClient}
              placeholder={text.noClient}
              options={clients.map((client) => ({ value: client.id, label: client.fullName }))}
            />
          </div>
        )}
        <div>
          <label htmlFor="task-kind">{text.kind}</label>
          <select id="task-kind" value={kindId} onChange={(event) => setKindId(event.target.value)} required>
            <option value="">{text.chooseKind}</option>
            {kinds.map((kind) => (
              <option key={kind.id} value={kind.id}>
                {kind.nameHe}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label htmlFor="task-title">{text.title}</label>
          <input id="task-title" value={title} onChange={(event) => setTitle(event.target.value)} required />
        </div>
        <div>
          <label htmlFor="task-due">{text.due}</label>
          <DateField id="task-due" value={dueOn} onChange={setDueOn} required ariaLabel={text.due} />
        </div>
        <div>
          <label htmlFor="task-remind">{text.remind}</label>
          <select id="task-remind" value={remindLead} onChange={(event) => setRemindLead(event.target.value as typeof remindLead)}>
            {REMIND_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>
      </div>
      <PendingButton className="btn" type="submit" pending={createTask.isPending}>
        {text.save}
      </PendingButton>
      {error ? <p className="error">{error}</p> : null}
    </form>
  );
}
