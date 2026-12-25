import { resolveNexoraKnowledgeAnswer } from '../ai.knowledge.js';

export const MOCK_ANSWER =
  'Simulated mock response: This is a deterministic answer from the Campus Learning Companion mock AI provider. No external AI service or API key was used.';

/**
 * Fixed, deterministic chunks for streaming tests. Joined together they are
 * exactly equal to MOCK_ANSWER.
 */
export const MOCK_STREAM_CHUNKS = Object.freeze([
  'Simulated mock response: ',
  'This is a deterministic answer ',
  'from the Campus Learning Companion ',
  'mock AI provider. ',
  'No external AI service or API key was used.',
]);

const KNOWLEDGE_STREAM_CHUNK_SIZE = 48;

function createAbortError() {
  const error = new Error('The operation was aborted.');
  error.name = 'AbortError';
  return error;
}

function getMockChunks(question) {
  const knowledgeAnswer = resolveNexoraKnowledgeAnswer(question);
  if (!knowledgeAnswer) {
    return MOCK_STREAM_CHUNKS;
  }

  const chunks = [];
  for (let i = 0; i < knowledgeAnswer.length; i += KNOWLEDGE_STREAM_CHUNK_SIZE) {
    chunks.push(knowledgeAnswer.slice(i, i + KNOWLEDGE_STREAM_CHUNK_SIZE));
  }
  return chunks;
}

/**
 * Deterministic, offline provider used for local development and tests.
 * Answers Nexora identity/mission questions using the centralized knowledge
 * module and falls back to MOCK_ANSWER for general prompts.
 *
 * @param {{ question?: string }} options
 * @returns {Promise<string>}
 */
export async function generateAnswer({ question } = {}) {
  return resolveNexoraKnowledgeAnswer(question) ?? MOCK_ANSWER;
}

/**
 * Deterministic abortable stream for V2 streaming tests. No timers are used,
 * so cancellation cannot leave pending work behind.
 *
 * @param {{ question?: string, signal?: AbortSignal }} options
 * @returns {AsyncGenerator<string>}
 */
export async function* generateAnswerStream({ question, signal } = {}) {
  if (signal?.aborted) {
    throw createAbortError();
  }

  for (const chunk of getMockChunks(question)) {
    if (signal?.aborted) {
      throw createAbortError();
    }
    yield chunk;
  }

  if (signal?.aborted) {
    throw createAbortError();
  }
}

export const mockProvider = Object.freeze({
  name: 'mock',
  generateAnswer,
  generateAnswerStream,
});
