import { describe, expect, it } from 'vitest';
import {
  validateDisplayName,
  validateEmail,
  validatePassword,
  validatePasswordMatch,
} from './validation.js';

describe('validation helpers', () => {
  it('validates required email format', () => {
    expect(validateEmail('')).toBeTruthy();
    expect(validateEmail('bad-email')).toBeTruthy();
    expect(validateEmail('user@ju.edu.et')).toBe('');
  });

  it('validates display name length', () => {
    expect(validateDisplayName('')).toBeTruthy();
    expect(validateDisplayName('A')).toBeTruthy();
    expect(validateDisplayName('Sample Student')).toBe('');
  });

  it('validates provisional password length', () => {
    expect(validatePassword('')).toBeTruthy();
    expect(validatePassword('short')).toBeTruthy();
    expect(validatePassword('long-enough')).toBe('');
  });

  it('validates password confirmation', () => {
    expect(validatePasswordMatch('long-enough', '')).toBeTruthy();
    expect(validatePasswordMatch('long-enough', 'different')).toBeTruthy();
    expect(validatePasswordMatch('long-enough', 'long-enough')).toBe('');
  });
});
