import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { isPlainParagraph, MarkdownBody } from '../apps/web/src/ChatMarkdown.tsx';

const render = (text: string) =>
  renderToStaticMarkup(createElement(MarkdownBody, { text, streaming: false }));
const parsed = (text: string) =>
  renderToStaticMarkup(
    createElement(Markdown, { children: text, remarkPlugins: [[remarkGfm, { singleTilde: false }]] }),
  );

test('saved prose and long log paragraphs render exactly like Markdown with GFM', () => {
  const lines = Array.from(
    { length: 64 },
    (_, i) => 'Row ' + i + ' · Sort by date, keep equal keys in order and omit empty groups.',
  );
  for (const text of [
    'Review table 2 · Group 12\n' + lines.join('\n'),
    'Row 12 for analysis.  Sort by date, keep equal keys in order and omit empty groups.',
    'It\'s at 75% (after 1.5 seconds).\nNext: “Save” or "Retry"?',
    'Café — déjà vu!\n世界\n3.14 seconds\nSecond-to-last',
  ]) {
    assert.equal(isPlainParagraph(text), true);
    assert.equal(render(text), parsed(text));
  }
});

test('ambiguous whitespace, line breaks and Markdown constructs use the parser', () => {
  for (const text of [
    '',
    ' ',
    '\nstart',
    'end\n',
    'text\n\nnext',
    'line\r\nother',
    'line\tother',
    'soft \nbreak',
    'hard  \nbreak',
    'line\\\nbreak',
    'trailing space ',
    '    indented',
    'text\n continuation',
    'text\n1. list',
    '1) list',
    'text\n1.',
    'text\n- bullet',
    'title\n---',
    '# heading',
    'quote\n> nested',
    'code `sample`',
    'a **word**',
    'some _text_',
    'a ~~word~~',
    'A &amp; B',
    'zero\0byte',
  ]) {
    assert.equal(isPlainParagraph(text), false, JSON.stringify(text));
    assert.equal(render(text), parsed(text), JSON.stringify(text));
  }
});

test('tables, autolinks, images, HTML and unsafe links always use the existing chat components', () => {
  for (const text of [
    'title\n:---:',
    'one | two\n--- | ---',
    'See WWW.example.org.',
    'Visit (www.example.org) now.',
    'Next line\nwww.example.org',
    'Contact reader@example.org',
    'Go to https://example.org',
    '<https://example.org>',
    '<img src="example.png">',
    '![Preview](https://example.org/pixel.png)',
    '[Hidden](javascript:alert)',
  ])
    assert.equal(isPlainParagraph(text), false, text);
  assert.match(render('one | two\n--- | ---'), /class="chat-table"/);
  assert.match(render('Visit (www.example.org) now.'), /href="http:\/\/www\.example\.org\/"/);
  assert.match(render('![Preview](https://example.org/pixel.png)'), /Load image from example.org/);
  assert.equal(render('[Hidden](javascript:alert)'), '<p>Hidden</p>');
});
