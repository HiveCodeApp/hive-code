import type { PermissionMode } from '../../../packages/contracts/src/index';

export const permissionLabels = {
  ask: 'Supervised',
  edits: 'Auto-accept edits',
  auto: 'Auto',
  full: 'Full access',
} satisfies Record<PermissionMode, string>;
