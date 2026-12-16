import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { chatLink } from '../packages/contracts/src/chat-link.ts';
import { ChatMarkdown, MarkdownBody, visibleReply } from '../apps/web/src/ChatMarkdown.tsx';

const render = (text: string, streaming = true) =>
  renderToStaticMarkup(createElement(MarkdownBody, { text, streaming }));

test('even character-at-a-time streams only reveal paragraphs and flush the final fragment', () => {
  const first = 'First **paragraph**. Another sentence.\n\n';
  const second = 'Second paragraph.\r\n \r\n';
  const text = first + second + 'Last partial';
  const frames = new Set<string>();
  for (let end = 1; end <= text.length; end++) frames.add(visibleReply(text.slice(0, end)));
  assert.deepEqual([...frames], ['', first, first + second]);
  const chat = (streaming: boolean) => renderToStaticMarkup(createElement(ChatMarkdown, { text, streaming }));
  assert.doesNotMatch(chat(true), /Last partial/);
  assert.match(chat(true), /<strong>paragraph<\/strong>/);
  assert.equal(chat(false), render(text, false));
});

test('long replies progress in stable batches and code appears in whole lines', () => {
  const sentence = 'word '.repeat(65) + 'done. ';
  assert.equal(visibleReply(sentence + 'Next'), sentence.trimEnd());
  const prose = 'alpha '.repeat(300);
  const frames = new Set<string>();
  for (let end = 1; end <= prose.length; end++) frames.add(visibleReply(prose.slice(0, end)));
  assert.equal(frames.size, 4);
  assert.ok([...frames].every((frame) => !frame || frame.endsWith('alpha ')));
  const start = 'Before\n\n';
  const code = '~~~js\nconst n = 1;\n\nconsole.log(n);\n';
  assert.equal(visibleReply(start + code), start);
  assert.equal(visibleReply(start + code + '~~~\nAfter'), start + code + '~~~\n');
  const longCode = start + code + 'console.log(n);\n'.repeat(42) + 'console.lo';
  assert.ok(visibleReply(longCode).endsWith('console.log(n);\n'));
});

test('bold text is formatted even when either delimiter spans several updates', () => {
  const text = 'Check **the first step** now.\n\n**Next action**';
  for (let end = 1; end <= text.length; end++) {
    const prefix = text.slice(0, end);
    assert.doesNotMatch(render(prefix), /\*/, prefix);
  }
  assert.equal(render('Check **the first'), '<p>Check <strong>the first</strong></p>');
  assert.equal(render('Check **the first', false), '<p>Check **the first</p>');
  assert.equal(render('Use `node'), '<p>Use <code>node</code></p>');
  assert.equal(render('Open [docs](https://exa'), '<p>Open docs</p>');
});

test('streaming preserves lists, literal code, references and link restrictions', () => {
  for (const text of [
    'Before\n\n1. First\n\n2. Next\n\n    More\n\nAfter',
    'Before\n\n```js\nconst example = "**bold**";\n\nnext();\n```\n\nAfter',
    'Read [the notes][id].\n\n[id]: https://example.org',
  ]) {
    assert.equal(render(text).replaceAll('>\n<', '><'), render(text, false).replaceAll('>\n<', '><'));
  }
  assert.match(render('```js\nconst n = a *'), /a \*/);
  for (const live of [true, false]) {
    assert.doesNotMatch(render('![secret](https://example.org/pixel)', live), /<img/);
    assert.doesNotMatch(render('[unsafe](javascript:foo)', live), /javascript:/);
  }
});

test('web links preserve labels, references, punctuation and query strings', () => {
  for (const live of [true, false]) {
    const html = render(
      'Read [**release notes**][id] or (https://example.org/a_(b)?a=1&b=2#part).\n\n' +
        'Also <http://localhost:4317/docs> and www.example.org.\n\n[id]: https://example.org/notes',
      live,
    );
    assert.equal(html.match(/<a /g)?.length, 4);
    assert.match(html, /href="https:\/\/example.org\/notes"[^>]*><strong>release notes<\/strong>/);
    assert.ok(html.includes('href="https://example.org/a_(b)?a=1&amp;b=2#part"'));
    assert.ok(html.includes('href="http://localhost:4317/docs"'));
    assert.ok(html.includes('href="http://www.example.org/"'));
    assert.equal(html.match(/target="_blank" rel="noopener noreferrer"/g)?.length, 4);
    assert.equal(html.match(/data-tip=/g)?.length, 4);
  }
});

test('unsupported links keep their labels and code samples stay literal', () => {
  for (const href of [
    '',
    '/api/state',
    '#thread',
    '//example.org',
    'https:///missing',
    'https://example.org:99999',
    'file:///sample',
    'javascript:alert(1)',
    'data:text/plain,foo',
    'mailto:name@example.org',
    'https://name@example.org/path',
  ]) {
    assert.equal(render('[label](' + href + ')', false), '<p>label</p>', href);
  }
  const code = '`https://example.org`\n\n```\nhttps://example.org\n```';
  assert.doesNotMatch(render(code), /<a /);
  assert.doesNotMatch(render(code, false), /<a /);
});

test('tables, task lists and strikethrough work in streamed and saved replies', () => {
  const text = 'Site | Count\n--- | ---:\n[Docs](https://example.org) | 3\n\n- [x] ~~Done~~\n- [ ] Next';
  for (const live of [true, false]) {
    const html = render(text, live);
    assert.match(html, /<table>.*<th>Site<\/th>.*<td><a .*<\/table>/s);
    assert.match(html, /<td style="text-align:right">3<\/td>/);
    assert.match(html, /type="checkbox" disabled="" checked=""/);
    assert.match(html, /<del>Done<\/del>/);
    assert.match(html, /type="checkbox" disabled=""\/> Next/);
  }
});

test('desktop link validation accepts only absolute web destinations', () => {
  for (const invalid of [
    null,
    {},
    ['https://example.org'],
    'file:///app',
    'custom://app',
    '/api/state',
    'https://example.org\\path',
    'https://example.org/\nfoo',
    'https://user@example.org',
    'https://:pass@example.org',
    'https://',
    'https:///docs',
  ])
    assert.equal(chatLink(invalid), undefined);
  assert.equal(chatLink('HTTPS://EXAMPLE.ORG/path?x=1#two'), 'https://example.org/path?x=1#two');
  assert.equal(chatLink('http://[::1]:4317'), 'http://[::1]:4317/');
});

test('remote images require a click, embedded raster images render, and unsafe sources stay inert', () => {
  const html = render('[![Preview](https://images.example.org/demo)](https://example.org/)', false);
  assert.doesNotMatch(html, /<img/);
  assert.match(html, /Load image from images.example.org/);
  assert.match(html, /<\/button> <a .*Open link<\/a>/);
  assert.match(
    render('![Preview](data:image/png;base64,iVBORw0KGgo=)', false),
    /<img .*src="data:image\/png/,
  );
  for (const src of [
    'javascript:foo',
    'file:///photo.png',
    'data:image/svg+xml;base64,AAAA',
    '//example.org/img.png',
  ]) {
    assert.equal(render('![Preview](' + src + ')', false), '<p>Preview</p>');
  }
  for (const src of ['./image%20one.png', 'C:/project/image.jpg', '/tmp/test.webp']) {
    const local = renderToStaticMarkup(
      createElement(MarkdownBody, {
        text: '[Preview](' + src + ')',
        streaming: false,
        thread: 'demo',
      }),
    );
    assert.match(local, /<img .*src="\/api\/chat-image\?thread=demo&amp;path=/);
  }
});
