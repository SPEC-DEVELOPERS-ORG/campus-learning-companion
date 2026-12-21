// @vitest-environment node
// vite.config.js imports @vitejs/plugin-react (esbuild), which requires the
// Node environment rather than jsdom.
import { describe, expect, it } from 'vitest';
import { DEFAULT_DEV_API_TARGET, resolveDevApiTarget } from '../../vite.config.js';

describe('resolveDevApiTarget', () => {
  it('uses VITE_DEV_API_TARGET from loaded env files', () => {
    expect(resolveDevApiTarget({ VITE_DEV_API_TARGET: 'http://api.from-env:4000' }, {})).toBe(
      'http://api.from-env:4000',
    );
  });

  it('falls back to process.env when the env file has no value', () => {
    expect(resolveDevApiTarget({}, { VITE_DEV_API_TARGET: 'http://api.from-shell:4001' })).toBe(
      'http://api.from-shell:4001',
    );
  });

  it('preserves the existing fallback target', () => {
    expect(resolveDevApiTarget({}, {})).toBe('http://localhost:5000');
    expect(DEFAULT_DEV_API_TARGET).toBe('http://localhost:5000');
  });
});
