export const MOCK_ANSWER =
  'Simulated mock response: This is a deterministic answer from the Campus Learning Companion mock AI provider. No external AI service or API key was used.';

/**
 * Deterministic, offline provider used for local development and tests.
 * It intentionally ignores prompt contents and performs no network requests.
 *
 * @param {{ question: string }} _options
 * @returns {Promise<string>}
 */
export async function generateAnswer(_options = {}) {
  return MOCK_ANSWER;
}

export const mockProvider = Object.freeze({
  name: 'mock',
  generateAnswer,
});
