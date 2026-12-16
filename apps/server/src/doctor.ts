import { hostReport } from '../../../packages/worker/src/host.ts';
import { versions } from './tools.ts';
console.log(
  JSON.stringify(
    {
      hive: '0.1.0',
      node: process.version,
      providers: versions(),
      host: await hostReport(process.env.HIVE_PROJECT || process.cwd()),
    },
    null,
    2,
  ),
);
