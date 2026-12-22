import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  MarkdownContent,
  sanitizeMarkdownLinkHref,
} from '../src/features/ai/components/MarkdownContent.jsx';

function render(content) {
  return renderToStaticMarkup(createElement(MarkdownContent, { content }));
}

function assertNoAnchor(html) {
  assert.doesNotMatch(html, /<a\b/);
  assert.doesNotMatch(html, /href=/);
}

test('headings keep the existing level offset', () => {
  const html = render('# One\n## Two\n##### Five\n###### Six');

  assert.match(html, /<h2>One<\/h2>/);
  assert.match(html, /<h3>Two<\/h3>/);
  assert.match(html, /<h6>Five<\/h6>/);
  assert.match(html, /<h6>Six<\/h6>/);
  assert.doesNotMatch(html, /<h1>/);
});

test('paragraphs preserve internal newlines', () => {
  const html = render('first line\nsecond line\n\nthird line');

  assert.match(html, /<p>first line\nsecond line<\/p>/);
  assert.match(html, /<p>third line<\/p>/);
});

test('inline code, bold and italic behavior is preserved', () => {
  const html = render('**bold** and __strong__ and *italic* and _em_ and `code`');

  assert.match(html, /<strong>bold<\/strong>/);
  assert.match(html, /<strong>strong<\/strong>/);
  assert.match(html, /<em>italic<\/em>/);
  assert.match(html, /<em>em<\/em>/);
  assert.match(html, /<code>code<\/code>/);
});

test('lists and blockquotes are preserved', () => {
  const html = render('- one\n- two\n\n1. first\n2. second\n\n> quoted one\n> quoted two');

  assert.match(html, /<ul><li>one<\/li><li>two<\/li><\/ul>/);
  assert.match(html, /<ol><li>first<\/li><li>second<\/li><\/ol>/);
  assert.match(html, /<blockquote><p>quoted one<\/p><p>quoted two<\/p><\/blockquote>/);
});

test('ordered lists preserve a non-1 start value including 0', () => {
  const html = render('0. Zero\n1. One\n2. Two');

  assert.match(html, /<ol start="0">/);
  assert.match(html, /<li>Zero<\/li><li>One<\/li><li>Two<\/li>/);
});

test('horizontal rules are preserved', () => {
  const html = render('above\n\n---\n\nbelow');

  assert.match(html, /<hr\/>/);
});

test('closed and unclosed fenced code blocks are preserved', () => {
  const closed = render('```js\nconst x = 1;\n```');
  const unclosed = render('```js\nconst x = 1;');

  assert.match(
    closed,
    /<pre class="ai-code-block"><code class="language-js">const x = 1;<\/code><\/pre>/
  );
  assert.match(
    unclosed,
    /<pre class="ai-code-block"><code class="language-js">const x = 1;<\/code><\/pre>/
  );
});

test('raw HTML remains escaped text', () => {
  const html = render('<script>alert(1)</script> and <img src=x onerror=alert(1)>');

  assert.doesNotMatch(html, /<script/);
  assert.doesNotMatch(html, /<img/);
  assert.match(html, /&lt;script&gt;/);
  assert.match(html, /alert\(1\)/);
});

test('valid tables render headers, rows and alignment classes', () => {
  const html = render('| Name | Qty | Note |\n| :--- | ---: | :---: |\n| A | 1 | ok |');

  assert.match(html, /<div class="ai-table-wrapper"><table>/);
  assert.match(html, /<th[^>]*class="ai-table__th ai-table__th--left"[^>]*>Name<\/th>/);
  assert.match(html, /<th[^>]*class="ai-table__th ai-table__th--right"[^>]*>Qty<\/th>/);
  assert.match(html, /<th[^>]*class="ai-table__th ai-table__th--center"[^>]*>Note<\/th>/);
  assert.match(html, /<td[^>]*class="ai-table__td ai-table__td--left"[^>]*>A<\/td>/);
  assert.match(html, /<td[^>]*class="ai-table__td ai-table__td--right"[^>]*>1<\/td>/);
  assert.match(html, /<td[^>]*class="ai-table__td ai-table__td--center"[^>]*>ok<\/td>/);
  assert.match(html, /scope="col"/);
});

test('default table alignment does not add alignment classes', () => {
  const html = render('| A | B |\n| --- | --- |\n| a | b |');

  assert.match(html, /<table>/);
  assert.doesNotMatch(html, /ai-table__th--/);
  assert.doesNotMatch(html, /ai-table__td--/);
});

test('tables preserve escaped pipes and inline code in cells', () => {
  const html = render('| Cell | Value |\n| --- | --- |\n| a \\| b | `x|y` |');

  assert.match(html, /<td[^>]*>a \| b<\/td>/);
  assert.match(html, /<code>x\|y<\/code>/);
});

test('invalid separators and mismatched column counts do not create tables', () => {
  const invalidSeparator = render('| A | B |\n| -- | --- |\n| x | y |');
  const mismatched = render('| A | B |\n| --- | --- | --- |\n| x | y | z |');

  assert.doesNotMatch(invalidSeparator, /<table/);
  assert.match(invalidSeparator, /\| A \| B \|/);
  assert.doesNotMatch(mismatched, /<table/);
  assert.match(mismatched, /\| A \| B \|/);
});

test('missing and extra table body cells are normalized', () => {
  const html = render('| A | B | C |\n| --- | --- | --- |\n| one |\n| two | x | y | z |');

  assert.equal((html.match(/<td\b/g) ?? []).length, 6);
  assert.match(html, /<td[^>]*>one<\/td><td[^>]*><\/td><td[^>]*><\/td>/);
  assert.match(html, /<td[^>]*>two<\/td><td[^>]*>x<\/td><td[^>]*>y<\/td>/);
  assert.doesNotMatch(html, />z</);
});

test('links work inside table cells', () => {
  const html = render('| Docs |\n| --- |\n| [SPEC](https://example.com) |');

  assert.match(
    html,
    /<td[^>]*><a href="https:\/\/example\.com\/" target="_blank" rel="noopener noreferrer">SPEC<\/a><\/td>/
  );
});

test('sanitizeMarkdownLinkHref accepts only absolute credential-free HTTP(S) URLs', () => {
  assert.equal(sanitizeMarkdownLinkHref('https://example.com'), 'https://example.com/');
  assert.equal(
    sanitizeMarkdownLinkHref('http://example.com/docs?q=ai#section'),
    'http://example.com/docs?q=ai#section'
  );
  assert.equal(sanitizeMarkdownLinkHref(undefined), null);

  const rejected = [
    'javascript:alert(1)',
    'JavaScript:alert(1)',
    'data:text/html,<script>',
    'DATA:text/html,x',
    'vbscript:msgbox(1)',
    'VBSCRIPT:msgbox(1)',
    'file:///etc/passwd',
    'ftp://example.com',
    '',
    '/docs',
    'docs',
    '//example.com',
    'https://user:pass@example.com',
    'https://user@example.com',
    'https://:pass@example.com',
    'https://',
    'https://example.com/a b',
    'java\u0000script:alert(1)',
    'https://exa\u200Bmple.com',
    'https://exa\u200Cmple.com',
    'https://exa\u200Dmple.com',
    'https://exa\uFEFFmple.com',
    ' \thttps://example.com',
    'https://example.com\n',
  ];

  for (const destination of rejected) {
    assert.equal(sanitizeMarkdownLinkHref(destination), null, destination);
  }
});

test('valid HTTP and HTTPS links render as safe anchors', () => {
  const plain = render('[SPEC](https://example.com)');
  const withQueryAndFragment = render('[Documentation](https://example.com/docs?q=ai#section)');

  assert.match(
    plain,
    /<a href="https:\/\/example\.com\/" target="_blank" rel="noopener noreferrer">SPEC<\/a>/
  );
  assert.match(
    withQueryAndFragment,
    /<a href="https:\/\/example\.com\/docs\?q=ai#section" target="_blank" rel="noopener noreferrer">Documentation<\/a>/
  );
});

test('formatted link labels use the existing inline renderer without nested anchors', () => {
  const html = render(
    '[**Bold label**](https://example.com) [*Italic label*](https://example.com) [`Code label`](https://example.com) [Code label](https://example.com)'
  );

  assert.match(html, /<a[^>]*><strong>Bold label<\/strong><\/a>/);
  assert.match(html, /<a[^>]*><em>Italic label<\/em><\/a>/);
  assert.match(html, /<a[^>]*><code>Code label<\/code><\/a>/);
  assert.match(html, /<a[^>]*>Code label<\/a>/);
  assert.equal((html.match(/<a\b/g) ?? []).length, 4);
});

test('incomplete and malformed links stay literal text', () => {
  const sources = [
    '[SPEC](https://example.com',
    '[SPEC]',
    '[SPEC]()',
    '[SPEC](https://example.com extra)',
    '[SPEC](   )',
  ];

  for (const source of sources) {
    const html = render(source);
    assertNoAnchor(html);
    assert.match(html, /SPEC/);
  }
});

test('unsafe and disallowed links never become anchors', () => {
  const sources = [
    '[x](javascript:alert(1))',
    '[x](JavaScript:alert(1))',
    '[x](data:text/html,<script>alert(1)</script>)',
    '[x](DATA:text/html,x)',
    '[x](vbscript:msgbox(1))',
    '[x](VBSCRIPT:msgbox(1))',
    '[x](file:///etc/passwd)',
    '[x](/docs)',
    '[x](docs)',
    '[x](//example.com)',
    '[x](https://user:pass@example.com)',
    '[x](java\u0000script:alert(1))',
  ];

  for (const source of sources) {
    const html = render(source);
    assertNoAnchor(html);
    assert.match(html, /\[x\]/);
    assert.doesNotMatch(html, /href="[^"]*(?:javascript|data|vbscript|file|ftp)/i);
  }
});

test('unfinished links stay visible and only become anchors when complete', () => {
  const stages = ['[SPEC', '[SPEC]', '[SPEC](https://example.com', '[SPEC](https://example.com)'];

  for (const stage of stages.slice(0, -1)) {
    const html = render(stage);
    assert.match(html, /SPEC/);
    assertNoAnchor(html);
  }

  const complete = render(stages.at(-1));
  assert.match(complete, /SPEC/);
  assert.match(complete, /<a\b/);
});

test('unfinished bold and italic text never disappears', () => {
  assert.match(render('**bold'), /bold/);
  assert.doesNotMatch(render('**bold'), /<strong>/);
  assert.match(render('**bold**'), /<strong>bold<\/strong>/);

  assert.match(render('*italic'), /italic/);
  assert.doesNotMatch(render('*italic'), /<em>/);
  assert.match(render('*italic**'.slice(0, -1)), /italic/);
  assert.match(render('*italic*'), /<em>italic<\/em>/);
});

test('growing tables keep header and body text visible', () => {
  const stages = [
    '| A | B |',
    '| A | B |\n| --- | --- |',
    '| A | B |\n| --- | --- |\n| one | two |',
  ];

  for (const stage of stages) {
    const html = render(stage);
    assert.match(html, /A/);
    assert.match(html, /B/);
  }

  assert.doesNotMatch(render(stages[0]), /<table/);
  assert.match(render(stages[1]), /<table>/);
  assert.match(render(stages[2]), /one/);
  assert.match(render(stages[2]), /two/);
  assert.equal((render(stages[2]).match(/<td\b/g) ?? []).length, 2);
});

test('growing lists keep items visible', () => {
  const stages = ['- one', '- one\n- two', '- one\n- two\n- three'];

  for (let i = 0; i < stages.length; i += 1) {
    const html = render(stages[i]);
    assert.equal((html.match(/<li>/g) ?? []).length, i + 1);
    assert.match(html, /one/);

    if (i >= 1) {
      assert.match(html, /two/);
    }
    if (i >= 2) {
      assert.match(html, /three/);
    }
  }
});

test('unclosed code fences keep streamed code text visible', () => {
  const stages = ['```js', '```js\nconst x = 1;', '```js\nconst x = 1;\n// more'];

  for (const stage of stages) {
    assert.match(render(stage), /<pre class="ai-code-block">/);
  }

  assert.match(render(stages[1]), /const x = 1;/);
  assert.match(render(stages[2]), /const x = 1;/);
  assert.match(render(stages[2]), /\/\/ more/);
});

test('invisible Unicode format characters are rejected before URL parsing', () => {
  const characters = [
    ['U+200B', '\u200B'],
    ['U+200C', '\u200C'],
    ['U+200D', '\u200D'],
    ['U+FEFF', '\uFEFF'],
  ];

  for (const [name, character] of characters) {
    const destination = `https://exa${character}mple.com`;
    const html = render(`[x](${destination})`);

    assert.equal(sanitizeMarkdownLinkHref(destination), null, name);
    assertNoAnchor(html);
    assert.match(html, /\[x\]/);
  }
});

test('image syntax stays literal for safe and unsafe destinations', () => {
  const sources = [
    '![alt](https://example.com)',
    '![alt](javascript:alert(1))',
    'before ![alt](https://x) after',
  ];

  for (const source of sources) {
    const html = render(source);
    assertNoAnchor(html);
    assert.match(html, /!\[alt\]/);
  }

  const surrounded = render('before ![alt](https://x) after');
  assert.match(surrounded, /before/);
  assert.match(surrounded, /after/);
});

test('balanced and nested parentheses in destinations are preserved', () => {
  const balanced = render('[x](https://example.com/a(b))');
  const nested = render('[x](https://example.com/a(b(c)))');
  const unmatched = render('[x](https://example.com/a(b)');

  assert.match(
    balanced,
    /<a href="https:\/\/example\.com\/a\(b\)" target="_blank" rel="noopener noreferrer">x<\/a>/
  );
  assert.match(nested, /<a href="https:\/\/example\.com\/a\(b\(c\)\)"/);
  assertNoAnchor(unmatched);
  assert.match(unmatched, /\[x\]\(https:\/\/example\.com\/a\(b\)/);
});

test('nested brackets, escaped closing brackets and malformed labels stay unambiguous', () => {
  const nested = render('[outer [inner](https://inner.example)](https://outer.example)');
  assert.match(
    nested,
    /<a href="https:\/\/outer\.example\/"[^>]*>outer \[inner\]\(https:\/\/inner\.example\)<\/a>/
  );
  assert.doesNotMatch(nested, /href="[^"]*inner\.example/);
  assert.equal((nested.match(/<a\b/g) ?? []).length, 1);

  const escaped = render('[a\\]b](https://example.com)');
  assert.match(escaped, /<a href="https:\/\/example\.com\/"[^>]*>a\]b<\/a>/);

  const malformed = render('[outer [inner](https://inner.example)');
  assertNoAnchor(malformed);
  assert.match(malformed, /\[outer \[inner\]/);
});

test('unmatched backticks in table headers and rows stay literal and keep table structure', () => {
  const html = render('| `Header | Value |\n| --- | --- |\n| `unmatched | ok |\n| a | `b |');

  assert.match(html, /<table>/);
  assert.match(html, /<th[^>]*>`Header<\/th>/);
  assert.match(html, /<th[^>]*>Value<\/th>/);
  assert.match(html, /<td[^>]*>`unmatched<\/td>/);
  assert.match(html, /<td[^>]*>ok<\/td>/);
  assert.match(html, /<td[^>]*>`b<\/td>/);
});

test('fenced code blocks only close on bare closing fences and keep inner fence-like lines', () => {
  const html = render('```markdown\n```js\nconst inner = 1;\n```');

  assert.equal((html.match(/<pre class="ai-code-block">/g) ?? []).length, 1);
  assert.match(
    html,
    /<pre class="ai-code-block"><code class="language-markdown">```js\nconst inner = 1;<\/code><\/pre>/
  );
});

test('tables immediately following a paragraph without a blank line still render as tables', () => {
  const html = render('Comparison:\n| A | B |\n| --- | --- |\n| 1 | 2 |');

  assert.match(html, /<p>Comparison:<\/p>/);
  assert.match(html, /<div class="ai-table-wrapper"><table>/);
  assert.match(html, /<th[^>]*>A<\/th><th[^>]*>B<\/th>/);
  assert.match(html, /<td[^>]*>1<\/td><td[^>]*>2<\/td>/);
});

test('multiword fenced-code info strings use the first token as language and close cleanly', () => {
  const html = render('```python title="example"\nprint("hi")\n```\n\nAfter code.');

  assert.match(
    html,
    /<pre class="ai-code-block"><code class="language-python">print\(&quot;hi&quot;\)<\/code><\/pre>/
  );
  assert.match(html, /<p>After code\.<\/p>/);
});

test('does not throw on unmatched delimiter runs', () => {
  const html = render('***'.repeat(2000) + 'hello');
  assert.match(html, /hello/);
});

test('ordered lists preserve start attribute when beginning above 1', () => {
  const html = render('1. First\n2. Second\n\n```js\nconst x = 1;\n```\n\n3. Third\n4. Fourth');

  assert.match(html, /<ol><li>First<\/li><li>Second<\/li><\/ol>/);
  assert.match(html, /<ol start="3"><li>Third<\/li><li>Fourth<\/li><\/ol>/);
});
