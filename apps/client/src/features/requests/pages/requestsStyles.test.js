import { describe, expect, it } from 'vitest';
import css from './requests.css?raw';

function ruleBody(selector) {
  const lines = css.split('\n');
  const start = lines.findIndex((line) => line.trim() === `${selector} {`);
  if (start === -1) return '';
  const end = lines.findIndex((line, index) => index > start && line.trim() === '}');
  return lines.slice(start + 1, end).join('\n');
}

describe('requests.css long-text wrapping', () => {
  it.each([
    '.request-card-title',
    '.request-card-excerpt',
    '.detail-title',
    '.detail-description',
    '.similar-item-title',
  ])('wraps long unbroken text in %s', (selector) => {
    expect(ruleBody(selector)).toMatch(/overflow-wrap:\s*anywhere;/);
  });

  it('keeps the excerpt line clamp while wrapping', () => {
    const body = ruleBody('.request-card-excerpt');
    expect(body).toMatch(/-webkit-line-clamp:\s*3;/);
    expect(body).toMatch(/overflow-wrap:\s*anywhere;/);
  });
});
