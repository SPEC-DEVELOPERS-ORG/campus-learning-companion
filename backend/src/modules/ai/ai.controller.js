import { sendSuccess } from '../../shared/utils/response.js';
import { AppError } from '../../shared/errors/AppError.js';
import { aiService } from './ai.service.js';
import { validateAskQuestion } from './ai.validation.js';

const AI_PROVIDER_ERROR_CODE = 'AI_PROVIDER_ERROR';
const AI_PROVIDER_ERROR_MESSAGE = 'The AI service could not generate an answer. Please try again.';

// Bounded wait for a backpressured downstream SSE socket to drain. Chosen to
// fail stalled clients well before the default 30s upstream AI timeout.
export const SSE_DRAIN_TIMEOUT_MS = 10000;

const activeStreamControllers = new Set();
let isShuttingDown = false;

/**
 * Aborts all currently active SSE streaming requests (used during graceful
 * shutdown so upstream fetches and pending backpressure waits terminate).
 */
export function abortActiveStreams() {
  for (const controller of activeStreamControllers) {
    controller.abort();
  }
}

/**
 * Marks the AI stream controller as shutting down and aborts active streams.
 * New stream requests are rejected after this point.
 */
export function beginShutdown() {
  isShuttingDown = true;
  abortActiveStreams();
}

/**
 * Returns the number of active SSE streaming requests.
 */
export function getActiveStreamCount() {
  return activeStreamControllers.size;
}

function createDisconnectError() {
  const error = new Error('Client disconnected.');
  error.name = 'ClientDisconnectError';
  return error;
}

function createWriteTimeoutError() {
  const error = new Error('Downstream SSE write timed out.');
  error.name = 'ClientWriteTimeoutError';
  return error;
}

/**
 * Writes one SSE event. Every event ends with a blank line. If the socket is
 * backpressured, wait for `drain` up to `drainTimeoutMs`; reject safely on
 * client disconnect, write error, abort signal, or drain timeout.
 */
function writeSseEvent(res, event, data, { signal, drainTimeoutMs = SSE_DRAIN_TIMEOUT_MS } = {}) {
  const frame = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;

  return new Promise((resolve, reject) => {
    if (res.destroyed || res.writableEnded || signal?.aborted) {
      reject(createDisconnectError());
      return;
    }

    let settled = false;
    let timerId;

    const cleanup = () => {
      if (timerId !== undefined) {
        clearTimeout(timerId);
        timerId = undefined;
      }
      res.off('drain', onDrain);
      res.off('close', onClose);
      res.off('error', onError);
      signal?.removeEventListener('abort', onAbort);
    };

    const settleResolve = () => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      resolve();
    };

    const settleReject = (error) => {
      if (settled) {
        return;
      }
      settled = true;
      cleanup();
      reject(error);
    };

    const onDrain = () => settleResolve();
    const onClose = () => settleReject(createDisconnectError());
    const onError = () => settleReject(createDisconnectError());
    const onAbort = () => settleReject(createDisconnectError());

    let wrote;
    try {
      wrote = res.write(frame);
    } catch {
      settleReject(createDisconnectError());
      return;
    }

    if (wrote) {
      resolve();
      return;
    }

    if (res.destroyed || res.writableEnded || signal?.aborted) {
      settleReject(createDisconnectError());
      return;
    }

    res.once('drain', onDrain);
    res.once('close', onClose);
    res.once('error', onError);
    signal?.addEventListener('abort', onAbort, { once: true });
    timerId = setTimeout(() => settleReject(createWriteTimeoutError()), drainTimeoutMs);
  });
}

/**
 * Handles POST /api/v1/ai/ask at the HTTP boundary.
 */
export async function ask(req, res, next) {
  let question;
  try {
    question = validateAskQuestion(req.body);
  } catch (error) {
    return next(error);
  }

  const controller = new AbortController();
  const abortForDisconnect = () => {
    if (!controller.signal.aborted) {
      controller.abort();
    }
  };
  const onClientClose = () => abortForDisconnect();
  const onClientError = () => abortForDisconnect();
  res.once('close', onClientClose);
  res.once('error', onClientError);
  if (typeof req?.once === 'function') {
    req.once('aborted', abortForDisconnect);
  }

  try {
    if (req?.aborted === true || res.destroyed || res.writableEnded) {
      abortForDisconnect();
      return undefined;
    }

    const result = await aiService.ask({
      question,
      requestId: req.requestId,
      signal: controller.signal,
    });

    if (controller.signal.aborted) {
      return undefined;
    }

    return sendSuccess(res, result);
  } catch (error) {
    if (error?.name === 'AbortError' || controller.signal.aborted) {
      return undefined;
    }
    return next(error);
  } finally {
    res.off('close', onClientClose);
    res.off('error', onClientError);
    if (typeof req?.off === 'function') {
      req.off('aborted', abortForDisconnect);
    }
  }
}

/**
 * Creates the POST /api/v1/ai/ask/stream handler. Validation completes before
 * SSE headers are sent so validation errors keep the V1 JSON error behavior.
 * After headers are sent, only SSE events are written.
 */
export function createAskStream({ drainTimeoutMs = SSE_DRAIN_TIMEOUT_MS } = {}) {
  return async function askStreamHandler(req, res, next) {
    if (isShuttingDown) {
      return next(
        new AppError(
          'The AI Assistant is not available in this environment.',
          503,
          'AI_UNAVAILABLE'
        )
      );
    }

    let question;
    try {
      question = validateAskQuestion(req.body);
    } catch (error) {
      return next(error);
    }

    const controller = new AbortController();
    if (isShuttingDown) {
      return next(
        new AppError(
          'The AI Assistant is not available in this environment.',
          503,
          'AI_UNAVAILABLE'
        )
      );
    }
    activeStreamControllers.add(controller);
    if (isShuttingDown) {
      activeStreamControllers.delete(controller);
      return next(
        new AppError(
          'The AI Assistant is not available in this environment.',
          503,
          'AI_UNAVAILABLE'
        )
      );
    }
    let finished = false;
    let ended = false;
    let timedOut = false;

    const abortForDisconnect = () => {
      if (!finished) {
        controller.abort();
      }
    };
    const onClientClose = () => abortForDisconnect();
    const onClientError = () => abortForDisconnect();
    res.once('close', onClientClose);
    res.once('error', onClientError);

    // Express also emits `aborted` on the request when a client cancels before
    // the response 'close' event arrives. The event is optional on fake req
    // objects used in unit tests.
    if (typeof req?.once === 'function') {
      req.once('aborted', abortForDisconnect);
    }

    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();

    let answer = '';
    const writeOptions = { signal: controller.signal, drainTimeoutMs };

    const endStream = () => {
      if (!ended) {
        ended = true;
        finished = true;
        if (timedOut && typeof res.destroy === 'function' && !res.destroyed) {
          res.destroy();
          return;
        }
        if (!res.writableEnded && !res.destroyed) {
          res.end();
        }
      }
    };

    try {
      await writeSseEvent(res, 'start', { requestId: req.requestId }, writeOptions);

      for await (const chunk of aiService.askStream({
        question,
        requestId: req.requestId,
        signal: controller.signal,
      })) {
        if (controller.signal.aborted) {
          break;
        }
        answer += chunk;
        await writeSseEvent(res, 'token', { text: chunk }, writeOptions);
      }

      if (controller.signal.aborted) {
        return undefined;
      }

      await writeSseEvent(res, 'done', { answer }, writeOptions);
    } catch (error) {
      if (error?.name === 'ClientWriteTimeoutError') {
        timedOut = true;
        controller.abort();
        return undefined;
      }

      if (controller.signal.aborted || error?.name === 'ClientDisconnectError') {
        controller.abort();
        return undefined;
      }

      const safeError =
        error instanceof AppError
          ? { code: error.code, message: error.message }
          : { code: AI_PROVIDER_ERROR_CODE, message: AI_PROVIDER_ERROR_MESSAGE };

      if (!res.destroyed && !res.writableEnded) {
        try {
          await writeSseEvent(res, 'error', safeError, writeOptions);
        } catch (writeError) {
          if (writeError?.name === 'ClientWriteTimeoutError') {
            timedOut = true;
          }
          controller.abort();
        }
      }
    } finally {
      activeStreamControllers.delete(controller);
      res.off('close', onClientClose);
      res.off('error', onClientError);
      if (typeof req?.off === 'function') {
        req.off('aborted', abortForDisconnect);
      }
      endStream();
    }

    return undefined;
  };
}

export const askStream = createAskStream();

export const aiController = {
  ask,
  askStream,
};
