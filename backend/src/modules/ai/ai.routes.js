import { Router } from 'express';
import { env } from '../../config/env.js';
import { AppError } from '../../shared/errors/AppError.js';
import { aiController } from './ai.controller.js';

const ALLOWED_ENVIRONMENTS = new Set(['development', 'test']);
const AI_UNAVAILABLE_CODE = 'AI_UNAVAILABLE';
const AI_UNAVAILABLE_MESSAGE = 'The AI Assistant is not available in this environment.';

/**
 * Blocks the unauthenticated V1.0 endpoint outside explicit development and
 * test environments. Production is rejected until real authentication exists.
 */
export function aiEnvironmentGuard(_req, _res, next) {
  const nodeEnv = String(env.nodeEnv || '')
    .trim()
    .toLowerCase();

  if (!ALLOWED_ENVIRONMENTS.has(nodeEnv)) {
    return next(new AppError(AI_UNAVAILABLE_MESSAGE, 503, AI_UNAVAILABLE_CODE));
  }

  return next();
}

const router = Router();

// AI Assistant JSON endpoint
router.post('/ask', aiEnvironmentGuard, aiController.ask);

// AI Assistant SSE streaming endpoint (V2); same validation and guard rules.
router.post('/ask/stream', aiEnvironmentGuard, aiController.askStream);

export default router;
