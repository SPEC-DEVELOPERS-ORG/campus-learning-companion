import * as React from 'react';

const REACT_INTERNALS_KEY = '__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE';
const reactInternals = React[REACT_INTERNALS_KEY] ?? React.default?.[REACT_INTERNALS_KEY];

if (!reactInternals) {
  throw new Error('React hook internals are unavailable in this test environment.');
}

/**
 * Minimal React hook runner for node:test. It implements only the dispatcher
 * methods used by useAiAssistant() and re-renders after state updates, so
 * tests can observe progressive hook state without a DOM test dependency.
 */
export function renderHook(hook, { deferUpdates = false } = {}) {
  const slots = [];
  const effects = [];
  const deferredUpdates = [];
  let cursor = 0;
  let rendering = false;
  let renderAgain = false;
  let mounted = true;
  let setStateCalls = 0;
  let view;

  function applyUpdate(slot, next) {
    const value = typeof next === 'function' ? next(slot.value) : next;
    if (Object.is(slot.value, value)) {
      return false;
    }

    slot.value = value;
    return true;
  }

  const dispatcher = {
    useState(initial) {
      const index = cursor;
      cursor += 1;

      if (!slots[index]) {
        slots[index] = {
          value: typeof initial === 'function' ? initial() : initial,
        };
      }

      const slot = slots[index];

      return [
        slot.value,
        (next) => {
          setStateCalls += 1;

          if (!mounted) {
            return;
          }

          if (deferUpdates) {
            deferredUpdates.push({ slot, next });
            return;
          }

          if (!applyUpdate(slot, next)) {
            return;
          }

          if (rendering) {
            renderAgain = true;
          } else {
            render();
          }
        },
      ];
    },

    useRef(initial) {
      const index = cursor;
      cursor += 1;

      if (!slots[index]) {
        slots[index] = { current: initial };
      }

      return slots[index];
    },

    useCallback(callback) {
      cursor += 1;
      return callback;
    },

    useEffect(effect) {
      const index = cursor;
      cursor += 1;

      if (!effects[index]) {
        effects[index] = { effect, cleanup: null, ran: false };
      }

      return undefined;
    },
  };

  function render() {
    rendering = true;
    cursor = 0;

    const previousDispatcher = reactInternals.H;
    reactInternals.H = dispatcher;

    try {
      view = hook();
    } finally {
      reactInternals.H = previousDispatcher;
      rendering = false;
    }

    if (renderAgain) {
      renderAgain = false;
      render();
    }
  }

  render();

  for (const entry of effects) {
    if (entry && !entry.ran) {
      entry.ran = true;
      entry.cleanup = entry.effect();
    }
  }

  return {
    get current() {
      return view;
    },
    get stateUpdateCalls() {
      return setStateCalls;
    },
    flush() {
      if (!mounted || deferredUpdates.length === 0) {
        return;
      }

      let changed = false;
      while (deferredUpdates.length > 0) {
        const update = deferredUpdates.shift();
        if (applyUpdate(update.slot, update.next)) {
          changed = true;
        }
      }

      if (changed) {
        render();
      }
    },
    unmount() {
      if (!mounted) {
        return;
      }

      mounted = false;
      deferredUpdates.length = 0;
      for (const entry of effects) {
        if (entry?.cleanup) {
          entry.cleanup();
        }
      }
    },
  };
}

export async function waitFor(predicate, { timeoutMs = 1000, intervalMs = 5 } = {}) {
  const startedAt = Date.now();

  while (Date.now() - startedAt < timeoutMs) {
    if (predicate()) {
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }

  throw new Error('Timed out waiting for hook state.');
}

export function sseFrame(event, data) {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

export function streamFrames(requestId, tokens) {
  return [
    sseFrame('start', { requestId }),
    ...tokens.map((text) => sseFrame('token', { text })),
    sseFrame('done', { answer: tokens.join('') }),
  ];
}

export function sseResponse(frames, { intervalMs = 10 } = {}) {
  const encoder = new TextEncoder();
  let cancelled = false;

  return new Response(
    new ReadableStream({
      start(controller) {
        let index = 0;

        const sendNext = () => {
          if (cancelled) {
            return;
          }

          if (index >= frames.length) {
            controller.close();
            return;
          }

          controller.enqueue(encoder.encode(frames[index]));
          index += 1;
          setTimeout(sendNext, intervalMs);
        };

        sendNext();
      },
      cancel() {
        cancelled = true;
      },
    }),
    { status: 200, headers: { 'Content-Type': 'text/event-stream' } }
  );
}

/**
 * SSE response whose frames are emitted by the test. This lets a test prove a
 * partial assistant message exists before it sends a terminal error, or keep
 * a request open while another request is started.
 */
export function createControllableSseResponse() {
  const encoder = new TextEncoder();
  let controller = null;
  let cancelled = false;
  let closed = false;

  const response = new Response(
    new ReadableStream({
      start(nextController) {
        controller = nextController;
      },
      cancel() {
        cancelled = true;
      },
    }),
    { status: 200, headers: { 'Content-Type': 'text/event-stream' } }
  );

  return {
    response,
    push(event, data) {
      if (cancelled || closed || !controller) {
        return;
      }
      controller.enqueue(encoder.encode(sseFrame(event, data)));
    },
    close() {
      if (cancelled || closed || !controller) {
        return;
      }
      closed = true;
      controller.close();
    },
  };
}

export function findAssistant(messages) {
  return messages.find((message) => message.role === 'assistant');
}
