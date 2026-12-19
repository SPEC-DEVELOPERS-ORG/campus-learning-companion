import { test } from 'node:test';
import assert from 'node:assert/strict';
import { AppError } from '../src/shared/errors/AppError.js';
import {
  QUESTION_MAX_LENGTH,
  askQuestionSchema,
  validateAskQuestion,
} from '../src/modules/ai/ai.validation.js';

test('validateAskQuestion trims leading and trailing whitespace', () => {
  assert.equal(
    validateAskQuestion({ question: '  Explain HTTP requests. \n' }),
    'Explain HTTP requests.'
  );
  assert.equal(
    askQuestionSchema.parse({ question: '  Explain HTTP requests.  ' }).question,
    'Explain HTTP requests.'
  );
});

test('validateAskQuestion accepts exactly 4000 characters after trimming', () => {
  const question = 'a'.repeat(QUESTION_MAX_LENGTH);
  assert.equal(validateAskQuestion({ question: `  ${question}  ` }), question);
});

test('validateAskQuestion rejects invalid payloads with the safe validation error', async (t) => {
  const invalidPayloads = [
    ['missing question', {}],
    ['null question', { question: null }],
    ['numeric question', { question: 42 }],
    ['array question', { question: ['Explain HTTP.'] }],
    ['empty question', { question: '' }],
    ['whitespace-only question', { question: ' \n\t ' }],
    ['over-length question', { question: 'a'.repeat(QUESTION_MAX_LENGTH + 1) }],
    ['null body', null],
    ['array body', []],
  ];

  for (const [name, payload] of invalidPayloads) {
    await t.test(name, () => {
      assert.throws(
        () => validateAskQuestion(payload),
        (error) => {
          assert.ok(error instanceof AppError);
          assert.equal(error.statusCode, 400);
          assert.equal(error.code, 'VALIDATION_ERROR');
          assert.equal(error.message, 'A valid question is required.');
          return true;
        }
      );
    });
  }
});
