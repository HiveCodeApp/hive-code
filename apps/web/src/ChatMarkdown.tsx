import { memo, useState } from 'react';
import Markdown, { defaultUrlTransform, type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import remend, { isWithinCodeBlock } from 'remend';
import { chatLink } from '../../../packages/contracts/src/chat-link.ts';
import { ChatImage, ImageThread, imagePath } from './ChatImage';

const components: Components = {
  img: ({ src, alt }) => <ChatImage src={typeof src === 'string' ? src : undefined} alt={alt} />,
  a: ({ href, children, node }) => {
    const url = chatLink(href);
    const linkedImage = node?.children.some((child) => child.type === 'element' && child.tagName === 'img');
    if (!url) {
      if (href && !linkedImage && imagePath(href))
        return <ChatImage src={href} alt={typeof children === 'string' ? children : undefined} />;
      return <>{children}</>;
    }
    const link = (
      <a className="chat-link" href={url} data-tip={url} target="_blank" rel="noopener noreferrer">
        {linkedImage ? 'Open link' : children || url}
      </a>
    );
    return linkedImage ? (
      <>
        {children} {link}
      </>
    ) : (
      link
    );
  },
  table: ({ children }) => (
    <div className="chat-table">
      <table>{children}</table>
    </div>
  ),
};

// Only split at paragraph boundaries. Keep containers, reference definitions
// and raw HTML together so the document still has its original semantics.
function markdownBlocks(text: string) {
  if (/<|\]:|\r/.test(text)) return [text];
  const blocks: string[] = [];
  let start = 0;
  let fence = '';
  for (const { index, 0: line } of text.matchAll(/^.+/gm)) {
    const marker = /^(`{3,}|~{3,})/.exec(line)?.[0];
    if (fence) {
      if (marker?.startsWith(fence) && !line.slice(marker.length).trim()) fence = '';
      continue;
    }
    // Nested fences need full Markdown container parsing.
    if (!marker && /(?:`{3}|~{3})/.test(line)) return [text];
    if (marker) fence = marker;
    if (
      index > start &&
      text.slice(index - 2, index) === '\n\n' &&
      !/^(?:\s|[-*+](?:\s|$)|\d{1,9}[.)])/.test(line)
    ) {
      blocks.push(text.slice(start, index));
      start = index;
    }
  }
  blocks.push(text.slice(start));
  return blocks;
}

function streamingMarkdown(text: string) {
  if (isWithinCodeBlock(text, text.length - 1)) return text;
  // A chunk can end on the opening delimiter, before there is text to format.
  const source = text.replace(/(^|[\s(:])(?:\*{1,3}|_{1,3}|`{1,2})$/, '$1');
  return remend(source, {
    linkMode: 'text-only',
    comparisonOperators: false,
    katex: false,
    singleTilde: false,
    strikethrough: false,
  });
}

const Block = memo(function Block({ text, open }: { text: string; open: boolean }) {
  return (
    <Markdown
      components={components}
      urlTransform={(value, key) => (key === 'src' || imagePath(value) ? value : defaultUrlTransform(value))}
      remarkPlugins={[[remarkGfm, { singleTilde: false }]]}
    >
      {open ? streamingMarkdown(text) : text}
    </Markdown>
  );
});

// A saved paragraph of prose or log lines can skip the Markdown syntax tree.
// Only allow literal text with soft breaks. Indentation, blank lines, trailing
// spaces, lists and GFM autolinks all need the parser. The allowlist already
// excludes / and @, but a bare www. link can consist entirely of prose characters.
export function isPlainParagraph(text: string) {
  return (
    !/[^\p{L}\p{M}\p{N} \n.,:;!?'"“”‘’()%·–—-]/u.test(text) &&
    !/^(?![\p{L}\p{N}])| $/mu.test(text) &&
    !/^\d{1,9}[.)](?: |$)|www\./im.test(text)
  );
}

export const MarkdownBody = memo(function MarkdownBody({
  text,
  streaming,
  thread,
}: {
  thread?: string;
  text: string;
  streaming: boolean;
}) {
  const [startedLive] = useState(streaming);
  // Leave a streamed reply on its original path through the final flush.
  if (!startedLive && !streaming && isPlainParagraph(text)) return <p>{text}</p>;
  const blocks = startedLive ? markdownBlocks(text) : [text];
  return (
    <ImageThread value={thread}>
      {blocks.map((block, index) => (
        <Block key={index} text={block} open={streaming && index === blocks.length - 1} />
      ))}
    </ImageThread>
  );
});

const batchSize = 320;
const wordFallback = 480;

// Use stable boundaries so the same reply reads the same way regardless of
// provider chunk size. Only the display is buffered. The full text stays in Hive.
export function visibleReply(text: string) {
  let end = 0;
  let fence = '';
  for (let start = 0; start < text.length;) {
    const newline = text.indexOf('\n', start);
    const next = newline < 0 ? text.length : newline + 1;
    const line = text.slice(start, next);
    const marker = /^ {0,3}(`{3,}|~{3,})/.exec(line)?.[1];
    if (fence || marker) {
      if (newline < 0) break;
      if (!fence && marker) fence = marker;
      else if (marker?.startsWith(fence) && line.trim() === marker) fence = '';
      // Short code samples appear together, longer ones in sets of whole lines.
      if (!fence || next - end >= batchSize) end = next;
    } else if (newline >= 0 && !line.trim()) {
      end = next;
    } else if (next - end >= batchSize) {
      // Some providers send a single long paragraph. Prefer complete sentences,
      // with a word boundary as a fallback for very long sentences.
      for (const match of line.matchAll(/[.!?…]["'”’)\]]*(?=\s)|\s/g)) {
        const boundary = start + match.index + match[0].length;
        const minimum = /^[ \t]/.test(match[0]) ? wordFallback : batchSize;
        if (boundary - end >= minimum) end = boundary;
      }
    }
    start = next;
  }
  return text.slice(0, end);
}

export const ChatMarkdown = memo(function ChatMarkdown({
  text,
  streaming,
  thread,
}: {
  thread?: string;
  text: string;
  streaming: boolean;
}) {
  return <MarkdownBody thread={thread} text={streaming ? visibleReply(text) : text} streaming={streaming} />;
});
