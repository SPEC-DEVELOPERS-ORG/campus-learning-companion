import { sendSuccess } from '../../shared/utils/response.js';
import { AppError } from '../../shared/errors/AppError.js';
import { aiService } from './ai.service.js';
import { validateAskQuestion } from './ai.validation.js';

const AI_PROVIDER_ERROR_CODE = 'AI_PROVIDER_ERROR';
const AI_PROVIDER_ERROR_MESSAGE = 'The AI service could not generate an answer. Please try again.';

function createDisconnectError() {
  const error = new Error('Client disconnected.');
  error.name = 'ClientDisconnectError';
  return error;
}

/**
 * Writes one SSE event. Every event ends with a blank line. If the socket is
 * backpressured, wait for `drain`; if the client disconnects first, reject.
 */
function writeSseEvent(res, event, data) {
  const frame = `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;

  return new Promise((resolve, reject) => {
    if (res.destroyed || res.writableEnded) {
      reject(createDisconnectError());
      return;
    }

    if (res.write(frame)) {
      resolve();
      return;
    }

    const cleanup = () => {
      res.off('drain', onDrain);
      res.off('close', onClose);
    };
    const onDrain = () => {
      cleanup();
      resolve();
    };
    const onClose = () => {
      cleanup();
      reject(createDisconnectError());
    };

    res.once('drain', onDrain);
    res.once('close', onClose);
  });
}

/**
 * Handles POST /api/v1/ai/ask at the HTTP boundary.
 */
export async function ask(req, res, next) {
  try {
    const question = validateAskQuestion(req.body);
    const result = await aiService.ask({ question, requestId: req.requestId });

    return sendSuccess(res, result);
  } catch (error) {
    return next(error);
  }
}

/**
 * Handles POST /api/v1/ai/ask/stream at the HTTP boundary. Validation is
 * completed before SSE headers are sent so validation errors keep the V1 JSON
 * error behavior. After headers are sent, only SSE events are written.
 */
export async function askStream(req, res, next) {
  let question;
  try {
    question = validateAskQuestion(req.body);
  } catch (error) {
    return next(error);
  }

  const controller = new AbortController();
  let finished = false;
  let ended = false;

  const abortForDisconnect = () => {
    if (!finished) {
      controller.abort();
    }
  };
  const onClientClose = () => abortForDisconnect();
  res.once('close', onClientClose);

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

  const endStream = () => {
    if (!ended) {
      ended = true;
      finished = true;
      if (!res.writableEnded && !res.destroyed) {
        res.end();
      }
    }
  };

  try {
    await writeSseEvent(res, 'start', { requestId: req.requestId });

    for await (const chunk of aiService.askStream({
      question,
      requestId: req.requestId,
      signal: controller.signal,
    })) {
      if (controller.signal.aborted) {
        break;
      }
      answer += chunk;
      await writeSseEvent(res, 'token', { text: chunk });
    }

    if (controller.signal.aborted) {
      return undefined;
    }

    await writeSseEvent(res, 'done', { answer });
  } catch (error) {
    if (controller.signal.aborted || error?.name === 'ClientDisconnectError') {
      return undefined;
    }

    const safeError =
      error instanceof AppError
        ? { code: error.code, message: error.message }
        : { code: AI_PROVIDER_ERROR_CODE, message: AI_PROVIDER_ERROR_MESSAGE };

    if (!res.destroyed && !res.writableEnded) {
      try {
        await writeSseEvent(res, 'error', safeError);
      } catch {
        // Client disconnected while the error event was being written.
      }
    }
  } finally {
    res.off('close', onClientClose);
    if (typeof req?.off === 'function') {
      req.off('aborted', abortForDisconnect);
    }
    endStream();
  }

  return undefined;
}

export const aiController = {
  ask,
  askStream,
};
