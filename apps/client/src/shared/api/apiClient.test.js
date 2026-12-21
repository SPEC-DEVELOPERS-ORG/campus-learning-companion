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

  it('normalizes rejected fetch promises as NETWORK_ERROR', async () => {
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(new TypeError('Failed to fetch'));

    await expect(api.get('/x')).rejects.toMatchObject({
      code: 'NETWORK_ERROR',
      status: 0,
    });
  });

  it('does not retry or refresh on network errors', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockRejectedValue(new TypeError('Failed to fetch'));
    const refresh = vi.fn(async () => 'new-token');
    configureAuth({ refresh });

    await expect(api.get('/x')).rejects.toMatchObject({ code: 'NETWORK_ERROR', status: 0 });
    expect(fetchMock).toHaveBeenCalledOnce();
    expect(refresh).not.toHaveBeenCalled();
  });

  it('does not set a JSON Content-Type for URLSearchParams bodies', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    const body = new URLSearchParams({ email: 'a@b.com', password: 'secret' });

    await api.post('/auth/login', body);

    const [, options] = fetchMock.mock.calls[0];
    expect(options.headers.get('Content-Type')).toBeNull();
    expect(options.body).toBe(body);
  });

  it('respects an explicit Content-Type for URLSearchParams bodies', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    const body = new URLSearchParams({ grant_type: 'refresh' });

    await api.post('/auth/refresh', body, {
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    });

    const [, options] = fetchMock.mock.calls[0];
    expect(options.headers.get('Content-Type')).toBe('application/x-www-form-urlencoded');
    expect(options.body).toBe(body);
  });

  it('does not set a Content-Type for FormData bodies', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    const body = new FormData();
    body.append('file', new Blob(['hello']), 'hello.txt');

    await api.post('/library/upload', body);

    const [, options] = fetchMock.mock.calls[0];
    expect(options.headers.get('Content-Type')).toBeNull();
    expect(options.body).toBe(body);
  });

  it('keeps JSON serialization for plain object bodies', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    await api.post('/requests', { title: 'Need notes' });

    const [, options] = fetchMock.mock.calls[0];
    expect(options.headers.get('Content-Type')).toBe('application/json');
    expect(options.body).toBe(JSON.stringify({ title: 'Need notes' }));
  });

  it('serializes arrays as JSON with the default Content-Type', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    await api.post('/batch', [{ id: 1 }, { id: 2 }]);

    const [, options] = fetchMock.mock.calls[0];
    expect(options.headers.get('Content-Type')).toBe('application/json');
    expect(options.body).toBe(JSON.stringify([{ id: 1 }, { id: 2 }]));
  });

  it('passes binary bodies through unchanged without a JSON Content-Type', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
      new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );
    const bytes = new Uint8Array([1, 2, 3]);
    const buffer = new ArrayBuffer(4);
    const blob = new Blob(['hello']);

    await api.post('/upload-bytes', bytes);
    await api.post('/upload-buffer', buffer);
    await api.post('/upload-blob', blob);

    const [, bytesOptions] = fetchMock.mock.calls[0];
    const [, bufferOptions] = fetchMock.mock.calls[1];
    const [, blobOptions] = fetchMock.mock.calls[2];
    expect(bytesOptions.headers.get('Content-Type')).toBeNull();
    expect(bytesOptions.body).toBe(bytes);
    expect(bufferOptions.headers.get('Content-Type')).toBeNull();
    expect(bufferOptions.body).toBe(buffer);
    expect(blobOptions.headers.get('Content-Type')).toBeNull();
    expect(blobOptions.body).toBe(blob);
  });

  it('passes strings and class instances through without a JSON Content-Type', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async () =>
      new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    class Payload {
      constructor() {
        this.value = 1;
      }
    }
    const instance = new Payload();

    await api.post('/text', 'raw text body');
    await api.post('/instance', instance);

    const [, textOptions] = fetchMock.mock.calls[0];
    const [, instanceOptions] = fetchMock.mock.calls[1];
    expect(textOptions.headers.get('Content-Type')).toBeNull();
    expect(textOptions.body).toBe('raw text body');
    expect(instanceOptions.headers.get('Content-Type')).toBeNull();
    expect(instanceOptions.body).toBe(instance);
  });

  it('preserves an explicit Content-Type header', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    await api.post('/custom', { id: 1 }, { headers: { 'Content-Type': 'application/vnd.api+json' } });

    const [, options] = fetchMock.mock.calls[0];
    expect(options.headers.get('Content-Type')).toBe('application/vnd.api+json');
    expect(options.body).toBe(JSON.stringify({ id: 1 }));
  });

  it('does not report serialization failures as network errors', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch');
    const circular = { name: 'loop' };
    circular.self = circular;

    await expect(api.post('/x', circular)).rejects.toThrow(TypeError);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('preserves abort errors instead of reporting NETWORK_ERROR', async () => {
    const abortError = new DOMException('The operation was aborted.', 'AbortError');
    vi.spyOn(globalThis, 'fetch').mockRejectedValue(abortError);

    await expect(api.get('/x')).rejects.toBe(abortError);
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

  it('does not retry when refresh returns no token', async () => {
    setAccessToken('expired-token');
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ success: false, message: 'Unauthorized' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    configureAuth({
      refresh: async () => null,
    });

    await expect(api.get('/users/me')).rejects.toMatchObject({ status: 401 });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(getAccessToken()).toBeNull();
  });

  it('retries only once when the retried request is still unauthorized', async () => {
    setAccessToken('expired-token');
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ success: false, message: 'Unauthorized' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    const refresh = vi.fn(async () => {
      setAccessToken('new-token');
      return 'new-token';
    });
    configureAuth({ refresh });

    await expect(api.get('/users/me')).rejects.toMatchObject({ status: 401 });
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('shares a single refresh for concurrent 401 responses', async () => {
    setAccessToken('expired-token');

    let fetchCount = 0;
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (_url, options) => {
      fetchCount += 1;
      const auth = options.headers.get('Authorization');

      if (auth === 'Bearer expired-token') {
        return new Response(JSON.stringify({ success: false, message: 'Unauthorized' }), {
          status: 401,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      return new Response(JSON.stringify({ success: true, data: { ok: true, n: fetchCount } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });

    let resolveRefresh;
    const refresh = vi.fn(
      () =>
        new Promise((resolve) => {
          resolveRefresh = resolve;
        }),
    );
    configureAuth({ refresh });

    const p1 = api.get('/one');
    const p2 = api.get('/two');

    // Let both requests hit the initial 401 and start refresh.
    await new Promise((resolve) => setTimeout(resolve, 0));
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(refresh).toHaveBeenCalledTimes(1);
    setAccessToken('new-token');
    resolveRefresh('new-token');

    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1.data.ok).toBe(true);
    expect(r2.data.ok).toBe(true);
    expect(refresh).toHaveBeenCalledTimes(1);
    // 2 initial 401s + 2 retries = 4 calls.
    expect(fetchMock).toHaveBeenCalledTimes(4);
  });

  it('omits Authorization header when no token is present', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      }),
    );

    await api.get('/public');
    const [, options] = fetchMock.mock.calls[0];
    expect(options.headers.get('Authorization')).toBeNull();
  });
});
