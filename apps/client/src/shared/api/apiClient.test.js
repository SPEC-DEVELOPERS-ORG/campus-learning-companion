import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, buildUrl, configureAuth, resetAuthConfig } from './apiClient.js';
import { clearAccessToken, getAccessToken, setAccessToken } from '../auth/tokenStore.js';

describe('buildUrl', () => {
  it('prefixes /api/v1 for plain paths', () => {
    expect(buildUrl('/users/me')).toBe('/api/v1/users/me');
  });

  it('does not double-prefix /api paths', () => {
    expect(buildUrl('/api/v1/users/me')).toBe('/api/v1/users/me');
  });

  it('keeps absolute URLs', () => {
    expect(buildUrl('https://example.com/x')).toBe('https://example.com/x');
  });
});

describe('api request', () => {
  beforeEach(() => {
    clearAccessToken();
    resetAuthConfig();
    vi.restoreAllMocks();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('adds JSON headers and parses JSON response', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ success: true, data: { ok: true } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    const result = await api.post('/auth/login', { email: 'a@b.com' });

    expect(result.data.ok).toBe(true);
    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, options] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/v1/auth/login');
    expect(options.method).toBe('POST');
    expect(options.credentials).toBe('include');
    expect(options.headers.get('Content-Type')).toBe('application/json');
    expect(options.body).toBe(JSON.stringify({ email: 'a@b.com' }));
  });

  it('attaches Authorization header when token exists', async () => {
    setAccessToken('access-1');
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    await api.get('/users/me');
    const [, options] = fetchMock.mock.calls[0];
    expect(options.headers.get('Authorization')).toBe('Bearer access-1');
  });

  it('normalizes error payloads', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ success: false, message: 'Bad', error: { code: 'BAD' } }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    await expect(api.get('/x')).rejects.toMatchObject({ message: 'Bad', code: 'BAD', status: 400 });
  });

  it('refreshes once on 401 then retries request', async () => {
    setAccessToken('expired-token');
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ success: false, error: { code: 'UNAUTHORIZED' } }), {
          status: 401,
          headers: { 'Content-Type': 'application/json' },
        }),
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ success: true, data: { id: 1 } }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      );

    configureAuth({
      refresh: async () => {
        setAccessToken('new-token');
        return 'new-token';
      },
    });

    const result = await api.get('/users/me');
    expect(result.data.id).toBe(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(fetchMock.mock.calls[1][1].headers.get('Authorization')).toBe('Bearer new-token');
  });

  it('clears token and surfaces 401 when refresh fails', async () => {
    setAccessToken('expired-token');
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ success: false, message: 'Unauthorized' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    configureAuth({
      refresh: async () => {
        throw new Error('refresh failed');
      },
    });

    await expect(api.get('/users/me')).rejects.toMatchObject({ status: 401 });
    expect(getAccessToken()).toBeNull();
  });
});
