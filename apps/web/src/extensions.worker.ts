import { interpreter } from '../../../packages/extensions/src/runtime.ts';

const run = interpreter();
self.onmessage = ({ data }: MessageEvent<unknown>) => {
  try {
    self.postMessage(run(data));
  } catch {
    // A refusal is terminal. Never forward parser diagnostics or payloads.
    self.postMessage(null);
  }
};
