import test from 'node:test';
import assert from 'node:assert/strict';
import { isAiPath } from '../src/layouts/MainLayout.jsx';

test('AI route matching recognizes lowercase and mixed-case paths', () => {
  assert.equal(isAiPath('/ai'), true);
  assert.equal(isAiPath('/AI'), true);
  assert.equal(isAiPath('/Ai'), true);
  assert.equal(isAiPath('/ai/assistant'), true);
  assert.equal(isAiPath('/'), false);
  assert.equal(isAiPath('/other'), false);
});
