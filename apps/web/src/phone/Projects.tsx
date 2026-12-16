import { Check, ChevronDown, Folder, Folders } from 'lucide-react';
import { useEffect, useRef, useState, ViewTransition } from 'react';
import type { PhoneProjectRow } from '../../../../packages/contracts/src/phone.ts';
import { invoke, PhoneError, type Link } from './keyring';
import { change } from './useProject';

export type Projects = {
  rows: PhoneProjectRow[];
  current?: PhoneProjectRow;
  choose: (id: string) => void;
  link: Link;
  refresh: () => void;
  revoked: () => void;
};

// A folder name alone needn't identify a project on this computer.
export function projectRows(rows: PhoneProjectRow[]) {
  const names = new Set<string>();
  const repeated = new Set<string>();
  for (const { name } of rows) {
    if (names.has(name)) repeated.add(name);
    names.add(name);
  }
  return rows.map((p) => (repeated.has(p.name) ? { ...p, name: p.name + ' · ' + p.id.slice(0, 6) } : p));
}

export function ProjectFilter({ rows, current, choose }: Projects) {
  const [expanded, expand] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  const waiting = rows.reduce((sum, row) => sum + row.waiting, 0);
  const elsewhere = current && waiting > current.waiting;
  function close() {
    expand(false);
    trigger.current?.focus({ preventScroll: true });
  }
  return (
    <div
      className="project-filter"
      onKeyDown={(event) => {
        if (event.key === 'Escape' && expanded) close();
      }}
    >
      <ViewTransition>
        <button
          ref={trigger}
          aria-expanded={expanded}
          aria-controls="projects"
          onClick={() => expand((value) => !value)}
        >
          {current ? <Folder /> : <Folders />}
          <span className="grow">{current?.name ?? 'All projects'}</span>
          {!!waiting && (
            <small className="needs">
              {waiting} waiting{elsewhere ? (current.waiting ? ' in total' : ' elsewhere') : ''}
            </small>
          )}
          <ChevronDown />
        </button>
      </ViewTransition>
      <div className="project-options" inert={!expanded} id="projects">
        <div role="group" aria-label="Filter by project">
          {[undefined, ...rows].map((row) => {
            const chosen = row?.id === current?.id;
            return (
              <ViewTransition key={row?.id ?? 'all'} default="move">
                <button
                  aria-pressed={chosen}
                  onClick={() => {
                    close();
                    change(() => choose(row?.id ?? ''));
                  }}
                >
                  <span className="grow">{row?.name ?? 'All projects'}</span>
                  {row && !row.open && <small>Closed</small>}
                  {row?.writeFailed && <small>Can’t save</small>}
                  {!!row?.working && <small>{row.working} working</small>}
                  {!!row?.waiting && <small className="needs">{row.waiting} waiting</small>}
                  {chosen && <Check />}
                </button>
              </ViewTransition>
            );
          })}
        </div>
      </div>
    </div>
  );
}

// Opening can resume background work. Keep it a separate tap from browsing or
// changing a draft's destination, and never replay it after a lost response.
export function ClosedProject({ projects, disabled }: { projects: Projects; disabled: boolean }) {
  const { current, link, refresh, revoked } = projects;
  const [opening, setOpening] = useState(false);
  const [failed, fail] = useState(false);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  async function open() {
    if (!current || disabled || request.current || document.hidden) return;
    const controller = (request.current = new AbortController());
    change(() => {
      setOpening(true);
      fail(false);
    });
    try {
      await invoke(link, { kind: 'open', project: current.id }, controller.signal);
    } catch (error) {
      if (!controller.signal.aborted && error instanceof PhoneError && error.status === 403) {
        controller.abort();
        revoked();
        return;
      }
      if (!controller.signal.aborted) change(() => fail(true));
    } finally {
      if (!controller.signal.aborted) {
        request.current = null;
        change(() => setOpening(false));
        refresh();
      }
    }
  }
  return (
    <ViewTransition>
      <section className="closed-project card" aria-busy={opening}>
        <b>
          <bdi>{current?.name}</bdi> is closed
        </b>
        <p>
          Opening it on <bdi>{link.machine}</bdi> resumes its agents, queue and schedules.
        </p>
        {failed && (
          <p role="alert">Couldn’t open this project. Check the folder on the computer and try again.</p>
        )}
        <button disabled={disabled || opening} onClick={() => void open()}>
          {opening ? 'Opening…' : 'Open project'}
        </button>
      </section>
    </ViewTransition>
  );
}
