export const MAX_QUESTION_LENGTH = 4000;

export const VALIDATION_MESSAGES = Object.freeze({
  empty: 'Enter a question before sending.',
  tooLong: 'Questions must be 4,000 characters or fewer.',
});

/**
 * Validates and trims an AI question before it is submitted.
 *
 * @param {unknown} rawQuestion
 * @returns {{ valid: true, value: string } | { valid: false, message: string }}
 */
export function validateQuestion(rawQuestion) {
  if (typeof rawQuestion !== 'string') {
    return { valid: false, message: VALIDATION_MESSAGES.empty };
  }

  const value = rawQuestion.trim();

  if (!value) {
    return { valid: false, message: VALIDATION_MESSAGES.empty };
  }

  if (value.length > MAX_QUESTION_LENGTH) {
    return { valid: false, message: VALIDATION_MESSAGES.tooLong };
  }

  return { valid: true, value };
}
