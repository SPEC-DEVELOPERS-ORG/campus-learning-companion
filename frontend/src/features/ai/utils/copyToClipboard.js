/**
 * Copies text to the clipboard using the Clipboard API, with a legacy fallback.
 *
 * @param {string} text
 * @returns {Promise<boolean>}
 */
export async function copyToClipboard(text) {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch {
      // Fall through to the legacy copy path.
    }
  }

  try {
    const textarea = document.createElement('textarea');
    let attached = false;
    try {
      textarea.value = text;
      textarea.setAttribute('readonly', '');
      textarea.style.position = 'fixed';
      textarea.style.opacity = '0';
      document.body.appendChild(textarea);
      attached = true;
      textarea.select();
      return document.execCommand('copy');
    } finally {
      if (attached && textarea.parentNode) {
        textarea.parentNode.removeChild(textarea);
      }
    }
  } catch {
    return false;
  }
}
