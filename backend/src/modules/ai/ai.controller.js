import { sendSuccess } from '../../shared/utils/response.js';
import { aiService } from './ai.service.js';
import { validateAskQuestion } from './ai.validation.js';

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

export const aiController = {
  ask,
};
