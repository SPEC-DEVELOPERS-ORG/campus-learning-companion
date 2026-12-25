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

/**
 * Calls the canonical backend SSE streaming endpoint.
 *
 * @param {string} question
 * @param {{ signal?: AbortSignal, onEvent?: (event: object) => void }} options
 * @returns {Promise<object>} the final stream result from apiClient.stream
 */
export async function askAiStream(question, { signal, onEvent } = {}) {
  const validation = validateQuestion(question);

  if (!validation.valid) {
    throw new ApiError(validation.message, { code: 'VALIDATION_ERROR', status: 400 });
  }

  return apiClient.stream('/ai/ask/stream', { question: validation.value }, { signal, onEvent });
}
