import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createNexoraSseParser, SseStreamError } from '../src/services/sseParser.js';

function frame(name, data) {
  return `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`;
}

function start(requestId = 'req-1') {
  return frame('start', { requestId });
}

function token(text) {
  return frame('token', { text });
}

function done(answer) {
  return frame('done', { answer });
}

function splitEvery(text, size) {
  const pieces = [];
  for (let i = 0; i < text.length; i += size) {
    pieces.push(text.slice(i, i + size));
  }
  return pieces;
}

function collect(chunks) {
  const events = [];
  const parser = createNexoraSseParser((event) => events.push(event));
  for (const chunk of chunks) {
    parser.push(chunk);
  }
  const result = parser.end();
  return { events, result };
}

function expectInvalid(callback) {
  assert.throws(
    callback,
    (error) => error instanceof SseStreamError && error.code === 'INVALID_RESPONSE'
  );
}

test('parses a normal start/token/done sequence', () => {
  const { events, result } = collect([
    start() + token('Hello ') + token('world') + done('Hello world'),
  ]);

  assert.deepEqual(
    events.map((event) => event.event),
    ['start', 'token', 'token', 'done']
  );
  assert.deepEqual(events[0].data, { requestId: 'req-1' });
  assert.deepEqual(
    events.filter((event) => event.event === 'token').map((event) => event.data.text),
    ['Hello ', 'world']
  );
  assert.equal(result.terminal, 'done');
  assert.equal(result.answer, 'Hello world');
});

test('parses multiple events delivered in one chunk', () => {
  const { events } = collect([start() + token('a') + token('b') + done('ab')]);
  assert.equal(events.length, 4);
  assert.equal(events.at(-1).event, 'done');
});

test('parses one event split across multiple chunks', () => {
  const text = start() + token('split across chunks') + done('split across chunks');
  const { events, result } = collect(splitEvery(text, 7));

  assert.deepEqual(
    events.map((event) => event.event),
    ['start', 'token', 'done']
  );
  assert.equal(result.answer, 'split across chunks');
});

test('decodes UTF-8 multibyte characters split across byte chunks', () => {
  const encoder = new TextEncoder();
  const bytes = encoder.encode(start() + token('😀') + done('😀'));
  const emojiStart = bytes.indexOf(0xf0);
  assert.ok(emojiStart > 0);

  const { events, result } = collect([bytes.slice(0, emojiStart + 1), bytes.slice(emojiStart + 1)]);

  assert.equal(events.find((event) => event.event === 'token').data.text, '😀');
  assert.equal(result.answer, '😀');
});

test('handles CRLF and bare CR line endings split across chunks', () => {
  for (const newline of ['\r\n', '\r']) {
    const text = [start(), token('CR'), token('LF'), done('CRLF')].join('').replace(/\n/g, newline);
    const cut = text.indexOf(newline === '\r\n' ? '\r' : '\r') + 1;
    const { events, result } = collect([text.slice(0, cut), text.slice(cut)]);

    assert.deepEqual(
      events.map((event) => event.event),
      ['start', 'token', 'token', 'done'],
      `newline form: ${JSON.stringify(newline)}`
    );
    assert.equal(result.answer, 'CRLF');
  }
});

test('joins multiple data lines in one event', () => {
  const text = `${start()}event: token\ndata: {"text":\ndata: "multi"}\n\n${done('multi')}`;
  const { events, result } = collect([text]);

  assert.equal(events.find((event) => event.event === 'token').data.text, 'multi');
  assert.equal(result.answer, 'multi');
});

test('ignores comments and unsupported fields', () => {
  const text =
    start() +
    ': heartbeat\n\n' +
    'event: token\nid: 42\nretry: 1000\nfoo: bar\ndata: {"text":"ok"}\n\n' +
    done('ok');
  const { events } = collect([text]);

  assert.deepEqual(
    events.map((event) => event.event),
    ['start', 'token', 'done']
  );
});

test('ignores unknown event names without breaking the stream', () => {
  const text = start() + 'event: ping\ndata: not-json\n\n' + token('ok') + done('ok');
  const { events, result } = collect([text]);

  assert.deepEqual(
    events.map((event) => event.event),
    ['start', 'token', 'done']
  );
  assert.equal(result.answer, 'ok');
});

test('rejects malformed JSON with a safe error', () => {
  expectInvalid(() => collect([start() + 'event: token\ndata: {"secret":"TOP_SECRET"}\n\n']));
  assert.throws(
    () => collect([start() + 'event: token\ndata: TOP_SECRET\n\n']),
    (error) => error instanceof SseStreamError && !error.message.includes('TOP_SECRET')
  );
});

test('rejects invalid event order', () => {
  expectInvalid(() => collect([token('early') + start() + done('early')]));
  expectInvalid(() => collect([start() + token('a') + start('req-2') + done('a')]));
});

test('rejects invalid payload types', () => {
  expectInvalid(() => collect([frame('start', { requestId: 7 }) + done('')]));
  expectInvalid(() => collect([start() + frame('token', { text: 7 }) + done('')]));
  expectInvalid(() => collect([start() + frame('done', { answer: 7 })]));
  expectInvalid(() => collect([start() + frame('error', { code: 'X' })]));
});

test('rejects EOF without a terminal event', () => {
  assert.throws(
    () => collect([start() + token('partial')]),
    (error) => error instanceof SseStreamError && error.code === 'INTERRUPTED_STREAM'
  );
});

test('rejects a done answer that does not match concatenated tokens', () => {
  expectInvalid(() => collect([start() + token('a') + done('b')]));
});

test('rejects known events after a terminal event', () => {
  expectInvalid(() => collect([start() + done('') + token('late')]));
  expectInvalid(() =>
    collect([start() + frame('error', { code: 'X', message: 'Y' }) + token('late')])
  );
});

test('accepts an error event as the single terminal event', () => {
  const { events, result } = collect([
    start() + frame('error', { code: 'AI_PROVIDER_ERROR', message: 'Safe.' }),
  ]);
  assert.deepEqual(
    events.map((event) => event.event),
    ['start', 'error']
  );
  assert.equal(result.terminal, 'error');
});

test('flushes a final done event without a trailing newline', () => {
  const text = start() + token('x') + 'event: done\ndata: {"answer":"x"}';
  const { events, result } = collect([text]);

  assert.deepEqual(
    events.map((event) => event.event),
    ['start', 'token', 'done']
  );
  assert.equal(result.terminal, 'done');
  assert.equal(result.answer, 'x');
});

test('flushes a final frame with one trailing newline but no blank line', () => {
  const text = start() + token('x') + 'event: done\ndata: {"answer":"x"}\n';
  const { events, result } = collect([text]);

  assert.equal(events.at(-1).event, 'done');
  assert.equal(result.answer, 'x');
});

test('still rejects an incomplete stream with no terminal event', () => {
  assert.throws(
    () => collect([start() + token('partial')]),
    (error) => error instanceof SseStreamError && error.code === 'INTERRUPTED_STREAM'
  );
});

test('rejects unknown events after a done terminal event', () => {
  expectInvalid(() => collect([start() + done('') + 'event: ping\ndata: {}\n\n']));
});

test('rejects unknown events after an error terminal event', () => {
  expectInvalid(() =>
    collect([
      start() +
        frame('error', { code: 'AI_PROVIDER_ERROR', message: 'Safe.' }) +
        'event: ping\ndata: {}\n\n',
    ])
  );
});

test('rejects invalid UTF-8 byte sequences with a safe error', () => {
  const invalidBytes = new Uint8Array([0xc3, 0x28]);

  assert.throws(
    () => {
      const parser = createNexoraSseParser(() => {});
      parser.push(start());
      parser.push(invalidBytes);
    },
    (error) =>
      error instanceof SseStreamError &&
      error.code === 'INVALID_RESPONSE' &&
      !error.message.includes('0xc3') &&
      !error.message.includes('0x28')
  );
});

test('rejects push() after end()', () => {
  const parser = createNexoraSseParser(() => {});
  parser.push(start() + done(''));
  const result = parser.end();

  assert.ok(result.terminal === 'done');
  expectInvalid(() => parser.push('unexpected'));
});

test('end() is idempotent after successful completion', () => {
  const parser = createNexoraSseParser(() => {});
  parser.push(start() + token('a') + done('a'));

  const first = parser.end();
  const second = parser.end();

  assert.deepEqual(second, first);
  assert.equal(second.answer, 'a');
});

test('an event declaration without data does not affect the next data-only frame', () => {
  const text = start() + 'event: token\n\n' + 'data: {"text":"ignored"}\n\n' + done('');
  const { events, result } = collect([text]);

  assert.deepEqual(
    events.map((event) => event.event),
    ['start', 'done']
  );
  assert.equal(result.answer, '');
});
