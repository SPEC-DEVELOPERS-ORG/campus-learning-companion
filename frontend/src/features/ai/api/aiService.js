import { env } from '../../../config/env.js';
import { askAi } from './aiApi.js';
import { askMockAi } from './mockAiApi.js';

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
