import { env } from '../../../config/env.js';

export const NVIDIA_MAX_TOKENS = 2048;
const NVIDIA_TEMPERATURE = 1;
const NVIDIA_TOP_P = 0.95;

const PROVIDER_ERROR_NAMES = new Set([
  'NvidiaConfigurationError',
  'NvidiaPendingResponseError',
  'NvidiaHttpError',
  'NvidiaResponseValidationError',
  'NvidiaResponseParseError',
]);

function isProviderError(error) {
  return error instanceof Error && PROVIDER_ERROR_NAMES.has(error.name);
}

function createProviderError(message, name) {
  const error = new Error(message);
  error.name = name;
  return error;
}

function createTimeoutError() {
  return createProviderError('The NVIDIA API request timed out.', 'TimeoutError');
}

/**
 * Validates the configured base URL and returns it. The NVIDIA API key is
 * only ever sent to an HTTPS endpoint, so any http:, non-https protocol,
 * malformed, or missing URL is rejected before fetch() is called.
 */
function assertSecureBaseUrl() {
  const baseUrl = typeof env.aiBaseUrl === 'string' ? env.aiBaseUrl.trim() : '';

  if (!baseUrl) {
    throw createProviderError(
      'The NVIDIA API base URL is not configured.',
      'NvidiaConfigurationError'
    );
  }

  let parsed;
  try {
    parsed = new URL(baseUrl);
  } catch {
    throw createProviderError('The NVIDIA API base URL is invalid.', 'NvidiaConfigurationError');
  }

  if (parsed.protocol !== 'https:') {
    throw createProviderError(
      'The NVIDIA API base URL must use HTTPS.',
      'NvidiaConfigurationError'
    );
  }

  return baseUrl;
}

/**
 * Calls the NVIDIA-hosted Nemotron chat-completions endpoint with a single
 * user message and returns the answer string.
 *
 * @param {{ question: string }} options
 * @returns {Promise<string>}
 */
export async function generateAnswer({ question } = {}) {
  const apiKey = typeof env.aiApiKey === 'string' ? env.aiApiKey.trim() : '';

  if (!apiKey) {
    throw createProviderError('NVIDIA API key is not configured.', 'NvidiaConfigurationError');
  }

  const baseUrl = assertSecureBaseUrl();

  const controller = new AbortController();
  const timeoutError = createTimeoutError();
  let didTimeout = false;
  let timerId;
  const overallTimeout = new Promise((_resolve, reject) => {
    timerId = setTimeout(() => {
      didTimeout = true;
      controller.abort();
      reject(timeoutError);
    }, env.aiTimeoutMs);
  });

  try {
    const response = await Promise.race([
      fetch(`${baseUrl}/chat/completions`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          model: env.aiModel,
          messages: [{ role: 'user', content: question }],
          temperature: NVIDIA_TEMPERATURE,
          top_p: NVIDIA_TOP_P,
          max_tokens: NVIDIA_MAX_TOKENS,
          stream: false,
        }),
        signal: controller.signal,
      }),
      overallTimeout,
    ]);

    let payload;
    try {
      payload = await Promise.race([response.json(), overallTimeout]);
    } catch {
      if (didTimeout) {
        throw timeoutError;
      }
      throw createProviderError(
        'The NVIDIA API returned malformed JSON.',
        'NvidiaResponseParseError'
      );
    }

    if (response.status === 202) {
      throw createProviderError(
        'The NVIDIA API returned an unexpected pending response.',
        'NvidiaPendingResponseError'
      );
    }

    if (!response.ok) {
      throw createProviderError(
        `The NVIDIA API request failed with status ${response.status}.`,
        'NvidiaHttpError'
      );
    }

    const content = Array.isArray(payload?.choices)
      ? payload.choices[0]?.message?.content
      : undefined;

    if (typeof content !== 'string' || content.trim().length === 0) {
      throw createProviderError(
        'The NVIDIA API returned an empty or invalid answer.',
        'NvidiaResponseValidationError'
      );
    }

    return content;
  } catch (error) {
    if (didTimeout) {
      throw timeoutError;
    }

    if (isProviderError(error)) {
      throw error;
    }

    throw createProviderError('The NVIDIA API request failed.', 'NvidiaNetworkError');
  } finally {
    clearTimeout(timerId);
  }
}

export const nvidiaProvider = Object.freeze({
  name: 'nvidia',
  generateAnswer,
});
