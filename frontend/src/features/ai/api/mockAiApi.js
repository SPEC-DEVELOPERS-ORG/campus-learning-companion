export const MOCK_MODE_LABEL = 'Demo Mode — Simulated Response';
export const MOCK_ANSWER_PREFIX = 'Simulated response — Demo Mode.';

const DEFAULT_MOCK_DELAY_MS = 800;

function wait(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      const error = new Error('Request aborted');
      error.name = 'AbortError';
      reject(error);
      return;
    }

    const timeoutId = setTimeout(() => {
      signal?.removeEventListener('abort', handleAbort);
      resolve();
    }, ms);

    function handleAbort() {
      clearTimeout(timeoutId);
      const error = new Error('Request aborted');
      error.name = 'AbortError';
      reject(error);
    }

    signal?.addEventListener('abort', handleAbort, { once: true });
  });
}

/**
 * Development-only deterministic mock adapter. It never calls the network.
 * Kept separate from the real backend API client so failures never fall back here.
 *
 * @param {string} question
 * @param {{ signal?: AbortSignal, delayMs?: number }} options
 * @returns {Promise<{ answer: string }>}
 */
export async function askMockAi(question, { signal, delayMs = DEFAULT_MOCK_DELAY_MS } = {}) {
  await wait(delayMs, signal);

  const safeQuestion = question.trim().slice(0, 300);

  return {
    answer: [
      `> ${MOCK_ANSWER_PREFIX} No backend or NVIDIA service was contacted.`,
      '',
      '## Mock explanation',
      '',
      `This deterministic answer was generated in the browser for: **${safeQuestion}**`,
      '',
      '### What this demo verifies',
      '',
      '1. The question is sent to the simulated adapter.',
      '2. The typing indicator reflects the active request.',
      '3. Formatted Markdown, lists, inline code, and code blocks render safely.',
      '',
      'For example, inline code such as `const answer = await askAi(question);` stays readable alongside longer explanations.',
      '',
      '```js',
      '// Example code block',
      'function explain(topic) {',
      '  return `A clear explanation of ${topic}`;',
      '}',
      '```',
      '',
      '- Disable `VITE_AI_MOCK_MODE` to call the real backend endpoint.',
      '- Mock mode is only available while running Vite in development.',
    ].join('\n'),
  };
}
