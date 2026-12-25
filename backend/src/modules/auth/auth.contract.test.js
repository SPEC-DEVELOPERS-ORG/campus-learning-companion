import assert from 'assert';
import fs from 'fs';
import { fileURLToPath } from 'url';

const contractPath = fileURLToPath(
  new URL('../../../../AUTH_API_CONTRACT.md', import.meta.url)
);
const contract = fs.readFileSync(contractPath, 'utf8');

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    console.log(`✓ ${name}`);
    passed++;
  } catch (err) {
    console.error(`✗ ${name}`);
    console.error(`  ${err.message}`);
    failed++;
  }
}

test('Auth contract shows interceptor support for skipping Bearer on MFA temp-token disable', () => {
  const interceptorStart = contract.indexOf('api.interceptors.request.use');
  const interceptorEnd = contract.indexOf('const CSRF_RETRY_CODES', interceptorStart);
  assert.ok(interceptorStart !== -1 && interceptorEnd > interceptorStart, 'Request interceptor example must exist');

  const interceptor = contract.slice(interceptorStart, interceptorEnd);
  assert.ok(
    interceptor.includes('!config.skipAuth'),
    'Request interceptor must allow individual requests to skip the Bearer header'
  );

  const disableExampleMatch = contract.match(/api\.post\(\s*['"]\/auth\/mfa\/disable['"]/);
  assert.ok(disableExampleMatch, 'MFA temp-token disable example must exist');
  const disableExample = contract.slice(
    disableExampleMatch.index,
    disableExampleMatch.index + 300
  );
  assert.ok(
    disableExample.includes('skipAuth: true'),
    'MFA temp-token disable example must skip the Bearer header'
  );
});

test('Auth contract wraps MFA disable in a function and clears session state after success', () => {
  const setupStart = contract.indexOf('### API Client Setup');
  const setupEnd = contract.indexOf('### User Object Normalization', setupStart);
  assert.ok(setupStart !== -1 && setupEnd > setupStart, 'API client setup example must exist');
  const setup = contract.slice(setupStart, setupEnd);

  assert.ok(
    !/^await api\.post\(\s*['"]\/auth\/mfa\/disable['"]/m.test(setup),
    'MFA disable request must not run at API client setup time'
  );

  const disableFunction = setup.match(/async function disableMfa[\s\S]*?\n\}/)?.[0];
  assert.ok(disableFunction, 'MFA disable request must be inside a disableMfa function');
  assert.ok(
    disableFunction.includes('/auth/mfa/disable') && disableFunction.includes('skipAuth: true'),
    'disableMfa function must call the temp-token disable endpoint without a Bearer header'
  );

  const callIndex = disableFunction.indexOf('/auth/mfa/disable');
  const clearTokensIndex = disableFunction.indexOf('clearTokens()');
  const clearAuthStateIndex = disableFunction.indexOf('clearAuthState()');
  const redirectIndex = disableFunction.indexOf('redirectToLogin()');
  assert.ok(
    clearTokensIndex > callIndex,
    'Successful disable must clear stored tokens after the request'
  );
  assert.ok(
    clearAuthStateIndex > callIndex,
    'Successful disable must clear signed-in auth state after the request'
  );
  assert.ok(
    redirectIndex > clearAuthStateIndex,
    'Successful disable must redirect to login after clearing auth state'
  );
});

console.log(`\nTotal: ${passed + failed} | Passed: ${passed} | Failed: ${failed}`);
process.exit(failed > 0 ? 1 : 0);
