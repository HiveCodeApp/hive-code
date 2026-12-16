import { ChevronRight, FileText } from 'lucide-react';
import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { licenseFile, parseNotices, type Notice } from '../../../packages/contracts/src/notices.ts';
import { Dropdown } from './Dropdown';
import './notices-setting.css';

const reduced = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches;

function choices(notices: Notice[]) {
  const counts = new Map<string, number>();
  for (const { name } of notices) counts.set(name, (counts.get(name) ?? 0) + 1);
  return notices
    .sort((a, b) => a.name.localeCompare(b.name, 'en'))
    .map((item) => {
      const label = counts.get(item.name) === 1 ? item.name : item.name + '@' + item.version;
      return {
        value: label,
        label,
        summary: item.name + ' · ' + item.version + ' · ' + item.license,
        text: item.text,
      };
    });
}

function Reader({ items }: { items: ReturnType<typeof choices> }) {
  const [selected, select] = useState(items[0]);
  const [previous, leave] = useState<typeof selected>();
  return (
    <>
      <Dropdown
        aria-label="Component"
        value={selected.value}
        options={items}
        onChange={(value) => {
          const item = items.find((option) => option.value === value);
          if (!item || item === selected) return;
          leave(reduced() ? undefined : selected);
          select(item);
        }}
      />
      <div className="notice-copy">
        {previous && (
          <pre key={previous.value} aria-hidden="true" onAnimationEnd={() => leave(undefined)}>
            {previous.text}
          </pre>
        )}
        <pre key={selected.value} aria-label="License text" tabIndex={0}>
          {selected.text}
        </pre>
      </div>
    </>
  );
}

export function NoticesSetting() {
  const [open, toggle] = useState(false);
  const [items, loaded] = useState<ReturnType<typeof choices>>();
  const [failed, fail] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  const id = useId();
  useEffect(() => {
    if (!open || items || failed) return;
    const abort = new AbortController();
    async function localText(path: string) {
      const response = await fetch('/' + path, {
        credentials: 'omit',
        redirect: 'error',
        cache: 'no-store',
        signal: AbortSignal.any([abort.signal, AbortSignal.timeout(8000)]),
      });
      if (!response.ok) throw Error();
      return response.text();
    }
    async function read() {
      const [hive, dependencies] = await Promise.all([
        localText(licenseFile),
        localText('assets/third-party.txt'),
      ]);
      if (!hive.trim()) throw Error();
      const options = choices(parseNotices(dependencies));
      options.unshift({
        value: 'Hive Code',
        label: 'Hive Code',
        summary: 'Hive Code · Apache-2.0',
        text: hive,
      });
      if (!abort.signal.aborted) loaded(options);
    }
    void read().catch(() => {
      if (!abort.signal.aborted) fail(true);
    });
    return () => abort.abort();
  }, [open, items, failed]);
  // The final General row often starts below the fold. Wait for the
  // surrounding layout to settle, and cancel the reveal on rapid reversals.
  useLayoutEffect(() => {
    if (!open || !panel.current) return;
    const el = panel.current;
    let current = true;
    void Promise.allSettled(el.getAnimations({ subtree: true }).map((a) => a.finished)).then(() => {
      if (current && el.getClientRects().length)
        el.parentElement?.scrollIntoView({ block: 'nearest', behavior: reduced() ? 'instant' : 'smooth' });
    });
    return () => {
      current = false;
    };
  }, [open, items, failed]);
  return (
    <>
      <button
        type="button"
        className="settings-link notice-trigger"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => toggle(!open)}
      >
        <FileText size={17} aria-hidden="true" />
        <span>
          <b>Licenses and notices</b>
        </span>
        <ChevronRight size={16} aria-hidden="true" />
      </button>
      <div id={id} ref={panel} className="notice-panel" data-open={open} inert={!open}>
        <div>
          <div className="notice-stage" data-loaded={!!items}>
            <div className="notice-state" inert={!!items || failed} role="status">
              Loading notices…
            </div>
            <div className="notice-state" inert={!failed}>
              <span role="alert">Couldn’t load notices.</span>
              <button type="button" onClick={() => fail(false)}>
                Retry
              </button>
            </div>
            <div className="notice-reader" inert={!items}>
              {items && <Reader items={items} />}
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
