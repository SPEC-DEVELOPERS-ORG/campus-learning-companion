import { describe, expect, it } from 'vitest';
import mainSource from '../../../main.jsx?raw';
import pagesCss from './pages.css?raw';

describe('pages.css shared stylesheet loading', () => {
  it('stays imported by the client entry point for ProfilePage and VerifyEmailPage', () => {
    expect(mainSource).toMatch(/import\s+['"]\.\/features\/auth\/pages\/pages\.css['"]/);
  });

  it.each(['.page-stack', '.page-title', '.page-lead', '.verify-steps', '.verify-list'])(
    'defines shared rule %s',
    (selector) => {
      expect(pagesCss).toContain(`${selector} {`);
    },
  );
});
