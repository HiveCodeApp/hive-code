import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import type { Reservation, Ticket } from '../packages/worker/src/task-leases.ts';
import {
  makeTaskProof,
  reservationSchema,
  taskProofSchema,
  taskResult,
  taskTeamSchema,
  type TaskTeam,
  verifyTaskResult,
} from '../packages/worker/src/task-proof.ts';

const device = (n: number) => Buffer.alloc(32, n).toString('base64url');
const reservation: Reservation = {
  transfer: 'a'.repeat(32),
  worker: device(1),
  leaseId: 'b'.repeat(64),
  generation: 3,
};
const ticket: Ticket = { ...reservation, fence: 7 };
const data: Parameters<typeof makeTaskProof>[1] = {
  coordinator: device(2),
  coordinatorHub: '11111111-1111-4111-8111-111111111111',
  workerHub: '22222222-2222-4222-8222-222222222222',
  revision: 'c'.repeat(40),
  provider: 'demo',
  prompt: 'Review the synthetic example.',
  compute: 'auto',
};
const proof = makeTaskProof(ticket, data);
const text = '  \n🧪 "done"\\\r\n ';
const result = taskResult(proof, 'cpu', text);
const invalid = { message: 'Invalid task result.' };
const reverse = <T extends object>(value: T) => Object.fromEntries(Object.entries(value).reverse()) as T;
const without = (value: object, key: string) =>
  Object.fromEntries(Object.entries(value).filter(([name]) => name !== key));

const team: TaskTeam = {
  lead: 'aaaaaaaa-1111-4111-8111-111111111111',
  round: 'bbbbbbbb-2222-4222-8222-222222222222',
  child: 'cccccccc-3333-4333-8333-333333333333',
  ask: true,
};

test('single tasks preserve the original v1 request hash and result digest', () => {
  const legacy = [
    ticket.transfer,
    ticket.worker,
    ticket.leaseId,
    ticket.generation,
    ticket.fence,
    data.coordinator,
    data.coordinatorHub,
    data.workerHub,
    data.revision,
    data.provider,
  ];
  const requestHash = createHash('sha256')
    .update('hive/task/request/v1\n')
    .update(JSON.stringify([...legacy, data.compute, false, data.prompt]))
    .digest('hex');
  const digest = createHash('sha256')
    .update('hive/task/result/v1\n')
    .update(JSON.stringify([...legacy, requestHash, 'cpu', text]))
    .digest('hex');
  assert.equal('team' in proof, false);
  assert.deepEqual(makeTaskProof(ticket, { ...data, team: undefined }), proof);
  assert.equal(proof.requestHash, requestHash);
  assert.equal(result.digest, digest);
});

test('a team proof requires distinct lead, round and child UUIDs and explicit approval policy', () => {
  assert.deepEqual(taskTeamSchema.parse(team), team);
  for (const bad of [
    null,
    [],
    'swarm',
    ...Object.keys(team).map((key) => without(team, key)),
    { ...team, lead: 'unregistered' },
    { ...team, round: 1 },
    { ...team, child: '' },
    { ...team, round: team.lead },
    { ...team, child: team.round },
    { ...team, child: team.lead.toUpperCase() },
    { ...team, ask: 0 },
    { ...team, ask: 'false' },
    { ...team, extra: true },
  ]) {
    assert.equal(taskTeamSchema.safeParse(bad).success, false);
    assert.equal(taskProofSchema.safeParse({ ...proof, team: bad }).success, false);
    assert.throws(() => makeTaskProof(ticket, { ...data, team: bad as TaskTeam }), {
      message: 'Invalid task proof.',
    });
    assert.throws(() => verifyTaskResult(proof, { ...result, proof: { ...proof, team: bad } }), invalid);
  }
});

test('a reply belongs to one Swarm lead, round, child and approval policy', () => {
  const assigned = makeTaskProof(ticket, { ...data, team });
  const delivered = taskResult(assigned, 'cpu', text);
  assert.deepEqual(makeTaskProof(ticket, { ...data, team: reverse(team) }), assigned);
  assert.deepEqual(verifyTaskResult(assigned, JSON.parse(JSON.stringify(delivered))), delivered);
  assert.throws(() => verifyTaskResult(proof, delivered), invalid);
  const other = 'dddddddd-4444-4444-8444-444444444444';
  for (const replacement of [
    undefined,
    { ...team, lead: other },
    { ...team, round: other },
    { ...team, child: other },
    { ...team, ask: false },
    { ...team, lead: team.child, child: team.lead },
  ]) {
    const changed = makeTaskProof(ticket, { ...data, team: replacement });
    assert.notEqual(changed.requestHash, assigned.requestHash);
    assert.throws(() => verifyTaskResult(changed, delivered), invalid);
    assert.throws(() => verifyTaskResult(assigned, taskResult(changed, 'cpu', text)), invalid);
    // Keep the original hash so the digest can only differ by the team binding.
    const swapped = { ...changed, requestHash: assigned.requestHash };
    assert.notEqual(taskResult(swapped, 'cpu', text).digest, delivered.digest);
    assert.throws(() => verifyTaskResult(swapped, { ...delivered, proof: swapped }), invalid);
  }
});

test('proof and result are independent of JSON key order and preserve exact response text', () => {
  assert.deepEqual(makeTaskProof(reverse(ticket), reverse(data)), proof);
  assert.match(proof.requestHash, /^[0-9a-f]{64}$/);
  assert.equal(JSON.stringify(proof).includes(data.prompt), false);
  assert.equal('prompt' in proof, false);
  assert.match(result.digest, /^[0-9a-f]{64}$/);
  assert.notEqual(result.digest, proof.requestHash);
  assert.deepEqual(taskResult(reverse(proof), 'cpu', text), result);
  const packet = JSON.parse(JSON.stringify(reverse({ ...result, proof: reverse(proof) })));
  assert.deepEqual(verifyTaskResult(proof, packet), result);
  assert.equal(result.text, text);
  const limit = '🧪'.repeat(12000);
  assert.equal(verifyTaskResult(proof, taskResult(proof, 'gpu', limit)).text, limit);
  assert.equal(taskResult(proof, 'cpu', ' ').text, ' ');
});

test('a valid result for another lease, peer or request cannot complete this task', () => {
  const changedAuthority = [
    makeTaskProof({ ...ticket, transfer: 'd'.repeat(32) }, data),
    makeTaskProof({ ...ticket, worker: device(3) }, data),
    makeTaskProof({ ...ticket, leaseId: 'e'.repeat(64) }, data),
    makeTaskProof({ ...ticket, generation: 4 }, data),
    makeTaskProof({ ...ticket, fence: 8 }, data),
    makeTaskProof(ticket, { ...data, coordinator: device(3) }),
    makeTaskProof(ticket, { ...data, coordinatorHub: data.workerHub }),
    makeTaskProof(ticket, { ...data, workerHub: data.coordinatorHub }),
    makeTaskProof(ticket, { ...data, revision: 'c'.repeat(64) }),
    makeTaskProof(ticket, { ...data, provider: 'codex' }),
    makeTaskProof(ticket, { ...data, provider: 'claude' }),
  ];
  const alternatives = [
    ...changedAuthority,
    makeTaskProof(ticket, { ...data, compute: 'cpu' }),
    makeTaskProof(ticket, { ...data, compute: 'gpu' }),
    makeTaskProof(ticket, { ...data, automatic: true }),
    makeTaskProof(ticket, { ...data, prompt: data.prompt + '!' }),
  ];
  assert.equal(new Set([proof, ...alternatives].map((p) => p.requestHash)).size, alternatives.length + 1);
  for (const other of alternatives) {
    const delivery = taskResult(other, 'cpu', text);
    assert.deepEqual(verifyTaskResult(other, delivery), delivery);
    assert.notEqual(delivery.digest, result.digest);
    assert.throws(() => verifyTaskResult(proof, delivery), invalid);
  }
  for (const other of changedAuthority) {
    // Substituting the local request hash must not mask a different authority.
    const substituted = { ...other, requestHash: proof.requestHash };
    const forged = taskResult(substituted, 'cpu', text);
    assert.notEqual(forged.digest, result.digest);
    assert.throws(() => verifyTaskResult(proof, forged), invalid);
  }
});

test('reservations, tickets and proofs require complete, canonical identifiers and positive safe integers', () => {
  assert.deepEqual(reservationSchema.parse(reservation), reservation);
  assert.equal(reservationSchema.safeParse(ticket).success, false);
  const noncanonical = 'A'.repeat(42) + 'B';
  for (const patch of [
    { transfer: 'a'.repeat(31) },
    { transfer: reservation.transfer.toUpperCase() },
    { leaseId: reservation.leaseId.toUpperCase() },
    { leaseId: 'a'.repeat(63) },
    { worker: noncanonical },
    { worker: 'a'.repeat(42) },
    { generation: 0 },
    { generation: 1.5 },
    { generation: Number.MAX_SAFE_INTEGER + 1 },
  ]) {
    assert.equal(reservationSchema.safeParse({ ...reservation, ...patch }).success, false);
    assert.throws(() => makeTaskProof({ ...ticket, ...patch }, data));
  }
  for (const key of Object.keys(proof)) {
    const incomplete = without(proof, key);
    assert.equal(taskProofSchema.safeParse(incomplete).success, false);
    assert.throws(() => verifyTaskResult(proof, { ...result, proof: incomplete }), invalid);
  }
  for (const patch of [
    { fence: 0 },
    { fence: 1.5 },
    { fence: Number.MAX_SAFE_INTEGER + 1 },
    { coordinator: ticket.worker },
    { coordinator: noncanonical },
    { coordinatorHub: 'unknown' },
    { workerHub: 'unknown' },
    { revision: 'a'.repeat(41) },
    { revision: 'A'.repeat(40) },
    { provider: 'unknown' },
    { requestHash: 'D'.repeat(64) },
    { prompt: data.prompt },
  ]) {
    const malformed = { ...proof, ...patch };
    assert.equal(taskProofSchema.safeParse(malformed).success, false);
    assert.throws(() => verifyTaskResult(proof, { ...result, proof: malformed }), invalid);
  }
});

test('proof construction refuses invalid requests without exposing the prompt', () => {
  const invalidProof = { message: 'Invalid task proof.' };
  for (const patch of [
    { coordinator: ticket.worker },
    { prompt: '' },
    { prompt: data.prompt + '\ud800' },
    { prompt: 'a'.repeat(32001) },
    { unexpected: data.prompt },
  ]) {
    assert.throws(() => makeTaskProof(ticket, { ...data, ...patch }), invalidProof);
  }
  const extra = { ...ticket, prompt: data.prompt };
  assert.throws(() => makeTaskProof(extra, data), invalidProof);
});

test('corrupt, incomplete or oversized deliveries always fail with the same message', () => {
  for (const badText of ['', 'x'.repeat(24001), '\ud800', '\udfff']) {
    assert.throws(() => taskResult(proof, 'cpu', badText), invalid);
    assert.throws(() => verifyTaskResult(proof, { ...result, text: badText }), invalid);
  }
  for (const key of Object.keys(result)) {
    assert.throws(() => verifyTaskResult(proof, without(result, key)), invalid);
  }
  for (const value of [
    null,
    [],
    data.prompt,
    { ...result, unexpected: data.prompt },
    { ...result, use: 'gpu' },
    { ...result, use: 'auto' },
    { ...result, text: text.trim() },
    { ...result, text: 1 },
    { ...result, digest: '0'.repeat(64) },
    { ...result, digest: result.digest.toUpperCase() },
  ]) {
    assert.throws(() => verifyTaskResult(proof, value), invalid);
  }
  const badExpected = { ...proof, prompt: data.prompt };
  assert.throws(() => verifyTaskResult(badExpected, result), invalid);
  assert.throws(() => taskResult(badExpected, 'cpu', text), invalid);
});
