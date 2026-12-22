import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

export const DEFAULT_DEV_API_TARGET = 'http://localhost:5000';

/**
 * Pick the dev proxy target from loaded VITE_ env vars, falling back to the
 * previous default. Kept pure so it can be unit-tested.
 *
 * Only `VITE_`-prefixed variables are loaded (see `loadEnv` below), so
 * server-only secrets never reach the Vite config or the browser bundle.
 */
export function resolveDevApiTarget(env = {}, processEnv = {}) {
  return env.VITE_DEV_API_TARGET || processEnv.VITE_DEV_API_TARGET || DEFAULT_DEV_API_TARGET;
}

// https://vite.dev/config/
export default defineConfig(({ command, mode }) => {
  // Development-only mock auth (`?demo=1`). Only the Vite dev/test server
  // compiles it in; every build (`vite build`, including non-production modes)
  // gets `false`. Injected via `import.meta.env.VITE_ENABLE_MOCK_AUTH` because
  // Vite does not apply custom `define` replacements to client code in dev.
  const enableDevMockAuth = command === 'serve' && mode !== 'production';
  // Set before `loadEnv` so the VITE_ prefix is picked up by both this config
  // and Vite's client env injection.
  process.env.VITE_ENABLE_MOCK_AUTH = enableDevMockAuth ? 'true' : 'false';

  // Load .env files for the current mode from the project root before the
  // proxy target is selected. `loadEnv` does not populate process.env.
  const env = loadEnv(mode, process.cwd(), 'VITE_');

  return {
    plugins: [react()],
    server: {
      port: 5173,
      // Dev-only proxy to avoid CORS during local development.
      // The backend origin and cookie behavior must be confirmed with Fuad.S.
      proxy: {
        '/api': {
          target: resolveDevApiTarget(env, process.env),
          changeOrigin: true,
        },
      },
    },
    test: {
      environment: 'jsdom',
      globals: true,
      setupFiles: './src/test/setup.js',
      css: true,
    },
  };
});
