import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { transformWithEsbuild } from 'vite';

const FRONTEND_ENV_URL = new URL('../src/config/env.js', import.meta.url).href;

const TEST_ENV_SOURCE = `const testEnv =
  globalThis.__NEXORA_TEST_ENV__ && typeof globalThis.__NEXORA_TEST_ENV__ === 'object'
    ? globalThis.__NEXORA_TEST_ENV__
    : {};

export const env = {
  apiBaseUrl: testEnv.VITE_API_BASE_URL || 'http://localhost:5000/api/v1',
  aiMockMode: testEnv.DEV === true && testEnv.VITE_AI_MOCK_MODE === 'true',
};
`;

/**
 * Node module loader hook that:
 * 1. Replaces frontend/src/config/env.js with a test-only shim reading
 *    globalThis.__NEXORA_TEST_ENV__ so production code stays Vite-only.
 * 2. Transforms .jsx files via Vite's supported transformWithEsbuild API.
 */
export async function load(url, context, nextLoad) {
  if (url === FRONTEND_ENV_URL) {
    return {
      format: 'module',
      shortCircuit: true,
      source: TEST_ENV_SOURCE,
    };
  }

  if (!url.endsWith('.jsx')) {
    return nextLoad(url, context);
  }

  const filename = fileURLToPath(url);
  const source = await readFile(filename, 'utf8');
  const result = await transformWithEsbuild(source, filename, {
    loader: 'jsx',
    jsx: 'automatic',
    format: 'esm',
  });

  return {
    format: 'module',
    shortCircuit: true,
    source: result.code,
  };
}
