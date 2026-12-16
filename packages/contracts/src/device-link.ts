export type DeviceState = {
  fingerprint: string;
  devices: { id: string; name: string; fingerprint: string; status: 'pending' | 'trusted' }[];
  targets: string[];
  /** Only returned directly by invite and join. Do not put codes in regular snapshots. */
  code?: string;
  expiresAt?: number;
};

export type DeviceAction =
  | { kind: 'state' | 'invite' }
  | { kind: 'join'; code: string; name: string }
  | { kind: 'submit'; code: string }
  | { kind: 'approve' | 'reject' | 'revoke' | 'leave'; id: string };
