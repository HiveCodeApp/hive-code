import { useEffect, useId, useRef, useState } from 'react';
import { Check, ChevronDown } from 'lucide-react';
import type { Reviewer } from '../../../packages/contracts/src/index.ts';
import { prerequisiteSlots } from '../../../packages/contracts/src/agents.ts';

function Caption({ text }: { text: string }) {
  // Keep both text layers mounted so a rapid reversal can reuse the outgoing one.
  const [pair, setPair] = useState({ first: text, second: '', showFirst: true });
  if (text !== (pair.showFirst ? pair.first : pair.second)) {
    setPair(
      pair.showFirst
        ? { ...pair, second: text, showFirst: false }
        : { ...pair, first: text, showFirst: true },
    );
  }
  return (
    <>
      <span aria-hidden={!pair.showFirst}>{pair.first}</span>
      <span aria-hidden={pair.showFirst}>{pair.second}</span>
    </>
  );
}

export function StartOrder({
  earlier,
  elsewhere,
  after,
  change,
}: {
  earlier: Reviewer[];
  elsewhere: boolean;
  after: Reviewer['after'];
  change: (value: Reviewer['after']) => void;
}) {
  const id = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const picker = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const label = 'Agent ' + (earlier.length + 1) + ' start order';
  const selected = prerequisiteSlots(after);
  const text = selected.length ? 'After ' + selected.join(', ') : 'Parallel';
  const toggle = (slot: number) => {
    const next = selected.includes(slot)
      ? selected.filter((n) => n !== slot)
      : [...selected, slot].sort((a, b) => a - b);
    change(next.length > 1 ? next : next[0]);
  };

  useEffect(() => {
    if (!open) return;
    const panel = picker.current!;
    const dismissOutside = (event: Event) => {
      const target = event.target as Node;
      if (event.type === 'scroll' && !target.contains(trigger.current)) return;
      if (target !== trigger.current && !panel.contains(target)) panel.hidePopover();
    };
    document.addEventListener('focusin', dismissOutside);
    document.addEventListener('scroll', dismissOutside, true);
    const dismiss = () => panel.hidePopover();
    window.addEventListener('resize', dismiss);
    return () => {
      document.removeEventListener('focusin', dismissOutside);
      document.removeEventListener('scroll', dismissOutside, true);
      window.removeEventListener('resize', dismiss);
    };
  }, [open]);

  return (
    <>
      <button
        ref={trigger}
        type="button"
        className="swarm-order"
        data-linked={!!selected.length}
        aria-label={label}
        aria-description={text}
        disabled={elsewhere}
        data-tip={
          elsewhere
            ? 'Agents on other computers start in parallel.'
            : !open && selected.length > 2
              ? text
              : undefined
        }
        aria-haspopup="dialog"
        popoverTarget={id}
      >
        <Caption text={text} />
        <ChevronDown size={12} />
      </button>
      <div
        ref={picker}
        id={id}
        popover="auto"
        role="dialog"
        aria-label={label}
        className="order-picker"
        onBeforeToggle={(event) => {
          if (event.newState !== 'open') return;
          const box = trigger.current!.getBoundingClientRect();
          const above = box.top > innerHeight - box.bottom;
          const style = event.currentTarget.style;
          style.setProperty('--order-right', innerWidth - box.right + 'px');
          style.top = above ? 'auto' : box.bottom + 6 + 'px';
          style.bottom = above ? innerHeight - box.top + 6 + 'px' : 'auto';
          style.maxHeight = Math.min(320, (above ? box.top : innerHeight - box.bottom) - 14) + 'px';
        }}
        onToggle={(event) => {
          const visible = event.newState === 'open';
          setOpen(visible);
          if (visible) event.currentTarget.querySelector('button')?.focus({ preventScroll: true });
        }}
      >
        <button
          type="button"
          aria-pressed={!selected.length}
          onClick={() => {
            change(undefined);
            picker.current!.hidePopover();
            trigger.current!.focus();
          }}
        >
          Parallel
          <Check size={14} />
        </button>
        <strong>Wait for all selected agents</strong>
        {earlier.map((agent, index) => (
          <label
            key={index}
            data-tip={agent.computer ? 'You can’t wait for an agent on another computer.' : undefined}
          >
            <input
              type="checkbox"
              aria-label={'Agent ' + (index + 1)}
              aria-description={agent.focus}
              disabled={!!agent.computer || elsewhere}
              checked={selected.includes(index + 1)}
              onChange={() => toggle(index + 1)}
            />
            <span className="slot-number">{index + 1}</span>
            <span>{agent.focus || 'Unassigned'}</span>
          </label>
        ))}
      </div>
    </>
  );
}
