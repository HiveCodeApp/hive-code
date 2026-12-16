import { createHash } from 'node:crypto';
import { lstatSync, writeFileSync, type Stats } from 'node:fs';
import { join } from 'node:path';
import { LeaseBook, type Lease, type LeaseResult, type LeaseState } from './leases.ts';

export type Reservation = { transfer: string; worker: string; leaseId: string; generation: number };
export type Ticket = Reservation & { fence: number };
export type OutstandingTask = {
  transfer: string;
  worker: string;
  state: 'reserved' | 'running' | 'uncertain';
  createdAt: number;
};

const digestOk = (s: unknown): s is string => typeof s === 'string' && /^[0-9a-f]{64}$/.test(s);
function transferId(s: string) {
  if (typeof s !== 'string' || !/^[0-9a-f]{32}$/.test(s)) throw Error('Invalid task transfer.');
  return s;
}
function deviceId(s: string) {
  if (
    typeof s !== 'string' ||
    !/^[A-Za-z0-9_-]{43}$/.test(s) ||
    Buffer.from(s, 'base64url').toString('base64url') !== s
  )
    throw Error('Invalid task worker.');
  return s;
}

function privateFile(root: string, project: string) {
  if (!digestOk(project)) throw Error('Invalid task project.');
  const privateMode = (s: Stats) =>
    process.platform === 'win32' || (s.uid === process.getuid!() && !(s.mode & 0o077));
  const dir = lstatSync(root);
  if (!dir.isDirectory() || !privateMode(dir)) throw Error('Task leases require a private Hive home.');
  const file = join(root, `task-leases-${project}.sqlite`);
  for (const suffix of ['-journal', '-wal', '-shm', '']) {
    const s = lstatSync(file + suffix, { throwIfNoEntry: false });
    if (s && (!s.isFile() || s.nlink !== 1 || !privateMode(s))) throw Error('Unsafe task lease file.');
    if (!s && !suffix) writeFileSync(file, '', { flag: 'wx', mode: 0o600 });
  }
  return file;
}

function accepted(result: LeaseResult) {
  if (!result.ok) {
    if (result.code === 'capacity') throw Error('Check the outstanding task on this worker first.');
    throw Error('Task lease refused.');
  }
  return result.lease;
}

function issuedOnce(result: LeaseResult) {
  if (result.ok && result.replayed) throw Error('Task transfer already used.');
  return accepted(result);
}

// The worker may still be running after cancellation. Hold its slot and refuse all results.
function stateOf(lease: Lease) {
  return lease.state === 'running' && lease.cancelRequested ? 'uncertain' : lease.state;
}

/**
 * Open once at project service startup under Hive's home lock. A new owner fences
 * all old tickets, including after a crash. Keep terminal request IDs to prevent
 * a spent transfer from ever being offered again.
 */
export function openTaskLeases(root: string, project: string, clock = Date.now) {
  const book = new LeaseBook({
    file: privateFile(root, project),
    clock,
    claimTtlMs: 180_000,
    heartbeatTtlMs: 90_000,
  });
  let closed = false;
  let generation: number;
  try {
    generation = book.generation() + 1;
    if (!book.advanceGeneration(generation)) throw Error('Task coordinator changed.');
  } catch (error) {
    book.close();
    throw error;
  }

  function current() {
    if (closed || book.generation() !== generation) throw Error('Task coordinator changed.');
  }
  function lookup(transfer: string) {
    current();
    return book.list({ requestId: transferId(transfer) })[0];
  }
  // LeaseBook numbers start at one in each project. Bind the local receipt to its project.
  function receipt(lease: Lease): Reservation {
    return {
      transfer: lease.requestId,
      worker: lease.workerId,
      leaseId: createHash('sha256').update(project).update(lease.leaseId).digest('hex'),
      generation,
    };
  }
  function match(reservation: Reservation) {
    const lease = lookup(reservation.transfer);
    if (
      !lease ||
      lease.generation !== generation ||
      reservation.generation !== generation ||
      reservation.worker !== lease.workerId ||
      reservation.leaseId !== receipt(lease).leaseId
    )
      throw Error('Invalid task reservation.');
    return lease;
  }
  function holder(ticket: Ticket) {
    const lease = match(ticket);
    if (lease.fence === null || ticket.fence !== lease.fence || lease.cancelRequested)
      throw Error('Invalid task ticket.');
    return lease;
  }

  function sameTicket(ticket: Ticket) {
    const lease = lookup(ticket.transfer);
    return lease &&
      lease.workerId === ticket.worker &&
      lease.generation === ticket.generation &&
      lease.fence === ticket.fence &&
      receipt(lease).leaseId === ticket.leaseId
      ? lease
      : undefined;
  }
  return {
    reserve(transfer: string, worker: string): Reservation {
      current();
      transferId(transfer);
      book.setWorker(deviceId(worker), { classes: { task: 1 } });
      const result = book.request({
        requestId: transfer,
        jobId: transfer,
        workerId: worker,
        jobClass: 'task',
        generation,
      });
      return receipt(issuedOnce(result));
    },
    claim(reservation: Reservation): Ticket {
      const lease = match(reservation);
      if (lease.state !== 'reserved') throw Error('Task reservation unavailable.');
      const claimed = issuedOnce(book.claim(lease.leaseId, lease.workerId, lease.requestId));
      if (claimed.fence === null) throw Error('Missing task fence.');
      return { ...receipt(claimed), fence: claimed.fence };
    },
    // The channel calls this once for each newly verified heartbeat slot.
    heartbeat(ticket: Ticket): void {
      const lease = holder(ticket);
      accepted(book.heartbeat(lease.leaseId, ticket.fence));
    },
    complete(ticket: Ticket, digest: string): void {
      if (!digestOk(digest)) throw Error('Invalid task digest.');
      const lease = holder(ticket);
      const saved = accepted(book.complete(lease.leaseId, ticket.fence, 'succeeded', digest));
      if (saved.result !== digest) throw Error('The recorded task digest differs.');
    },
    cancel(reservation: Reservation): void {
      accepted(book.cancel(match(reservation).leaseId));
    },
    held(ticket: Ticket): boolean {
      const lease = sameTicket(ticket);
      return !!lease && stateOf(lease) === 'uncertain';
    },
    delivered(ticket: Ticket, digest: string): boolean {
      const lease = sameTicket(ticket);
      return !!lease && lease.state === 'succeeded' && digestOk(digest) && lease.result === digest;
    },
    inspect(transfer: string): { state: LeaseState; digest?: string } | undefined {
      const lease = lookup(transfer);
      if (!lease) return;
      if (lease.state !== 'succeeded') return { state: stateOf(lease) };
      if (!digestOk(lease.result)) throw Error('Invalid stored task digest.');
      return { state: lease.state, digest: lease.result };
    },
    outstanding(): OutstandingTask[] {
      current();
      return book.list({ charged: true }).map((lease) => {
        const state = stateOf(lease);
        if (state !== 'reserved' && state !== 'running' && state !== 'uncertain')
          throw Error('Invalid task state.');
        return {
          transfer: transferId(lease.requestId),
          worker: deviceId(lease.workerId),
          state,
          createdAt: lease.createdAt,
        };
      });
    },
    abandon(transfer: string): void {
      const lease = lookup(transfer);
      if (!lease || stateOf(lease) !== 'uncertain') throw Error('Task does not need inspection.');
      accepted(book.abandon(lease.leaseId, 'owner inspected worker', { generation }));
    },
    close(): void {
      if (!closed) book.close();
      closed = true;
    },
  };
}
