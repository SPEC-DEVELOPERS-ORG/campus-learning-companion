import { env } from '../../config/env.js';
import { mockProvider } from './providers/mock.provider.js';
import { nvidiaProvider } from './providers/nvidia.provider.js';

const providers = new Map([
  ['mock', mockProvider],
  ['nvidia', nvidiaProvider],
]);

/**
 * Resolves the explicitly configured provider. Unsupported providers throw
 * instead of silently falling back to mock mode.
 *
 * @param {string} [providerName]
 * @returns {{ name: string, generateAnswer: (options: { question: string }) => Promise<string>, generateAnswerStream: (options: { question: string, signal?: AbortSignal }) => AsyncGenerator<string> }}
 */
export function resolveAiProvider(providerName = env.aiProvider) {
  const normalizedName = typeof providerName === 'string' ? providerName.trim().toLowerCase() : '';
  const provider = providers.get(normalizedName);

  if (!provider) {
    throw new Error('Unsupported AI provider configuration.');
  }

  return provider;
}

export const aiAdapter = {
  resolveProvider: resolveAiProvider,
};
