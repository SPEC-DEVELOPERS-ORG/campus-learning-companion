import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  assertNoClientOwnershipFields,
  MAX_MODERATION_PAGE,
  moderationValidation,
  parseModerationRequest,
} from './moderation.validation.js';

const VALID_ID = '675f00000000000000000001';
const VALID_ID_2 = '675f00000000000000000002';

describe('Moderation Zod validation', () => {
  it('validates pending resource queue pagination and bounds page/limit', () => {
    const defaults = parseModerationRequest(moderationValidation.listPending, { query: {} });
    assert.deepEqual(defaults.query, { page: 1, limit: 20 });

    const maxEdge = parseModerationRequest(moderationValidation.listPending, {
      query: { page: String(MAX_MODERATION_PAGE), limit: '100' },
    });
    assert.deepEqual(maxEdge.query, { page: MAX_MODERATION_PAGE, limit: 100 });

    for (const badQuery of [
      { page: '0' },
      { page: String(MAX_MODERATION_PAGE + 1) },
      { limit: '0' },
      { limit: '101' },
      { page: 'abc' },
      { universityId: VALID_ID },
    ]) {
      assert.throws(
        () => parseModerationRequest(moderationValidation.listPending, { query: badQuery }),
        (err) => err.code === 'VALIDATION_ERROR' && err.statusCode === 400
      );
    }
  });

  it('validates resource moderation params and optional bounded reasons', () => {
    const emptyBody = parseModerationRequest(moderationValidation.resourceAction, {
      params: { id: VALID_ID },
      body: { reason: '   ' },
    });
    assert.equal(emptyBody.params.id, VALID_ID);
    assert.equal(emptyBody.body.reason, undefined);

    const withReason = parseModerationRequest(moderationValidation.resourceAction, {
      params: { id: VALID_ID },
      body: { reason: 'Duplicate exam paper already archived' },
    });
    assert.equal(withReason.body.reason, 'Duplicate exam paper already archived');

    for (const badReq of [
      { params: { id: 'not-an-object-id' }, body: {} },
      { params: { id: VALID_ID }, body: { reason: 'no' } },
      { params: { id: VALID_ID }, body: { reason: 'x'.repeat(1001) } },
      { params: { id: VALID_ID }, body: { universityId: VALID_ID_2, reason: 'Cross tenant' } },
      { params: { id: VALID_ID }, body: { actorId: VALID_ID_2 } },
    ]) {
      assert.throws(
        () => parseModerationRequest(moderationValidation.resourceAction, badReq),
        (err) => err.code === 'VALIDATION_ERROR'
      );
    }
  });

  it('validates report creation payloads and rejects client-supplied ownership fields', () => {
    const parsed = parseModerationRequest(moderationValidation.createReport, {
      body: {
        targetType: 'suggestion',
        targetId: VALID_ID,
        reason: 'Contains harmful or off-syllabus instructions',
      },
    });
    assert.equal(parsed.body.category, 'other');
    assert.equal(parsed.body.targetType, 'suggestion');

    for (const badBody of [
      {
        targetType: 'unknown',
        targetId: VALID_ID,
        reason: 'Valid reason string',
      },
      {
        targetType: 'resource',
        targetId: 'bad-id',
        reason: 'Valid reason string',
      },
      {
        targetType: 'resource',
        targetId: VALID_ID,
        reason: 'bad',
      },
      {
        targetType: 'resource',
        targetId: VALID_ID,
        reason: 'Valid reason string',
        universityId: VALID_ID_2,
      },
      {
        targetType: 'resource',
        targetId: VALID_ID,
        reason: 'Valid reason string',
        reporterId: VALID_ID_2,
      },
    ]) {
      assert.throws(
        () => parseModerationRequest(moderationValidation.createReport, { body: badBody }),
        (err) => err.code === 'VALIDATION_ERROR'
      );
    }
  });

  it('validates report listing filters and rejects forged tenant/identity filters', () => {
    const parsed = parseModerationRequest(moderationValidation.listReports, {
      query: { status: 'open', targetType: 'profile', targetId: VALID_ID, page: '2', limit: '50' },
    });
    assert.deepEqual(parsed.query, {
      status: 'open',
      targetType: 'profile',
      targetId: VALID_ID,
      page: 2,
      limit: 50,
    });

    assert.throws(
      () =>
        parseModerationRequest(moderationValidation.listReports, {
          query: { universityId: VALID_ID_2 },
        }),
      (err) => err.code === 'VALIDATION_ERROR'
    );
    assert.throws(
      () =>
        parseModerationRequest(moderationValidation.listReports, {
          query: { targetId: 'invalid' },
        }),
      (err) => err.code === 'VALIDATION_ERROR'
    );
  });

  it('validates resolution outcomes, action pairing, and suggestion edit constraints', () => {
    const dismissed = parseModerationRequest(moderationValidation.resolveReport, {
      params: { id: VALID_ID },
      body: { outcome: 'dismiss', note: 'Reviewed and confirmed legitimate notes' },
    });
    assert.equal(dismissed.body.outcome, 'dismiss');

    const actioned = parseModerationRequest(moderationValidation.resolveReport, {
      params: { id: VALID_ID },
      body: {
        outcome: 'action_taken',
        action: 'edit_suggestion',
        edits: { title: 'Clean Project Title' },
        note: 'Redacted inappropriate phrase',
      },
    });
    assert.equal(actioned.body.action, 'edit_suggestion');
    assert.deepEqual(actioned.body.edits, { title: 'Clean Project Title' });

    for (const badBody of [
      { outcome: 'dismiss', action: 'unpublish_resource' },
      { outcome: 'dismiss', edits: { title: 'Nope' } },
      { outcome: 'action_taken' },
      { outcome: 'action_taken', action: 'none' },
      { outcome: 'action_taken', action: 'unpublish_resource', edits: { title: 'Nope' } },
      { outcome: 'action_taken', action: 'edit_suggestion' },
      { outcome: 'action_taken', action: 'edit_suggestion', edits: {} },
      { outcome: 'action_taken', action: 'unpublish_resource', resolvedBy: VALID_ID_2 },
    ]) {
      assert.throws(
        () =>
          parseModerationRequest(moderationValidation.resolveReport, {
            params: { id: VALID_ID },
            body: badBody,
          }),
        (err) => err.code === 'VALIDATION_ERROR'
      );
    }

    assert.throws(
      () => assertNoClientOwnershipFields({ universityId: VALID_ID }),
      (err) => err.code === 'VALIDATION_ERROR'
    );
  });
});
