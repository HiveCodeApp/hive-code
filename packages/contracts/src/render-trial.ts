// The only clip data in the dashboard is metadata. Bytes use an explicit upload/download.
export type TrialAction =
  | { kind: 'send'; peer: string }
  | { kind: 'receive'; peer: string; code: string }
  | { kind: 'stop' | 'dismiss'; run: string };

export type TrialTiming = {
  codec: string;
  frames: number;
  bytes: number;
  sha256: string;
  encodeMs: number;
  verifyMs: number;
  wallMs: number;
  predictedEncodeMs?: number;
};
export type TrialState = {
  run: string;
  peer: string;
  role: 'sender' | 'worker';
  phase: 'baseline' | 'waiting' | 'upload' | 'encoding' | 'returning' | 'verifying' | 'done' | 'stopped';
  message: string;
  code?: string;
  progress?: number;
  inputBytes?: number;
  inputHash?: string;
  local?: TrialTiming;
  remote?: TrialTiming;
  wireBytes?: number;
  checkMs?: number;
  maxFrameDifference?: number;
  uploadMs?: number;
  returnMs?: number;
};

export type BatchAction =
  | { kind: 'run'; id: string; peer: string | null; adaptive?: boolean }
  | { kind: 'receive'; peer: string; count: number; code: string }
  | { kind: 'stop'; run: string }
  | { kind: 'clear'; id: string };

export type BatchState = {
  record: {
    id: string;
    createdAt: number;
    expiresAt: number;
    items: {
      bytes: number;
      sha256: string;
      result?: {
        peer: string | null;
        local: TrialTiming;
        remote?: TrialTiming;
        wireBytes?: number;
        maxFrameDifference?: number;
      };
    }[];
  } | null;
  active: {
    run: string;
    role: 'sender' | 'worker' | 'local';
    peer: string | null;
    index: number;
    count: number;
    code?: string;
    progress?: number;
  } | null;
  message: string;
  unavailable?: boolean;
};
