/**
 * Safe error type for stream parsing/protocol failures. Messages are generic
 * and never include raw frame content, credentials, or upstream details.
 */
export class SseStreamError extends Error {
  constructor(message, code = 'INVALID_RESPONSE') {
    super(message);
    this.name = 'SseStreamError';
    this.code = code;
    this.isApiError = true;
    this.status = 0;
  }
}

const INVALID_MESSAGE = 'The AI service returned an invalid response.';
const INTERRUPTED_MESSAGE = 'The AI service stream was interrupted.';

const KNOWN_EVENTS = new Set(['start', 'token', 'done', 'error']);

/**
 * Creates an incremental parser for Nexora SSE streams.
 *
 * @param {(event: { event: string, data: unknown }) => void} onEvent
 * @returns {{ push: (chunk: string | Uint8Array) => void, end: () => object }}
 */
export function createNexoraSseParser(onEvent) {
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const emit = typeof onEvent === 'function' ? onEvent : () => {};

  let buffer = '';
  let dataLines = [];
  let eventName = '';
  let started = false;
  let terminal = null;
  let requestId;
  const tokens = [];
  let answer;
  let ended = false;
  let endResult = null;
  let endError = null;

  function invalid() {
    throw new SseStreamError(INVALID_MESSAGE, 'INVALID_RESPONSE');
  }

  function decode(chunk, options) {
    try {
      return decoder.decode(chunk, options);
    } catch {
      // Invalid UTF-8 is never echoed back; only a safe error is exposed.
      invalid();
    }
  }

  function consumeLine(line) {
    if (line === '') {
      if (dataLines.length > 0) {
        const raw = dataLines.join('\n');
        const name = eventName;
        dataLines = [];
        eventName = '';
        handleFrame(name, raw);
      } else {
        // An event declaration without data must not leak into the next frame.
        eventName = '';
      }
      return;
    }

    if (line.startsWith(':')) {
      return;
    }

    const separatorIndex = line.indexOf(':');
    const field = separatorIndex === -1 ? line : line.slice(0, separatorIndex);
    if (field !== 'data' && field !== 'event') {
      return;
    }

    let value = separatorIndex === -1 ? '' : line.slice(separatorIndex + 1);
    if (value.startsWith(' ')) {
      value = value.slice(1);
    }

    if (field === 'data') {
      dataLines.push(value);
    } else {
      eventName = value;
    }
  }

  function handleFrame(name, raw) {
    // No event of any kind may follow a terminal event.
    if (terminal) {
      invalid();
    }
    // Unknown events before the terminal event are ignored before parsing, so
    // they cannot break a valid stream even if their payload is not JSON.
    if (!KNOWN_EVENTS.has(name)) {
      return;
    }

    let data;
    try {
      data = JSON.parse(raw);
    } catch {
      invalid();
    }

    if (!data || typeof data !== 'object') {
      invalid();
    }

    switch (name) {
      case 'start':
        if (started || typeof data.requestId !== 'string') {
          invalid();
        }
        started = true;
        requestId = data.requestId;
        break;

      case 'token':
        if (!started || typeof data.text !== 'string') {
          invalid();
        }
        tokens.push(data.text);
        break;

      case 'done':
        if (!started || typeof data.answer !== 'string') {
          invalid();
        }
        if (data.answer !== tokens.join('')) {
          invalid();
        }
        terminal = 'done';
        answer = data.answer;
        break;

      case 'error':
        if (!started || typeof data.code !== 'string' || typeof data.message !== 'string') {
          invalid();
        }
        terminal = 'error';
        break;

      default:
        invalid();
    }

    emit({ event: name, data });
  }

  function processLines(final) {
    for (;;) {
      let breakIndex = -1;
      for (let i = 0; i < buffer.length; i += 1) {
        if (buffer[i] === '\n' || buffer[i] === '\r') {
          breakIndex = i;
          break;
        }
      }

      if (breakIndex === -1) {
        return;
      }

      // A trailing CR may be the first half of CRLF split across chunks.
      if (!final && buffer[breakIndex] === '\r' && breakIndex === buffer.length - 1) {
        return;
      }

      const line = buffer.slice(0, breakIndex);
      let advance = breakIndex + 1;
      if (buffer[breakIndex] === '\r' && buffer[breakIndex + 1] === '\n') {
        advance += 1;
      }
      buffer = buffer.slice(advance);
      consumeLine(line);
    }
  }

  return {
    push(chunk) {
      if (ended) {
        invalid();
      }
      if (chunk === undefined || chunk === null) {
        return;
      }
      const text = typeof chunk === 'string' ? chunk : decode(chunk, { stream: true });
      buffer += text;
      processLines(false);
    },

    end() {
      if (ended) {
        if (endError) {
          throw endError;
        }
        return endResult;
      }

      ended = true;
      try {
        buffer += decode();
        buffer += '\n';
        processLines(true);

        // A final frame may lack a blank line. Dispatch it normally rather
        // than silently dropping it and misreporting an interrupted stream.
        if (dataLines.length > 0) {
          const raw = dataLines.join('\n');
          const name = eventName;
          dataLines = [];
          eventName = '';
          handleFrame(name, raw);
        }

        if (!terminal) {
          throw new SseStreamError(INTERRUPTED_MESSAGE, 'INTERRUPTED_STREAM');
        }

        endResult = {
          terminal,
          requestId,
          tokens: [...tokens],
          answer,
        };
        return endResult;
      } catch (error) {
        endError = error;
        throw error;
      }
    },
  };
}
