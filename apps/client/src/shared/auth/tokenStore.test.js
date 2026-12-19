import { beforeEach, describe, expect, it } from 'vitest';
import { clearAccessToken, getAccessToken, hasAccessToken, setAccessToken } from './tokenStore.js';

describe('tokenStore', () => {
  beforeEach(() => {
    clearAccessToken();
  });

  it('starts empty', () => {
    expect(getAccessToken()).toBeNull();
    expect(hasAccessToken()).toBe(false);
  });

  it('stores and clears a token', () => {
    setAccessToken('token-123');
    expect(getAccessToken()).toBe('token-123');
    expect(hasAccessToken()).toBe(true);

    clearAccessToken();
    expect(getAccessToken()).toBeNull();
  });

  it('ignores non-string/empty values', () => {
    setAccessToken('');
    expect(getAccessToken()).toBeNull();
    setAccessToken(null);
    expect(getAccessToken()).toBeNull();
  });
});
