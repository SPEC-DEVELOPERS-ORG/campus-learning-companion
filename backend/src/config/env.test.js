import assert from 'assert';
import { validateSecuritySecrets, validateSigningSecrets } from './env.js';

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

const VALID_ACCESS = 'a'.repeat(32);
const VALID_REFRESH = 'b'.repeat(32);

test('accepts distinct strong access and refresh secrets', () => {
  assert.doesNotThrow(() =>
    validateSigningSecrets({ jwtAccessSecret: VALID_ACCESS, jwtRefreshSecret: VALID_REFRESH })
  );
});

test('rejects missing access secret', () => {
  assert.throws(
    () => validateSigningSecrets({ jwtAccessSecret: '', jwtRefreshSecret: VALID_REFRESH }),
    /JWT_ACCESS_SECRET is required/
  );
});

test('rejects missing refresh secret', () => {
  assert.throws(
    () => validateSigningSecrets({ jwtAccessSecret: VALID_ACCESS, jwtRefreshSecret: '' }),
    /JWT_REFRESH_SECRET is required/
  );
});

test('rejects short access secret', () => {
  assert.throws(
    () => validateSigningSecrets({ jwtAccessSecret: 'short', jwtRefreshSecret: VALID_REFRESH }),
    /JWT_ACCESS_SECRET must be at least 32 characters/
  );
});

test('rejects short refresh secret', () => {
  assert.throws(
    () => validateSigningSecrets({ jwtAccessSecret: VALID_ACCESS, jwtRefreshSecret: 'short' }),
    /JWT_REFRESH_SECRET must be at least 32 characters/
  );
});

test('rejects identical access and refresh secrets', () => {
  assert.throws(
    () => validateSigningSecrets({ jwtAccessSecret: VALID_ACCESS, jwtRefreshSecret: VALID_ACCESS }),
    /must be different/
  );
});

test('error messages do not contain secret values', () => {
  try {
    validateSigningSecrets({
      jwtAccessSecret: 'leaky-access-secret-value-leaky-access-secret-value',
      jwtRefreshSecret: 'leaky-access-secret-value-leaky-access-secret-value',
    });
    assert.fail('should have thrown');
  } catch (err) {
    assert.ok(!err.message.includes('leaky-access-secret-value'));
  }
});

const VALID_CSRF = 'c'.repeat(32);
const VALID_MFA = 'd'.repeat(32);

function productionConfig(overrides = {}) {
  return {
    nodeEnv: 'production',
    jwtAccessSecret: VALID_ACCESS,
    jwtRefreshSecret: VALID_REFRESH,
    csrfSecret: VALID_CSRF,
    mfaEncryptionKey: VALID_MFA,
    cookieSecret: '',
    ...overrides,
  };
}

test('accepts complete production security configuration', () => {
  assert.doesNotThrow(() => validateSecuritySecrets(productionConfig()));
});

test('rejects missing production CSRF secret', () => {
  assert.throws(
    () => validateSecuritySecrets(productionConfig({ csrfSecret: '' })),
    /CSRF_SECRET is required in production/
  );
});

test('rejects missing production MFA encryption key', () => {
  assert.throws(
    () => validateSecuritySecrets(productionConfig({ mfaEncryptionKey: '' })),
    /MFA_ENCRYPTION_KEY is required in production/
  );
});

test('rejects short production CSRF secret', () => {
  assert.throws(
    () => validateSecuritySecrets(productionConfig({ csrfSecret: 'short' })),
    /CSRF_SECRET must be at least 32 characters/
  );
});

test('rejects duplicated production secrets', () => {
  assert.throws(
    () => validateSecuritySecrets(productionConfig({ csrfSecret: VALID_ACCESS })),
    /must be different/
  );
  assert.throws(
    () => validateSecuritySecrets(productionConfig({ mfaEncryptionKey: VALID_CSRF })),
    /must be different/
  );
});

test('does not require dedicated CSRF or MFA secrets outside production', () => {
  assert.doesNotThrow(() =>
    validateSecuritySecrets({
      nodeEnv: 'test',
      jwtAccessSecret: VALID_ACCESS,
      jwtRefreshSecret: VALID_REFRESH,
      csrfSecret: VALID_ACCESS,
      mfaEncryptionKey: VALID_ACCESS,
      cookieSecret: '',
    })
  );
});

console.log(`\nTotal: ${passed + failed} | Passed: ${passed} | Failed: ${failed}`);
process.exit(failed > 0 ? 1 : 0);
