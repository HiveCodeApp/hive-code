import { randomUUID } from 'node:crypto';
import { lstatSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import type { Thread } from '../../../packages/contracts/src/index.ts';

const preferences = z.strictObject({ keepRunning: z.boolean(), notifications: z.boolean() });
export type BackgroundSettings = z.infer<typeof preferences>;

function load(file: string): BackgroundSettings {
  try {
    const entry = lstatSync(file);
    if (
      entry.isFile() &&
      entry.nlink === 1 &&
      entry.size <= 256 &&
      (process.platform === 'win32' || !(entry.mode & 0o077))
    )
      return preferences.parse(JSON.parse(readFileSync(file, 'utf8')));
  } catch {
    // Missing, unreadable and malformed settings all require a fresh opt-in.
  }
  return { keepRunning: false, notifications: false };
}

const messages = {
  approval: 'A thread needs your approval.',
  blocked: 'A thread paused at a usage limit.',
  failed: 'A thread failed. Open Hive to review it.',
  interrupted: 'A thread was interrupted. Open Hive to review it.',
};
type Attention = { status: keyof typeof messages; approval?: string; pending: boolean };

export function background(root: string, notify: (message: string) => void, now = () => performance.now()) {
  const file = join(root, 'background.json');
  let settings = load(file);
  let previous: Map<string, Attention> | undefined;
  let nextAlert = 0;
  const counts = new Map<string, number>();
  return {
    settings: () => ({ ...settings }),
    save(value: unknown) {
      const parsed = preferences.safeParse(value);
      if (!parsed.success) throw Error('Invalid background settings.');
      const temp = file + '.' + randomUUID();
      try {
        writeFileSync(temp, JSON.stringify(parsed.data), { mode: 0o600, flag: 'wx' });
        renameSync(temp, file);
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') {
          try {
            unlinkSync(temp);
          } catch {
            // The write may have failed before creating a file.
          }
        }
        throw Error('Could not save background settings.');
      }
      settings = parsed.data;
      if (!settings.notifications) previous?.forEach((item) => (item.pending = false));
      return { ...settings };
    },
    reset() {
      previous = undefined;
      nextAlert = 0;
    },
    /** Threads on another computer that need the owner, when their number goes up. */
    elsewhere(computer: string, waiting: number, focused: boolean) {
      const before = counts.get(computer);
      counts.set(computer, waiting);
      if (before === undefined || waiting <= before || focused || !settings.notifications) return;
      if (now() < nextAlert) return;
      nextAlert = now() + 30_000;
      try {
        notify(messages.approval);
      } catch {
        // As below, a missing notification service changes nothing.
      }
    },
    observe(threads: readonly Thread[], focused: boolean) {
      // Store only markers, never a thread or reference to mutable engine data.
      // Even focused or disabled observations consume changes, as does the first snapshot.
      const current = new Map<string, Attention>();
      const eligible = previous !== undefined && !focused && settings.notifications;
      const pending: Attention[] = [];
      for (const thread of threads) {
        const { status, id } = thread;
        if (thread.retired) continue;
        if (status !== 'approval' && status !== 'blocked' && status !== 'failed' && status !== 'interrupted')
          continue;
        const approval =
          status === 'approval' ? (thread.approval?.id ?? thread.secretRequest?.id) : undefined;
        if (status === 'approval' && !approval) continue;
        const last = previous?.get(id);
        const changed = !last || last.status !== status || last.approval !== approval;
        const item: Attention = { status, approval, pending: eligible && (changed || !!last?.pending) };
        current.set(id, item);
        if (item.pending) pending.push(item);
      }
      previous = current;
      if (!pending.length) return;
      const time = now();
      if (time < nextAlert) return;
      // A burst gets one alert. Later observations discard resolved items during the quiet period.
      nextAlert = time + 30_000;
      for (const item of pending) item.pending = false;
      try {
        notify(pending.length > 1 ? 'Several threads need your attention.' : messages[pending[0].status]);
      } catch {
        // A disabled or unavailable system notification service must never affect task execution.
      }
    },
  };
}
