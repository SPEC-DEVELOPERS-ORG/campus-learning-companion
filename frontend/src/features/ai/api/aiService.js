import { env } from '../../../config/env.js';
import { askAi, askAiStream } from './aiApi.js';
import { askMockAi, askMockAiStream } from './mockAiApi.js';

export const isMockMode = env.aiMockMode;

/**
 * Selects the explicit API or dev-only mock adapter.
 * There is intentionally no automatic fallback from the real API to mock mode.
 *
 * @param {string} question
 * @param {{ signal?: AbortSignal }} options
 * @returns {Promise<{ answer: string }>}
 */
export function askAssistant(question, options = {}) {
  return isMockMode ? askMockAi(question, options) : askAi(question, options);
}

/**
 * Streaming counterpart of askAssistant(). Provider selection stays explicit;
 * there is no automatic fallback from the real API to mock mode.
 *
 * @param {string} question
 * @param {{ signal?: AbortSignal, onEvent?: (event: object) => void }} options
 * @returns {Promise<object>} the final stream result
 */
export function askAssistantStream(question, options = {}) {
  return isMockMode ? askMockAiStream(question, options) : askAiStream(question, options);
}
