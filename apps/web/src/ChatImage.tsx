import { apiPath } from './api';
import { createContext, useContext, useState } from 'react';
import { createPortal } from 'react-dom';
import { Image as ImageIcon } from 'lucide-react';
import { attachmentBytes } from '../../../packages/contracts/src/attachments.ts';
import { chatLink } from '../../../packages/contracts/src/chat-link.ts';
import { Modal, useModal } from './Tools';

export const ImageThread = createContext<string | undefined>(undefined);

export function imagePath(value: string) {
  if (value.length > 4096) return;
  try {
    const path = decodeURIComponent(value).replaceAll('\\', '/');
    if (/^(?:\/\/|[a-z][\w+.-]*:)/i.test(path) && !/^[a-z]:\//i.test(path)) return;
    if (/\.(?:png|jpe?g|webp)$/i.test(path)) return path;
  } catch {
    // Malformed escapes are not a project file.
  }
}

export function ChatImage({ src, alt }: { src?: string; alt?: string }) {
  const thread = useContext(ImageThread);
  const name = alt || 'Image';
  if (!src) return name;
  const web = chatLink(src);
  if (web?.startsWith('http:'))
    return (
      <a className="chat-link" href={web} data-tip={web} target="_blank" rel="noopener noreferrer">
        {name}
      </a>
    );
  const path = imagePath(src);
  const embedded =
    src.length <= 4 * Math.ceil(attachmentBytes / 3) + 32 &&
    /^data:image\/(?:png|jpeg|webp);base64,[a-z0-9+/]+=*$/i.test(src);
  const url =
    web ??
    (embedded
      ? src
      : thread && path
        ? apiPath('/api/chat-image?') + new URLSearchParams({ thread, path })
        : undefined);
  if (!url) return name;
  // A streamed replacement must get its own permission to contact a host.
  return <Preview key={url} url={url} name={name} host={web && new URL(web).host} />;
}

function Preview({ url, name, host }: { url: string; name: string; host?: string }) {
  const [state, setState] = useState(host ? 'blocked' : 'loading');
  const [open, show] = useState(false);
  const modal = useModal(() => show(false));
  const ready = state === 'ready';
  const action =
    state === 'blocked' ? 'Load image from ' + host : state === 'failed' ? 'Retry image' : 'Loading image';
  return (
    <>
      <button
        type="button"
        className="chat-image"
        data-ready={ready}
        data-tip={host ? url : undefined}
        disabled={state === 'loading'}
        aria-label={ready ? 'Enlarge ' + name : action + ' · ' + name}
        onClick={() => (ready ? show(true) : setState('loading'))}
      >
        <span className="chat-image-label">
          <ImageIcon size={16} />
          <span>{name}</span>
          <small>{action}</small>
        </span>
        <span className="chat-image-frame">
          <span>
            {(state === 'loading' || ready) && (
              <img
                alt={name}
                src={url}
                loading="lazy"
                referrerPolicy="no-referrer"
                onLoad={() => setState('ready')}
                onError={() => setState('failed')}
              />
            )}
          </span>
        </span>
      </button>
      {open &&
        createPortal(
          <Modal title="Image preview" modal={modal}>
            <figure className="attachment-full">
              <img src={url} alt={name} referrerPolicy="no-referrer" />
              <figcaption>{name}</figcaption>
            </figure>
          </Modal>,
          document.body,
        )}
    </>
  );
}
