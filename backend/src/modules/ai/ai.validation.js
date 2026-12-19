import { z } from 'zod';
import { AppError } from '../../shared/errors/AppError.js';

export const QUESTION_MAX_LENGTH = 4000;
export const VALIDATION_ERROR_CODE = 'VALIDATION_ERROR';
export const VALIDATION_ERROR_MESSAGE = 'A valid question is required.';

export const askQuestionSchema = z.object({
  question: z.string().trim().min(1).max(QUESTION_MAX_LENGTH),
});

/**
 * Validates and trims the ask request body without relying on the shared
 * validation middleware, which is still a placeholder on staging.
 *
 * @param {unknown} payload
 * @returns {string}
 */
export function validateAskQuestion(payload) {
  const result = askQuestionSchema.safeParse(payload);

  if (!result.success) {
    throw new AppError(VALIDATION_ERROR_MESSAGE, 400, VALIDATION_ERROR_CODE);
  }

  return result.data.question;
}

export const aiValidation = {
  askQuestionSchema,
  validateAskQuestion,
};
