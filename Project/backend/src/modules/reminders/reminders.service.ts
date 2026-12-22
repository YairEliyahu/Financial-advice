import { withTenantTransaction } from '../../db/transaction.js';
import { jerusalemToday } from '../dashboard/dates.js';
import { birthdayInWindow, sortByBirthday } from '../portfolio/birthdays.js';
import * as portfolioModel from '../portfolio/portfolio.model.js';
import * as remindersModel from './reminders.model.js';
import type { ReminderKind } from './reminders.model.js';

export interface ReminderItem {
  id: string;
  kind: ReminderKind;
  title: string;
  detail: string;
  occursOn: string;
  href: string;
  overdue: boolean;
}

function dismissalKey(kind: ReminderKind, entityId: string, occursOn: string): string {
  return `${kind}:${entityId}:${occursOn}`;
}

export async function listReminders(tenantId: string, userId: string, now = new Date()) {
  const today = jerusalemToday(now);
  return withTenantTransaction(tenantId, async (db) => {
    const tasks = await remindersModel.listDueTasks(db, today);
    const actions = await remindersModel.listDueActions(db, today);
    const followUps = await remindersModel.listDueFollowUps(db, today);
    const birthdays = await portfolioModel.birthdayClients(db);
    const dismissals = await remindersModel.listDismissals(db, userId);
    const hidden = new Set(dismissals.map((row) => dismissalKey(row.kind, row.entityId, row.occursOn)));
    const items: ReminderItem[] = [];

    for (const task of tasks) {
      if (hidden.has(dismissalKey('task', task.id, task.remindOn))) continue;
      const who = task.portfolioQuarter ? task.title : task.clientName || 'משימה כללית';
      items.push({
        id: task.id,
        kind: 'task',
        title: who,
        detail: `${task.kindName} · ${task.title}`,
        occursOn: task.remindOn,
        href: task.portfolioQuarter ? '/import' : task.clientId ? `/clients?client=${task.clientId}` : '/today',
        overdue: task.dueOn < today,
      });
    }

    const upcomingBirthdays = sortByBirthday(
      birthdays.flatMap((client) => {
        const next = birthdayInWindow(client.birthDate, today);
        if (!next) return [];
        return [{ clientId: client.id, fullName: client.fullName, occursOn: next.occursOn, ageTurning: next.ageTurning }];
      }),
    );
    for (const birthday of upcomingBirthdays) {
      if (hidden.has(dismissalKey('birthday', birthday.clientId, birthday.occursOn))) continue;
      items.push({
        id: birthday.clientId,
        kind: 'birthday',
        title: birthday.fullName,
        detail: `יום הולדת · חוגג ${birthday.ageTurning}`,
        occursOn: birthday.occursOn,
        href: `/clients?client=${birthday.clientId}`,
        overdue: false,
      });
    }

    for (const action of actions) {
      if (hidden.has(dismissalKey('action', action.id, action.nextActionDate))) continue;
      items.push({
        id: action.id,
        kind: 'action',
        title: action.fullName,
        detail: action.nextActionText || 'פעולה הבאה',
        occursOn: action.nextActionDate,
        href: `/clients?client=${action.id}`,
        overdue: action.nextActionDate < today,
      });
    }

    for (const followUp of followUps) {
      if (hidden.has(dismissalKey('follow_up', followUp.id, followUp.nextMeetingOn))) continue;
      items.push({
        id: followUp.id,
        kind: 'follow_up',
        title: followUp.clientName,
        detail: followUp.note || 'פגישת המשך',
        occursOn: followUp.nextMeetingOn,
        href: '/today',
        overdue: followUp.nextMeetingOn < today,
      });
    }

    items.sort((left, right) => left.occursOn.localeCompare(right.occursOn) || left.title.localeCompare(right.title, 'he'));
    return { today, count: items.length, reminders: items };
  });
}

export async function dismissReminder(
  tenantId: string,
  userId: string,
  input: { kind: ReminderKind; entityId: string; occursOn: string },
) {
  return withTenantTransaction(tenantId, async (db) => {
    await remindersModel.dismissReminder(db, tenantId, userId, input);
    return { ok: true };
  });
}
