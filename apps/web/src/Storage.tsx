import { apiPath } from './api';
import { useEffect, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import type { ProjectStorage } from '../../../packages/contracts/src/workspaces.ts';
import { RuntimeText } from './RuntimeCheck';

function size(bytes: number | null) {
  if (bytes === null) return 'Unknown';
  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB', 'PiB'];
  const unit = bytes ? Math.min(units.length - 1, Math.floor(Math.log2(bytes) / 10)) : 0;
  return (bytes / 1024 ** unit).toLocaleString(undefined, { maximumFractionDigits: 1 }) + ' ' + units[unit];
}

export function useProjectStorage(ids: string[] | undefined, revision: number) {
  const key = ids && JSON.stringify({ ids });
  const [result, setResult] = useState<{ key: string; revision: number; report?: ProjectStorage }>();
  useEffect(() => {
    if (!key) return;
    const controller = new AbortController();
    const { signal } = controller;
    async function load(key: string) {
      try {
        const res = await fetch(apiPath('/api/storage'), {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: key,
          signal,
        });
        if (!res.ok) throw Error();
        const report: ProjectStorage = await res.json();
        if (!signal.aborted) setResult({ key, revision, report });
      } catch {
        if (!signal.aborted) setResult({ key, revision });
      }
    }
    void load(key);
    return () => controller.abort();
  }, [key, revision]);
  const loading = !result || result.key !== key || result.revision !== revision;
  const report = loading ? undefined : result.report;
  return {
    report,
    loading,
    estimate(id: string) {
      if (loading) return 'Measuring…';
      const row = report?.workspaces.find((item) => item.id === id);
      if (!row || (row.partial && !row.bytes)) return 'Size unknown';
      return size(row.bytes) + (row.partial ? ' (partial)' : '');
    },
  };
}

export function StorageSummary({ report, loading }: { report?: ProjectStorage; loading: boolean }) {
  const drive = report?.drive;
  const used = drive ? 100 * (1 - drive.available / drive.total) : 0;
  const pending = loading ? 'Measuring…' : 'Unavailable';
  const totals = [
    ['Project database', report ? size(report.databaseBytes) : pending],
    ['Attachments', report ? size(report.attachmentBytes) : pending],
    ['Reusable space', report ? size(report.reusableBytes) : pending],
  ];
  return (
    <div className="storage-summary" role="region" aria-label="Project storage" aria-busy={loading}>
      <div className="workspace-bar">
        <b>Hive drive</b>
        <RuntimeText
          text={
            drive
              ? size(drive.available) + ' available of ' + size(drive.total)
              : report
                ? 'Drive size unknown'
                : pending
          }
        />
      </div>
      <div className="storage-gauge" aria-hidden>
        <div style={{ transform: 'scaleX(' + used / 100 + ')' }} />
      </div>
      <dl>
        {totals.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>
              <RuntimeText text={value} />
            </dd>
          </div>
        ))}
      </dl>
      <details>
        <summary>
          <ChevronRight size={14} />
          <RuntimeText
            text={
              report
                ? report.threads +
                  (report.threads === 1 ? ' thread · ' : ' threads · ') +
                  report.attachmentCount +
                  (report.attachmentCount === 1 ? ' attachment' : ' attachments')
                : loading
                  ? 'Checking project storage…'
                  : 'Storage unavailable. Refresh to retry.'
            }
          />
        </summary>
        <p>
          The database includes attachments, reusable space and its journal. Separate workspace estimates may
          omit dependencies, caches, builds, linked files and files beyond the scan limit.
        </p>
      </details>
    </div>
  );
}
