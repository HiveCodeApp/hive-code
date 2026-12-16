// Authenticated handshake and control channel for one project task handed from this device
// to a paired worker. The same two-packet handshake and sealed control messages as a render
// trial (see render-handshake.ts), under its own signed purpose, signature domains and
// transfer hash, so nothing crosses between a task and a render trial or batch.
//
// The sender starts and seals on `out`; the worker, which already holds the code, replies
// and seals on `back`. Pure and offline: the caller moves packets, refuses replays, rechecks
// trust and enforces the overall TTL.
import {
  authenticatedChannel,
  type ChannelOptions,
  type ChannelProfile,
  type RenderLane,
} from './render-handshake.ts';

export type TaskLane = RenderLane;
export type TaskChannelOptions = ChannelOptions;

/** Control indices a task may use: 1 to 63. */
export const TASK_MAX_INDEX = 63;
/**
 * Largest control body, in UTF-8 bytes of its JSON text. A sealed packet is capped at
 * 512 KiB (review-channel.ts), and the body is quoted once more and base64url encoded, so a
 * body near this size that is mostly quotes or backslashes can still be refused on seal.
 */
export const TASK_MAX_BODY = 192 * 1024;

const PROFILE: ChannelProfile = {
  purpose: 'project-task',
  helloDomain: 'hive/task/hello/v1\n',
  controlDomain: 'hive/task/control/v1\n',
  transferTag: 'hive-task-v1',
  controlTag: 'hive-task-control-v1',
  step: (index) => Number.isInteger(index) && index >= 1 && index <= TASK_MAX_INDEX,
  maxBody: TASK_MAX_BODY,
  errors: {
    options: 'Invalid task channel options',
    handshake: 'Task channel handshake failed',
    ready: 'Task channel is not ready',
    message: 'Task message rejected',
  },
};

export function taskChannel(opts: TaskChannelOptions) {
  return authenticatedChannel(opts, PROFILE);
}
