import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { downloadResourceFile, safeExternalUrl } from './resourceLinks.js';
import { clearAccessToken, setAccessToken } from '../../../shared/auth/tokenStore.js';

describe('safeExternalUrl', () => {
  it('accepts http and https URLs', () => {
    expect(safeExternalUrl('https://example.com/a')).toBe('https://example.com/a');
    expect(safeExternalUrl('http://example.com/a')).toBe('http://example.com/a');
  });

  it('rejects unsafe or invalid values', () => {
    expect(safeExternalUrl('javascript:alert(1)')).toBeNull();
    expect(safeExternalUrl('data:text/html,hi')).toBeNull();
    expect(safeExternalUrl('/relative/path')).toBeNull();
    expect(safeExternalUrl('')).toBeNull();
    expect(safeExternalUrl(null)).toBeNull();
  });
});

describe('downloadResourceFile', () => {
  let createObjectURL;
  let revokeObjectURL;
  let clickSpy;

  beforeEach(() => {
    setAccessToken('access-1');
    createObjectURL = vi.fn(() => 'blob:mock');
    revokeObjectURL = vi.fn();
    URL.createObjectURL = createObjectURL;
    URL.revokeObjectURL = revokeObjectURL;
    clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
  });

  afterEach(() => {
    clearAccessToken();
    vi.restoreAllMocks();
    delete URL.createObjectURL;
    delete URL.revokeObjectURL;
  });

  it('fetches the file with the bearer token and saves it as a blob', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValue(new Response('file-bytes', { status: 200 }));

    await downloadResourceFile('/resources/res_1/file', 'notes.pdf');

    const [url, options] = fetchMock.mock.calls[0];
    expect(url).toBe('/api/v1/resources/res_1/file');
    expect(url).not.toContain('access-1');
    expect(options.headers.Authorization).toBe('Bearer access-1');
    expect(createObjectURL).toHaveBeenCalledTimes(1);
    expect(clickSpy).toHaveBeenCalledTimes(1);
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:mock');
  });

  it('throws when the download fails', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(new Response('nope', { status: 404 }));

    await expect(downloadResourceFile('/resources/res_1/file')).rejects.toMatchObject({
      code: 'DOWNLOAD_FAILED',
      status: 404,
    });
    expect(createObjectURL).not.toHaveBeenCalled();
  });

  it('never sends the access token to an external origin', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch');

    await expect(
      downloadResourceFile('https://evil.example.com/steal.pdf'),
    ).rejects.toMatchObject({ code: 'UNSAFE_DOWNLOAD_URL' });

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('rejects a missing download path', async () => {
    await expect(downloadResourceFile('')).rejects.toMatchObject({ code: 'NO_DOWNLOAD_PATH' });
  });
});
