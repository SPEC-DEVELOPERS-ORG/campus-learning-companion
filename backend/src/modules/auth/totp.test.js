import assert from 'assert';
import {
  base32Decode,
  base32Encode,
  generateRecoveryCodes,
  generateTotp,
  hashRecoveryCode,
  normalizeRecoveryCode,
  verifyTotp,
} from './totp.js';

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    console.log(`✓ ${name}`);
    passed++;
  } catch (error) {
    console.error(`✗ ${name}`);
    console.error(`  ${error.message}`);
    failed++;
  }
}

const rfcSecret = base32Encode(Buffer.from('12345678901234567890'));

test('base32 round-trips binary data', () => {
  const original = Buffer.from('campus-learning-mfa');
  assert.deepStrictEqual(base32Decode(base32Encode(original)), original);
});

test('TOTP matches the RFC 6238 SHA-1 test vector', () => {
  assert.strictEqual(generateTotp(rfcSecret, { time: 59000, digits: 8 }), '94287082');
});

test('TOTP verification returns the matching time step', () => {
  const code = generateTotp(rfcSecret, { time: 59000, digits: 8 });
  assert.strictEqual(verifyTotp(rfcSecret, code, { time: 59000, digits: 8, window: 0 }), 1);
  assert.strictEqual(verifyTotp(rfcSecret, '00000000', { time: 59000, digits: 8, window: 0 }), null);
});

test('recovery codes normalize to stable hashes', () => {
  const [code] = generateRecoveryCodes(1);
  const normalized = normalizeRecoveryCode(code);
  assert.strictEqual(normalized, code.replace(/-/g, ''));
  assert.strictEqual(hashRecoveryCode(code), hashRecoveryCode(normalized));
});

console.log(`\nTotal: ${passed + failed} | Passed: ${passed} | Failed: ${failed}`);
process.exit(failed > 0 ? 1 : 0);
