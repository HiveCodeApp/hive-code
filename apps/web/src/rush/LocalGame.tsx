import { useLayoutEffect, useRef, useState } from 'react';
import league from './league/game.js?worker&url';
import court from './league/index.html?raw';
import leagueStyle from './league/style.css?inline';
import tokenwild from './tokenwild/main.js?worker&url';
import village from './tokenwild/index.html?raw';
import base from './tokenwild/style.css?inline';
import roster from './tokenwild/roster5.css?inline';
import expansion from './tokenwild/expansion.css?inline';

// These are trusted first-party modules. No extension supplies markup or URLs.
// Vite's worker URL creates a standalone entry with its own module scope.
// Run it in a blank document so the game owns its DOM, audio and frame loop
// without navigating the detached window or requesting a separate HTML page.
const games = {
  league: { src: league, html: court, css: leagueStyle },
  tokenwild: { src: tokenwild, html: village, css: [base, roster, expansion].join('\n') },
};

type MovableParent = HTMLElement & { moveBefore?: (node: Node, before: Node | null) => void };

export default function LocalGame({
  game,
  session,
  title,
  held,
}: {
  session: { frame?: HTMLIFrameElement };
  game: keyof typeof games;
  title: string;
  held: boolean;
}) {
  const host = useRef<HTMLDivElement>(null);
  const [failed, fail] = useState(false);

  useLayoutEffect(() => {
    const container: MovableParent = host.current!;
    const frame = session.frame ?? document.createElement('iframe');
    function detach() {
      const doc = frame.contentDocument;
      doc?.defaultView?.dispatchEvent(new Event('arcade-hold'));
      // Preserve the live WebGL world only for a paused run. Tokenwild
      // checkpoints to storage and can release its renderer immediately.
      const body: MovableParent = document.body;
      if (body.moveBefore && frame.isConnected && doc?.body.hasAttribute('data-paused')) {
        frame.hidden = true;
        body.moveBefore(frame, null);
      } else {
        frame.remove();
        session.frame = undefined;
      }
    }
    if (session.frame && container.moveBefore) {
      container.moveBefore(frame, null);
      frame.hidden = false;
      return detach;
    }
    session.frame = frame;
    frame.title = title;
    frame.style.cssText = 'border:0;width:100%;height:100%;vertical-align:top';
    container.append(frame);
    const doc = frame.contentDocument!;
    const { src, html, css } = games[game];
    doc.documentElement.lang = 'en';
    doc.title = title;
    const style = doc.createElement('style');
    style.textContent = css;
    doc.head.append(style);
    doc.body.innerHTML = html;
    const script = doc.createElement('script');
    script.type = 'module';
    script.src = src;
    script.onerror = () => fail(true);
    doc.body.append(script);
    return detach;
  }, [game, title, session]);

  useLayoutEffect(() => {
    const child = session.frame?.contentWindow;
    if (!child) return;
    child.document.body.inert = held;
    if (held) child.dispatchEvent(new Event('arcade-hold'));
    else {
      child.dispatchEvent(new Event('arcade-resume'));
      child.focus();
    }
  }, [held, session]);

  if (failed) return <p role="alert">Couldn’t load {title}. Reopen the game to retry.</p>;
  return <div ref={host} style={{ height: '100%' }} />;
}
