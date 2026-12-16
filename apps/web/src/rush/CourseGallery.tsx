import { memo, useMemo, useLayoutEffect, useRef, useState, ViewTransition } from 'react';
import { ArrowUpRight, Check, Gem, Trophy, X } from 'lucide-react';
import type { WebGLRenderer } from 'three';
import { routes } from './course';
import { previews } from './previews';
import { lapTime, readBest, type CourseBest } from './records';
import './courses.css';

const groups = ['All', ...new Set(routes.map((r) => r.group))];

export function RecordLine({ best, total }: { best?: CourseBest; total: number }) {
  const stamp = best?.recordedAt ? new Date(best.recordedAt).toLocaleString() : undefined;
  return (
    <span className="roll-record" title={stamp ? 'Personal best · ' + stamp : undefined}>
      <Trophy size={13} aria-label="Personal best" />
      {best ? lapTime(best.seconds) : 'No time yet'}
      <Gem size={13} aria-label="Coins on best run" />
      {best?.coins ?? '—'}/{total}
    </span>
  );
}

export const CourseGallery = memo(function CourseGallery({
  open,
  level,
  renderer,
  choose,
  close,
}: {
  open: boolean;
  level: number;
  renderer: WebGLRenderer;
  choose: (level: number) => void;
  close: () => void;
}) {
  const [filter, setFilter] = useState('All');
  const records = useMemo(() => routes.map((_, i) => readBest(i)), [open]);
  const list = useRef<HTMLDivElement>(null);
  const back = useRef<HTMLButtonElement>(null);
  useLayoutEffect(() => {
    if (!open) return;
    back.current?.focus({ preventScroll: true });
    function escape(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.stopPropagation();
        event.preventDefault();
        close();
      }
    }
    window.addEventListener('keydown', escape, true);
    return () => window.removeEventListener('keydown', escape, true);
  }, [open, close]);

  useLayoutEffect(() => {
    if (!open) return;
    const grid = list.current!;
    const pending = new Set<HTMLCanvasElement>();
    let frame = 0;
    let preview: ReturnType<typeof previews> | undefined;
    function next() {
      frame = 0;
      const canvas = pending.values().next().value;
      if (!canvas) return;
      pending.delete(canvas);
      preview ??= previews(renderer);
      preview.draw(Number(canvas.dataset.level), canvas);
      if (pending.size) frame = requestAnimationFrame(next);
    }
    // Draw the first visible row first, then prefetch one row below it.
    const observer = new IntersectionObserver(
      (entries) => {
        for (const { target, isIntersecting } of entries) {
          const canvas = target as HTMLCanvasElement;
          if (isIntersecting && !canvas.dataset.ready) pending.add(canvas);
          else pending.delete(canvas);
        }
        if (pending.size && !frame) frame = requestAnimationFrame(next);
      },
      { root: grid, rootMargin: '0px 0px 190px' },
    );
    grid.querySelectorAll('canvas:not([data-ready])').forEach((c) => observer.observe(c));
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
      preview?.dispose();
    };
  }, [open, renderer]);

  return (
    <section className="roll-browser" aria-label="Course gallery" inert={!open} data-open={open}>
      <div className="roll-toolbar">
        <div role="group" aria-label="Course groups">
          {groups.map((group) => (
            <button
              key={group}
              aria-pressed={filter === group}
              onClick={() => {
                list.current!.scrollTop = 0;
                setFilter(group);
              }}
            >
              {group}
              {group === 'All' && <small>{routes.length}</small>}
            </button>
          ))}
        </div>
        <button ref={back} onClick={close} aria-label="Close course gallery">
          <X size={18} />
        </button>
      </div>
      <div className="roll-grid" ref={list}>
        {routes.map((route, i) => {
          const current = i === level;
          const theme =
            route.group === 'Glacier' ? 'ice' : i % 3 === 2 ? 'dusk' : i % 3 === 1 ? 'lagoon' : 'sky';
          return (
            <ViewTransition key={route.name} default="arcade-tile">
              <button
                className="roll-card"
                hidden={filter !== 'All' && route.group !== filter}
                aria-current={current ? 'true' : undefined}
                aria-label={route.name}
                onClick={() => choose(i)}
              >
                <span className="roll-landscape" data-sky={theme}>
                  <canvas aria-hidden data-level={i} />
                  <span className="roll-index">{String(i + 1).padStart(2, '0')}</span>
                  {current && (
                    <span className="roll-current">
                      <Check size={12} /> Current
                    </span>
                  )}
                </span>
                <span className="roll-caption">
                  <strong>
                    {route.name}
                    <ArrowUpRight size={16} />
                  </strong>
                  <RecordLine best={records[i]} total={route.tokens.length} />
                </span>
              </button>
            </ViewTransition>
          );
        })}
      </div>
    </section>
  );
});
