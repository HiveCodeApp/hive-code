import { FitAddon } from '@xterm/addon-fit';
import { WebLinksAddon } from '@xterm/addon-web-links';
import { Terminal } from '@xterm/xterm';
import { chatLink } from '../../../packages/contracts/src/chat-link.ts';
import { linkShortcut, type LinkTarget } from './terminal-link.ts';
import {
  ariaShortcut,
  createShortcutMatcher,
  defaultTerminal,
  formatShortcut,
  stroke,
} from '../../../packages/contracts/src/shortcut-keys.ts';

type ConsoleEvent =
  | { kind: 'state'; title: string; dark: boolean; login: boolean; shortcut?: string[] }
  | { kind: 'data'; value: string }
  | { kind: 'exit'; success: boolean }
  | { kind: 'focus' };
declare global {
  interface Window {
    hiveConsole: {
      ready(cols: number, rows: number): void;
      resize(cols: number, rows: number): void;
      input(value: string): void;
      ack(chars: number): void;
      link(url: string, target: LinkTarget): void;
      action(kind: 'hide' | 'end'): void;
      listen(callback: (event: ConsoleEvent) => void): void;
    };
  }
}

async function init() {
  await document.fonts.load('13px HiveMono').catch(() => {});
  const bridge = window.hiveConsole;
  const element = (id: string) => document.getElementById(id)!;
  const host = element('terminal');
  const result = element('result');
  const confirmPaste = element('confirm');
  const controls = document.querySelectorAll<HTMLButtonElement>('header > button');
  function theme(dark: boolean) {
    document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    const colors = getComputedStyle(document.body);
    return {
      background: colors.backgroundColor,
      foreground: colors.color,
      cursor: colors.getPropertyValue('--accent').trim(),
      cursorAccent: colors.backgroundColor,
      selectionBackground: dark ? '#ffca5840' : '#efaf2659',
    };
  }
  const terminal = new Terminal({
    theme: theme(true),
    fontFamily: 'HiveMono, Cascadia Mono, Consolas, monospace',
    fontSize: 13,
    lineHeight: 1.2,
    minimumContrastRatio: 4.5,
    scrollback: 3000,
    logLevel: 'off',
  });
  const fit = new FitAddon();
  terminal.loadAddon(fit);
  // Only linkify visible text. Ignore OSC hyperlinks and clipboard commands.
  for (const osc of [8, 52]) terminal.parser.registerOscHandler(osc, () => true);
  const menu = element('link-menu');
  const inside = element('inside');
  const outside = element('outside');
  terminal.loadAddon(
    new WebLinksAddon((event, text) => {
      const url = chatLink(text);
      if (!url || event.button !== 0 || !event.isTrusted || terminal.hasSelection()) return;
      const target = linkShortcut(event);
      if (target) return bridge.link(url, target);
      const choose = (target: LinkTarget) => {
        menu.hidePopover();
        focus();
        bridge.link(url, target);
      };
      inside.onclick = () => choose('hive');
      outside.onclick = () => choose('external');
      element('destination').textContent = new URL(url).host;
      // xterm activates on mouseup. Let the following click finish its native
      // popover dismissal before showing the chooser.
      requestAnimationFrame(() => {
        menu.showPopover();
        menu.style.left = Math.max(6, Math.min(event.clientX, innerWidth - menu.offsetWidth - 6)) + 'px';
        const top = event.clientY + 10;
        menu.style.top =
          Math.max(
            6,
            top + menu.offsetHeight + 6 <= innerHeight ? top : event.clientY - menu.offsetHeight - 10,
          ) + 'px';
        inside.focus();
      });
    }),
  );
  window.addEventListener('blur', () => menu.hidePopover());
  window.addEventListener('resize', () => menu.hidePopover());
  terminal.open(host);
  fit.fit();
  terminal.onResize(({ cols, rows }) => bridge.resize(cols, rows));
  new ResizeObserver(() => fit.fit()).observe(host);

  let exited = false;
  let signing = false;
  let pending: string | undefined;
  function focus() {
    if (pending !== undefined) element('cancel').focus();
    else if (exited) element('end').focus();
    else terminal.focus();
  }
  function reviewPaste(value?: string) {
    pending = value;
    confirmPaste.inert = value === undefined;
    host.inert = value !== undefined;
    for (const button of controls) button.inert = host.inert;
  }
  host.addEventListener(
    'paste',
    (event) => {
      const value = event.clipboardData?.getData('text/plain');
      if (!value || !/[\x00-\x1f\x7f]/.test(value)) return;
      event.stopImmediatePropagation();
      event.preventDefault();
      if (exited) return;
      reviewPaste(value);
      focus();
    },
    true,
  );
  window.addEventListener('blur', () => reviewPaste());
  element('cancel').onclick = () => {
    reviewPaste();
    focus();
  };
  element('paste').onclick = () => {
    const value = pending;
    reviewPaste();
    if (value && !exited) terminal.paste(value);
    focus();
  };
  element('clear').onclick = () => {
    terminal.clear();
    focus();
  };
  element('end').onclick = () => bridge.action('end');
  element('hide').onclick = () => bridge.action('hide');
  const matcher = createShortcutMatcher<'terminal'>();
  let shortcut = defaultTerminal;
  window.addEventListener('blur', matcher.reset);
  document.addEventListener('pointerdown', matcher.reset);
  document.addEventListener(
    'keydown',
    (event) => {
      if (event.key === 'Escape' && pending !== undefined) {
        event.preventDefault();
        reviewPaste();
        focus();
      }
      const key = stroke(event);
      if (!key || event.repeat) return;
      const match = matcher.match(key, { terminal: shortcut });
      if (match) {
        event.preventDefault();
        event.stopPropagation();
        if (match === 'terminal') bridge.action('hide');
      }
    },
    true,
  );
  // Keep Ctrl+C available for interrupt when there is no selection.
  terminal.attachCustomKeyEventHandler((event) => {
    if (!event.ctrlKey || event.altKey) return true;
    return event.code !== 'KeyV' && !(event.code === 'KeyC' && terminal.hasSelection());
  });
  terminal.onData((value) => {
    if (!exited) bridge.input(value);
  });
  bridge.listen((event) => {
    switch (event.kind) {
      case 'state': {
        matcher.reset();
        shortcut = event.shortcut ?? defaultTerminal;
        const hide = element('hide');
        hide.title = 'Hide terminal' + (shortcut.length ? ' (' + formatShortcut(shortcut) + ')' : '');
        const aria = ariaShortcut(shortcut);
        if (aria) hide.setAttribute('aria-keyshortcuts', aria);
        else hide.removeAttribute('aria-keyshortcuts');
        signing = event.login;
        element('title').textContent = event.title;
        document.body.classList.toggle('signing', signing);
        terminal.options.theme = theme(event.dark);
        break;
      }
      case 'data':
        terminal.write(event.value, () => bridge.ack(event.value.length));
        break;
      case 'exit': {
        exited = true;
        terminal.options.disableStdin = true;
        reviewPaste();
        document.body.classList.add('done');
        result.classList.toggle('failed', !event.success);
        if (signing) result.textContent = event.success ? 'Sign-in finished' : 'Sign-in incomplete';
        else result.textContent = event.success ? 'Session ended' : 'Session ended with an error';
        const end = element('end');
        end.title = 'Close terminal';
        end.setAttribute('aria-label', end.title);
        if (document.hasFocus()) focus();
        break;
      }
      case 'focus':
        focus();
        break;
    }
  });
  bridge.ready(terminal.cols, terminal.rows);
  focus();
}
void init();
