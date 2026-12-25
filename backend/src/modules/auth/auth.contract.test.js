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

console.log(`\nTotal: ${passed + failed} | Passed: ${passed} | Failed: ${failed}`);
process.exit(failed > 0 ? 1 : 0);
