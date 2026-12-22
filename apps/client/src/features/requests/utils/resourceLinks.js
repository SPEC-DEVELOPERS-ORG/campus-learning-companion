import { buildUrl } from '../../../shared/api/apiClient.js';
import { getAccessToken } from '../../../shared/auth/tokenStore.js';
import { API_BASE_URL } from '../../../shared/utils/config.js';
import { AppError } from '../../../shared/utils/errors.js';

/**
 * Return an http(s) URL for a resource link, or null.
 * Rejects javascript:/data: and other unsafe schemes before they reach href.
 */
export function safeExternalUrl(value) {
  if (!value) return null;
  try {
    const url = new URL(String(value));
    return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null;
  } catch {
    return null;
  }
}

/**
 * Resolve a backend-provided download path and ensure the access token can
 * only be sent to our own API origin - never an arbitrary external host.
 */
function resolveAuthenticatedDownloadUrl(downloadPath) {
  const target = buildUrl(downloadPath);

  let resolved;
  try {
    resolved = new URL(target, window.location.origin);
  } catch {
    throw new AppError('This resource has an invalid download link.', {
      code: 'INVALID_DOWNLOAD_URL',
    });
  }

  const apiOrigin = API_BASE_URL
    ? new URL(API_BASE_URL, window.location.origin).origin
    : window.location.origin;

  if (resolved.origin !== window.location.origin && resolved.origin !== apiOrigin) {
    throw new AppError('Refusing to send credentials to an external origin.', {
      code: 'UNSAFE_DOWNLOAD_URL',
    });
  }

  return target;
}

/**
 * Download a file-backed resource through the authenticated API.
 *
 * A plain <a href> cannot send the Bearer token, so the file is fetched with
 * the in-memory access token and saved as a blob. `downloadPath` is the path
 * provided by the backend; no Library detail route is assumed. The token is
 * sent as an Authorization header only, never in the URL.
 */
export async function downloadResourceFile(downloadPath, filename = 'resource') {
  if (!downloadPath) {
    throw new AppError('This resource has no file to download.', { code: 'NO_DOWNLOAD_PATH' });
  }

  const target = resolveAuthenticatedDownloadUrl(downloadPath);
  const token = getAccessToken();
  const response = await fetch(target, {
    headers: token ? { Authorization: `Bearer ${token}` } : {},
  });

  if (!response.ok) {
    throw new AppError('Could not download the resource file.', {
      code: 'DOWNLOAD_FAILED',
      status: response.status,
    });
  }

  const blob = await response.blob();
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(objectUrl);
}
