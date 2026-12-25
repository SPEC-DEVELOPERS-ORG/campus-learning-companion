/**
 * Compile-time flag for the development-only mock session.
 *
 * `import.meta.env.VITE_ENABLE_MOCK_AUTH` is injected by `vite.config.js`:
 * `'true'` only when the Vite dev/test server is running, and `'false'` for
 * every build (including non-production modes or a manually exported env var).
 * `import.meta.env.DEV` is a second, independent guard.
 *
 * Keeping the flag in its own module lets both the mock session and the auth
 * provider share it without pulling the demo user into production code.
 */
export const isDevMockAuthEnabled =
  import.meta.env.VITE_ENABLE_MOCK_AUTH === 'true' && import.meta.env.DEV === true;
