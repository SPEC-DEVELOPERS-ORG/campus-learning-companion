import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import {
  AiAssistantPage,
  SCROLL_BOTTOM_THRESHOLD_PX,
  isNearBottom,
} from '../src/features/ai/pages/AiAssistantPage.jsx';

test('isNearBottom returns true when pinned to or within threshold of the bottom', () => {
  assert.equal(isNearBottom({ scrollTop: 500, scrollHeight: 1000, clientHeight: 500 }), true);
  assert.equal(
    isNearBottom({
      scrollTop: 500 - SCROLL_BOTTOM_THRESHOLD_PX,
      scrollHeight: 1000,
      clientHeight: 500,
    }),
    true
  );
  assert.equal(isNearBottom({ scrollTop: 0, scrollHeight: 300, clientHeight: 500 }), true);
});

test('isNearBottom returns false when scrolled upward past threshold', () => {
  assert.equal(
    isNearBottom({
      scrollTop: 500 - SCROLL_BOTTOM_THRESHOLD_PX - 1,
      scrollHeight: 1000,
      clientHeight: 500,
    }),
    false
  );
  assert.equal(isNearBottom({ scrollTop: 0, scrollHeight: 1200, clientHeight: 500 }), false);
});

test('AiAssistantPage renders welcome state cleanly without scroll errors', () => {
  const html = renderToStaticMarkup(
    createElement(MemoryRouter, null, createElement(AiAssistantPage))
  );

  assert.match(html, /ai-body--welcome/);
  assert.match(html, /Nexora/);
});
