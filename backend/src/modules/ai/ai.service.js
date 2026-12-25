import { env } from '../../config/env.js';
import { AppError } from '../../shared/errors/AppError.js';
import { logger } from '../../shared/utils/logger.js';
import { resolveAiProvider } from './ai.adapter.js';

export const AI_PROVIDER_ERROR_CODE = 'AI_PROVIDER_ERROR';
export const AI_PROVIDER_ERROR_MESSAGE =
  'The AI service could not generate an answer. Please try again.';
const AI_PROVIDER_ERROR_STATUS = 502;

function createProviderError() {
  return new AppError(AI_PROVIDER_ERROR_MESSAGE, AI_PROVIDER_ERROR_STATUS, AI_PROVIDER_ERROR_CODE);
}

/**
 * Provider-independent orchestration for answering a validated question.
 *
 * @param {{ question: string, requestId?: string, signal?: AbortSignal }} options
 * @returns {Promise<{ answer: string }>}
 */
export async function ask({ question, requestId, signal } = {}) {
  let providerName = env.aiProvider;

  try {
    const provider = resolveAiProvider();
    providerName = provider.name || providerName;

    const answer = await provider.generateAnswer({ question, signal });

    if (typeof answer !== 'string' || !answer.trim()) {
      throw new Error('AI provider returned an invalid answer.');
    }

    return { answer };
  } catch (error) {
    if (error?.name === 'AbortError' || error?.statusCode === 429) {
      throw error;
    }

    logger.warn('AI provider request failed', {
      requestId,
      provider: providerName,
      model: env.aiModel,
      errorName: error instanceof Error ? error.name : 'UnknownError',
    });

    throw createProviderError();
  }
}

/**
 * Provider-independent streaming orchestration. Yields incremental answer
 * text without exposing provider-specific details. The V1 ask() behavior is
 * unchanged.
 *
 * @param {{ question: string, requestId?: string, signal?: AbortSignal }} options
 * @returns {AsyncGenerator<string>}
 */
export async function* askStream({ question, requestId, signal } = {}) {
  let providerName = env.aiProvider;

  try {
    const provider = resolveAiProvider();
    providerName = provider.name || providerName;

    if (typeof provider.generateAnswerStream !== 'function') {
      throw new Error('AI provider does not support streaming.');
    }

    let receivedContent = false;
    for await (const chunk of provider.generateAnswerStream({ question, signal })) {
      if (typeof chunk === 'string' && chunk.length > 0) {
        receivedContent = true;
        yield chunk;
      }
    }

    if (!receivedContent) {
      throw new Error('AI provider returned an empty stream.');
    }
  } catch (error) {
    if (error?.name === 'AbortError' || error?.statusCode === 429) {
      throw error;
    }

    logger.warn('AI provider streaming request failed', {
      requestId,
      provider: providerName,
      model: env.aiModel,
      errorName: error instanceof Error ? error.name : 'UnknownError',
    });

    throw createProviderError();
  }
}

export const aiService = {
  ask,
  askStream,
};
