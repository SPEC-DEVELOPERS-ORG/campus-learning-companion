import { BrowserRouter } from 'react-router-dom';
import { render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DEV_MOCK_USER, DevMockSession, getDevMockAuth } from './mockSession.jsx';

function renderMockSession() {
  return render(
    <BrowserRouter>
      <DevMockSession>
        <div>child</div>
      </DevMockSession>
    </BrowserRouter>,
  );
}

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

  it.each(['0', '2', '', 'true', 'yes'])('does not authenticate with demo=%s', (value) => {
    window.history.replaceState({}, '', `/requests?demo=${value}`);
    expect(getDevMockAuth()).toBeUndefined();
  });

  it('does not authenticate with a bare demo param', () => {
    window.history.replaceState({}, '', '/requests?demo');
    expect(getDevMockAuth()).toBeUndefined();
  });

  it('removes the demo param from the URL after the session is seeded', async () => {
    renderMockSession();

    await waitFor(() => expect(window.location.search).toBe(''));
  });

  it('preserves other query parameters and the URL hash', async () => {
    window.history.replaceState({}, '', '/requests?demo=1&courseId=course_se310#details');

    renderMockSession();

    await waitFor(() => expect(window.location.search).toBe('?courseId=course_se310'));
    expect(window.location.hash).toBe('#details');
    expect(window.location.pathname).toBe('/requests');
  });

  it('leaves an invalid demo parameter untouched', () => {
    window.history.replaceState({}, '', '/requests?demo=0');

    renderMockSession();

    expect(window.location.search).toBe('?demo=0');
  });
});
