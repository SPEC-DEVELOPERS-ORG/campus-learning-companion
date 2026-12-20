import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// https://vite.dev/config/
export default defineConfig(({ command, mode }) => {
  // Development-only mock auth (`?demo=1`). Only the Vite dev/test server
  // compiles it in; every build (`vite build`, including non-production modes)
  // gets `false`. Injected via `import.meta.env.VITE_ENABLE_MOCK_AUTH` because
  // Vite does not apply custom `define` replacements to client code in dev.
  const enableDevMockAuth = command === 'serve' && mode !== 'production';
  process.env.VITE_ENABLE_MOCK_AUTH = enableDevMockAuth ? 'true' : 'false';

  return {
    plugins: [react()],
    server: {
      port: 5173,
      // Dev-only proxy to avoid CORS during local development.
      // The backend origin and cookie behavior must be confirmed with Fuad.S.
      proxy: {
        '/api': {
          target: process.env.VITE_DEV_API_TARGET || 'http://localhost:5000',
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
