import { describe, expect, it } from 'vitest';
import { AppError, getErrorMessage, normalizeError } from './errors.js';

describe('normalizeError', () => {
  it('returns AppError unchanged', () => {
    const err = new AppError('Nope', { code: 'X', status: 400 });
    expect(normalizeError(err)).toBe(err);
  });

  it('normalizes API doc envelope {message, error:{code}}', () => {
    const err = normalizeError({
      status: 404,
      payload: { success: false, message: 'Resource not found', error: { code: 'RESOURCE_NOT_FOUND' } },
    });
    expect(err).toBeInstanceOf(AppError);
    expect(err.message).toBe('Resource not found');
    expect(err.code).toBe('RESOURCE_NOT_FOUND');
    expect(err.status).toBe(404);
  });

  it('normalizes v2.1 envelope {error:{code,message}}', () => {
    const err = normalizeError({
      status: 409,
      payload: { success: false, error: { code: 'CONFLICT', message: 'Already exists' } },
    });
    expect(err.message).toBe('Already exists');
    expect(err.code).toBe('CONFLICT');
    expect(err.status).toBe(409);
  });

  it('normalizes network TypeError', () => {
    const err = normalizeError(new TypeError('Failed to fetch'));
    expect(err.code).toBe('NETWORK_ERROR');
    expect(err.status).toBe(0);
    expect(err.message).toMatch(/unable to reach/i);
  });

  it('falls back to status-based code', () => {
    const err = normalizeError({ status: 401, payload: { success: false } });
    expect(err.code).toBe('UNAUTHORIZED');
  });
});

describe('getErrorMessage', () => {
  it('returns message for plain Error', () => {
    expect(getErrorMessage(new Error('Boom'))).toBe('Boom');
  });

  it('uses fallback for unknown values', () => {
    expect(getErrorMessage(null, 'Fallback')).toBe('Fallback');
  });
});
