/**
 * EMAIL SERVICE TESTS
 *
 * Verifies that Resend API failures are never reported as successful delivery.
 *
 * RUN: bash backend/run-all-tests.sh (NODE_ENV=test)
 */

process.env.NODE_ENV = 'test';

import assert from 'assert';

const {
  normalizeSendResult,
  sendVerificationEmail,
  sendPasswordResetEmail,
  sendPasswordChangedNotification,
} = await import('./email.service.js');

let passed = 0;
let failed = 0;

async function test(name, fn) {
  try {
    await fn();
    console.log(`✓ ${name}`);
    passed++;
  } catch (error) {
    console.error(`✗ ${name}`);
    console.error(`  ${error.message}`);
    failed++;
  }
}

await test('Provider error response is reported as failure', async () => {
  const result = normalizeSendResult({ data: null, error: { message: 'domain not verified' } });
  assert.strictEqual(result.success, false);
  assert.strictEqual(result.error, 'domain not verified');
});

await test('Provider error without a message is reported as failure', async () => {
  const result = normalizeSendResult({ data: null, error: {} });
  assert.strictEqual(result.success, false);
  assert.strictEqual(result.error, 'Email delivery failed');
});

await test('Missing message ID is reported as failure', async () => {
  assert.strictEqual(normalizeSendResult(undefined).success, false);
  assert.strictEqual(normalizeSendResult(null).success, false);
  assert.strictEqual(normalizeSendResult({ data: null, error: null }).success, false);
  assert.strictEqual(normalizeSendResult({ data: {}, error: null }).success, false);
});

await test('Successful response returns the message ID', async () => {
  const result = normalizeSendResult({ data: { id: 'email-123' }, error: null });
  assert.deepStrictEqual(result, { success: true, messageId: 'email-123' });
});

await test('Send helpers return the normalized mock result in test mode', async () => {
  const verification = await sendVerificationEmail({
    email: 'student@example.com',
    fullName: 'Student',
    verificationToken: 'token',
  });
  const reset = await sendPasswordResetEmail({
    email: 'student@example.com',
    fullName: 'Student',
    resetToken: 'token',
  });
  const changed = await sendPasswordChangedNotification({
    email: 'student@example.com',
    fullName: 'Student',
  });

  for (const result of [verification, reset, changed]) {
    assert.strictEqual(result.success, true);
    assert.strictEqual(result.messageId, 'mock-email-id');
  }
});

console.log(`\nTotal: ${passed + failed} | Passed: ${passed} | Failed: ${failed}`);
process.exit(failed > 0 ? 1 : 0);
