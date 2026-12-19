import { apiClient, ApiError } from '../../../services/apiClient.js';
import { validateQuestion } from '../validation.js';

/**
 * Calls the canonical backend AI endpoint.
 *
 * @param {string} question
 * @param {{ signal?: AbortSignal }} options
 * @returns {Promise<{ answer: string }>}
 */
export async function askAi(question, { signal } = {}) {
  const validation = validateQuestion(question);

  if (!validation.valid) {
    throw new ApiError(validation.message, { code: 'VALIDATION_ERROR', status: 400 });
  }

  const data = await apiClient.post('/ai/ask', { question: validation.value }, { signal });
  const answer = data && typeof data === 'object' ? data.answer : undefined;

  if (typeof answer !== 'string' || !answer.trim()) {
    throw new ApiError('The AI service returned an empty answer. Please try again.', {
      code: 'AI_PROVIDER_ERROR',
      status: 502,
    });
  }

  return { answer: answer.trim() };
}
