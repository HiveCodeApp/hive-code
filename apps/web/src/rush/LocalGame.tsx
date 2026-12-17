import { useLayoutEffect, useRef, useState } from 'react';
import league from './league/game.js?worker&url';
import court from './league/index.html?raw';
import leagueStyle from './league/style.css?inline';

// Vite's worker URL gives Rush League its own module scope. It runs in a blank
// document so it can own its DOM, audio and frame loop without navigating Hive.
type MovableParent = HTMLElement & { moveBefore?: (node: Node, before: Node | null) => void };

export default function LocalGame({
  session,
  title,
  held,
}: {
  session: { frame?: HTMLIFrameElement };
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
      // Preserve the live WebGL world only for a paused run.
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
    doc.documentElement.lang = 'en';
    doc.title = title;
    const style = doc.createElement('style');
    style.textContent = leagueStyle;
    doc.head.append(style);
    doc.body.innerHTML = court;
    const script = doc.createElement('script');
    script.type = 'module';
    script.src = league;
    script.onerror = () => fail(true);
    doc.body.append(script);
    return detach;
  }, [title, session]);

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
