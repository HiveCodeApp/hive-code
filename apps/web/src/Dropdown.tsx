import { accountLabel } from './accountLabel';
import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Check, ChevronDown } from 'lucide-react';
import type { Account } from '../../../packages/contracts/src/index.ts';
import { AgentIcon } from './Accounts';
import { AccountIcon } from './AccountIcon';
import './dropdown.css';

type Option = {
  value: string;
  label: string;
  fontFamily?: string;
  disabled?: boolean;
  account?: Account;
  summary?: string;
  description?: string;
};
type Group = { heading: string | Account; options: Option[] };
type Props = {
  'aria-label': string;
  'aria-invalid'?: boolean;
  className?: string;
  tip?: string;
  disabled?: boolean;
  value: string;
  onChange: (value: string) => void;
  options: (Option | Group)[];
  children?: ReactNode;
};

export function accountOption(account: Account): Option {
  return { account, value: account.id, label: accountLabel(account) };
}

function AccountLabel({ account, compact }: { account: Account; compact?: boolean }) {
  return (
    <>
      <AgentIcon provider={account.provider} />
      <AccountIcon account={account} />
      <span className="dropdown-label">
        {compact && account.billing === 'api' ? 'API billing · ' + account.label : accountLabel(account)}
        {!compact && account.email && <small>{account.email}</small>}
      </span>
    </>
  );
}

function TriggerValue({ item }: { item?: Option }) {
  const [last, setLast] = useState(item);
  const [outgoing, setOutgoing] = useState<Option>();
  if (last?.value !== item?.value || last?.label !== item?.label) {
    setLast(item);
    setOutgoing(window.matchMedia('(prefers-reduced-motion: reduce)').matches ? undefined : last);
  }
  const content = (option?: Option) =>
    option?.account ? (
      <AccountLabel account={option.account} compact />
    ) : (
      <span className="dropdown-label">{option?.summary ?? option?.label}</span>
    );
  return (
    <span className="dropdown-value">
      {outgoing && (
        <span aria-hidden className="dropdown-old" onAnimationEnd={() => setOutgoing(undefined)}>
          {content(outgoing)}
        </span>
      )}
      <span key={item?.value} className="dropdown-current">
        {content(item)}
      </span>
    </span>
  );
}

// The top layer escapes scrolling panels. Keep the portal inside its dialog so it isn't inert.
function position(button: HTMLElement, list: HTMLElement) {
  const rect = button.getBoundingClientRect();
  const above = rect.top - 14;
  const below = innerHeight - rect.bottom - 14;
  list.style.minWidth = Math.min(rect.width, innerWidth - 16) + 'px';
  const up = below < Math.min(list.scrollHeight + 2, 380) && above > below;
  list.style.maxHeight = Math.min(380, up ? above : below) + 'px';
  list.style.left = Math.max(8, Math.min(rect.left, innerWidth - list.offsetWidth - 8)) + 'px';
  const top = up ? rect.top - list.offsetHeight - 6 : rect.bottom + 6;
  list.style.top = Math.max(8, Math.min(top, innerHeight - list.offsetHeight - 8)) + 'px';
  list.style.transformOrigin = up ? 'bottom' : 'top';
}

export function Dropdown({
  options,
  value,
  onChange,
  disabled,
  className = '',
  children,
  tip,
  ...aria
}: Props) {
  const id = useId();
  const button = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const search = useRef({ text: '', time: 0 });
  const [host, setHost] = useState<HTMLElement | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [cursor, setCursor] = useState<string>();
  const open = expanded && !disabled;
  const items = options.flatMap((item) => ('options' in item ? item.options : [item]));
  const selected = items.find((item) => item.value === value);
  const enabled = items.filter((item) => !item.disabled);
  const active = enabled.find((item) => item.value === cursor) ?? enabled[0];
  const activeId = active && id + '-' + items.indexOf(active);

  function show(item = selected) {
    const trigger = button.current!;
    trigger.focus({ preventScroll: true });
    setHost(trigger.closest('dialog') ?? document.body);
    setCursor(item?.value);
    setExpanded(true);
  }
  function close() {
    search.current.text = '';
    setExpanded(false);
  }
  function choose(item: Option) {
    if (item.disabled) return;
    close();
    button.current?.focus({ preventScroll: true });
    if (value !== item.value) onChange(item.value);
  }

  useLayoutEffect(() => {
    const menu = list.current;
    const trigger = button.current!;
    if (!menu) return;
    if (!open) {
      close();
      let cancelled = false;
      Promise.allSettled(menu.getAnimations().map((a) => a.finished)).then(() => {
        if (!cancelled) setHost(null);
      });
      return () => {
        cancelled = true;
      };
    }
    if (!menu.matches(':popover-open')) menu.showPopover();
    const place = () => position(trigger, menu);
    place();
    const observer = new ResizeObserver(place);
    observer.observe(trigger);
    observer.observe(menu);
    const outside = (event: PointerEvent) => {
      const target = event.target;
      if (!(target instanceof Element)) return;
      if (menu.contains(target) || trigger.contains(target)) return;
      close();
      trigger.focus({ preventScroll: true });
      if (!target.closest('button, input, textarea, a, [tabindex], [contenteditable]'))
        event.preventDefault();
    };
    document.addEventListener('pointerdown', outside, true);
    window.addEventListener('resize', place);
    document.addEventListener('scroll', place, true);
    return () => {
      observer.disconnect();
      document.removeEventListener('pointerdown', outside, true);
      window.removeEventListener('resize', place);
      document.removeEventListener('scroll', place, true);
    };
  }, [open, host]);

  useLayoutEffect(() => {
    if (open && activeId) document.getElementById(activeId)?.scrollIntoView({ block: 'nearest' });
  }, [open, activeId]);

  function keyDown(event: KeyboardEvent<HTMLButtonElement>) {
    const { key } = event;
    if (event.ctrlKey || event.metaKey || event.nativeEvent.isComposing) return;
    if (key === 'Tab') return close();
    if (key === 'Escape' && open) close();
    else if (key === 'Enter' || key === ' ') {
      if (!open) show();
      else if (active) choose(active);
    } else if (key === 'Home' || key === 'End') show(key === 'Home' ? enabled[0] : enabled.at(-1));
    else if (key === 'ArrowDown' || key === 'ArrowUp') {
      const step = key === 'ArrowDown' ? 1 : -1;
      if (!open) show(selected && !selected.disabled ? selected : step > 0 ? enabled[0] : enabled.at(-1));
      else if (active) show(enabled.at((enabled.indexOf(active) + step) % enabled.length));
    } else if (key.length === 1 && !event.altKey) {
      const now = performance.now();
      const previous = now - search.current.time < 600 ? search.current.text : '';
      const letter = key.toLocaleLowerCase();
      const text = previous === letter ? letter : previous + letter;
      search.current = { text, time: now };
      const start = (open && active ? enabled.indexOf(active) : -1) + (text.length === 1 ? 1 : 0);
      const match = [...enabled.slice(start), ...enabled.slice(0, start)].find((item) =>
        item.label.toLocaleLowerCase().startsWith(text),
      );
      if (match) show(match);
    } else return;
    event.preventDefault();
    event.stopPropagation();
  }

  function row(item: Option) {
    return (
      <div
        key={item.value}
        id={id + '-' + items.indexOf(item)}
        role="option"
        aria-selected={item === selected}
        aria-disabled={item.disabled}
        data-value={item.value}
        data-active={item === active}
        onPointerMove={(e) => {
          if (!item.disabled && e.pointerType === 'mouse') setCursor(item.value);
        }}
        onClick={() => choose(item)}
      >
        {item.account ? (
          <AccountLabel account={item.account} />
        ) : (
          <span
            className="dropdown-label"
            style={item.fontFamily ? { fontFamily: item.fontFamily } : undefined}
          >
            {item.label}
            {item.description && <small className="option-description">{item.description}</small>}
          </span>
        )}
        <Check size={15} aria-hidden />
      </div>
    );
  }

  return (
    <>
      <button
        type="button"
        ref={button}
        role="combobox"
        {...aria}
        className={'dropdown ' + className}
        aria-expanded={open}
        aria-controls={host ? id : undefined}
        aria-activedescendant={open ? activeId : undefined}
        disabled={disabled}
        value={value}
        data-tip={!open ? (tip ?? selected?.account?.email) : undefined}
        onClick={() => (open ? close() : show())}
        onKeyDown={keyDown}
        onBlur={close}
      >
        <TriggerValue item={selected} />
        {children}
        <ChevronDown size={14} aria-hidden />
      </button>
      {host &&
        createPortal(
          <div
            ref={list}
            id={id}
            popover="manual"
            className="dropdown-menu"
            role="listbox"
            aria-label={open ? aria['aria-label'] + ' options' : undefined}
            inert={!open}
            onMouseDown={(e) => e.preventDefault()}
            onClick={(e) => e.stopPropagation()}
          >
            {options.map((item) => {
              if (!('options' in item)) return row(item);
              if (!item.options.length) return null;
              const heading = item.heading;
              const name = typeof heading === 'string' ? heading : heading.label;
              return (
                <div role="group" key={typeof heading === 'string' ? heading : heading.id} aria-label={name}>
                  <div className="dropdown-heading" aria-hidden>
                    {typeof heading === 'string' ? heading : <AccountLabel account={heading} />}
                  </div>
                  {item.options.map(row)}
                </div>
              );
            })}
          </div>,
          host,
        )}
    </>
  );
}
