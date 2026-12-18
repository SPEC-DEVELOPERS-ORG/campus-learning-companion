/**
 * Client-side UI validation helpers.
 *
 * NOTE: Password rules are provisional UI hints only, not final backend
 * security policy. Final rules must follow the confirmed backend contract.
 */

export const PASSWORD_MIN_LENGTH = 8; // provisional UI rule

export function validateRequired(value, label = 'This field') {
  if (typeof value !== 'string' || value.trim().length === 0) {
    return `${label} is required.`;
  }
  return '';
}

export function validateEmail(value) {
  const raw = String(value || '').trim();
  if (!raw) return 'Email is required.';
  // Basic UI-only check. Real domain/policy validation belongs to backend contract.
  const basicEmailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  if (!basicEmailPattern.test(raw)) {
    return 'Enter a valid email address.';
  }
  return '';
}

export function validateDisplayName(value) {
  const raw = String(value || '').trim();
  if (!raw) return 'Full name is required.';
  if (raw.length < 2) return 'Full name must be at least 2 characters.';
  if (raw.length > 60) return 'Full name must be 60 characters or less.';
  return '';
}

export function validatePassword(value) {
  const raw = String(value || '');
  if (!raw) return 'Password is required.';
  if (raw.length < PASSWORD_MIN_LENGTH) {
    return `Password must be at least ${PASSWORD_MIN_LENGTH} characters.`;
  }
  return '';
}

export function validatePasswordMatch(password, confirmPassword) {
  const confirm = String(confirmPassword || '');
  if (!confirm) return 'Please confirm your password.';
  if (String(password || '') !== confirm) {
    return 'Passwords do not match.';
  }
  return '';
}
