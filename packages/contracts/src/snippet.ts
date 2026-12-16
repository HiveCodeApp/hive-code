// A one-time diagnostic. No paths, accounts, agent permissions or provider actions.
export type SnippetAction =
  | { kind: 'send'; peer: string; text: string }
  | { kind: 'receive'; peer: string; code: string }
  | { kind: 'status' }
  | { kind: 'stop'; run: string };

export type SnippetState =
  | { phase: 'idle' }
  | {
      run: string;
      peer: string;
      role: 'sender' | 'receiver';
      phase: 'waiting' | 'checking' | 'done' | 'stopped';
      code?: string;
      message: string;
      findings?: { line: number; message: string }[];
    };
