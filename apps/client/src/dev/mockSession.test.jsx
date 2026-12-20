import { render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DEV_MOCK_USER, DevMockSession, getDevMockAuth } from './mockSession.jsx';

describe('dev mock session', () => {
  beforeEach(() => {
    window.history.replaceState({}, '', '/requests?demo=1');
  });

  afterEach(() => {
    window.history.replaceState({}, '', '/');
  });

  it('returns an authenticated initial state synchronously for ?demo=1', () => {
    expect(getDevMockAuth()).toEqual({
      status: 'authenticated',
      user: DEV_MOCK_USER,
      error: null,
    });
  });

  it('returns undefined without the demo param', () => {
    window.history.replaceState({}, '', '/requests');
    expect(getDevMockAuth()).toBeUndefined();
  });

  it('removes the demo param from the URL after the session is seeded', () => {
    render(
      <DevMockSession>
        <div>child</div>
      </DevMockSession>,
    );

    expect(window.location.search).toBe('');
  });
});
