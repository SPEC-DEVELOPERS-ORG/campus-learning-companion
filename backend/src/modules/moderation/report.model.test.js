import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import {
  ensureReportIndexesReady,
  Report,
  REPORT_CATEGORIES,
  REPORT_STATUSES,
  REPORT_TARGET_TYPES,
  RESOLUTION_ACTIONS,
  RESOLUTION_OUTCOMES,
} from './report.model.js';
import {
  ACTIVITY_TARGET_TYPES,
  ActivityLog,
  ensureActivityLogIndexesReady,
} from './activityLog.model.js';
import { ROLES } from '../../shared/constants/roles.js';

const UNIV_ID = new mongoose.Types.ObjectId();
const REPORTER_ID = new mongoose.Types.ObjectId();
const MOD_ID = new mongoose.Types.ObjectId();
const TARGET_ID = new mongoose.Types.ObjectId();

describe('Moderation Mongoose models (Report & ActivityLog)', () => {
  it('defines expected target types, categories, statuses, and resolution enums', () => {
    assert.deepEqual(REPORT_TARGET_TYPES, ['resource', 'suggestion', 'profile']);
    assert.deepEqual(REPORT_CATEGORIES, [
      'inappropriate',
      'copyright',
      'wrong_course',
      'corrupted',
      'duplicate',
      'other',
    ]);
    assert.deepEqual(REPORT_STATUSES, {
      OPEN: 'open',
      RESOLVING: 'resolving',
      RESOLVED: 'resolved',
      DISMISSED: 'dismissed',
    });
    assert.deepEqual(RESOLUTION_OUTCOMES, ['dismiss', 'action_taken']);
    assert.deepEqual(RESOLUTION_ACTIONS, [
      'none',
      'unpublish_resource',
      'hide_suggestion',
      'edit_suggestion',
      'moderate_profile',
    ]);
    assert.deepEqual(ACTIVITY_TARGET_TYPES, [
      'resource',
      'suggestion',
      'profile',
      'request',
      'report',
    ]);
  });

  it('defines queue, target lookup, and open duplicate-report partial unique indexes on Report', () => {
    const indexes = Report.schema.indexes();

    const queueIndex = indexes.find(
      ([fields]) => fields.universityId === 1 && fields.status === 1 && fields.createdAt === 1
    );
    const targetIndex = indexes.find(
      ([fields]) =>
        fields.universityId === 1 &&
        fields.targetType === 1 &&
        fields.targetId === 1 &&
        fields.status === 1
    );
    const dupGuard = indexes.find(
      ([fields]) =>
        fields.universityId === 1 &&
        fields.reporterId === 1 &&
        fields.targetType === 1 &&
        fields.targetId === 1
    );

    assert.ok(queueIndex, 'Expected oldest-first university report queue index');
    assert.ok(targetIndex, 'Expected university-scoped target lookup index');
    assert.ok(dupGuard, 'Expected compound unique partial index on open reports');

    const [, dupOptions] = dupGuard;
    assert.equal(dupOptions.unique, true);
    assert.deepEqual(dupOptions.partialFilterExpression, { status: 'open' });
  });

  it('validates open reports, enforces resolution invariants, and hides internal lock fields in JSON', async () => {
    const openDoc = new Report({
      universityId: UNIV_ID,
      reporterId: REPORTER_ID,
      targetType: 'resource',
      targetId: TARGET_ID,
      category: 'copyright',
      reason: 'Contains full textbook scan without permission',
    });
    await openDoc.validate();
    assert.equal(openDoc.status, 'open');

    const jsonDoc = new Report({
      universityId: UNIV_ID,
      reporterId: REPORTER_ID,
      targetType: 'suggestion',
      targetId: TARGET_ID,
      category: 'inappropriate',
      reason: 'Prompt output is inappropriate for coursework',
      status: 'resolving',
      resolvingBy: MOD_ID,
      resolvingAt: new Date(),
    }).toJSON();

    assert.equal('id' in jsonDoc, true);
    assert.equal('_id' in jsonDoc, false);
    assert.equal('__v' in jsonDoc, false);
    assert.equal('resolvingBy' in jsonDoc, false);
    assert.equal('resolvingAt' in jsonDoc, false);

    const invalidDismissed = new Report({
      universityId: UNIV_ID,
      reporterId: REPORTER_ID,
      targetType: 'resource',
      targetId: TARGET_ID,
      reason: 'Invalid dismissed report with action',
      status: 'dismissed',
      resolvedBy: MOD_ID,
      resolutionAction: 'unpublish_resource',
    });
    await assert.rejects(
      () => invalidDismissed.validate(),
      /Dismissed reports cannot specify a moderation action/
    );

    const invalidResolved = new Report({
      universityId: UNIV_ID,
      reporterId: REPORTER_ID,
      targetType: 'resource',
      targetId: TARGET_ID,
      reason: 'Invalid resolved report without action',
      status: 'resolved',
      resolvedBy: MOD_ID,
      resolutionAction: 'none',
    });
    await assert.rejects(
      () => invalidResolved.validate(),
      /Resolved reports must specify the moderation action/
    );

    const missingResolver = new Report({
      universityId: UNIV_ID,
      reporterId: REPORTER_ID,
      targetType: 'resource',
      targetId: TARGET_ID,
      reason: 'Missing resolver identifier',
      status: 'resolved',
      resolutionAction: 'unpublish_resource',
    });
    await assert.rejects(
      () => missingResolver.validate(),
      /Finalized reports must record resolvedBy/
    );
  });

  it('verifies Report and ActivityLog index readiness cleanly without a live DB', async () => {
    let reportCreateIndexesCalled = false;
    const readyReportModel = {
      async createIndexes() {
        reportCreateIndexesCalled = true;
      },
      collection: {
        async indexes() {
          return [
            { key: { _id: 1 } },
            {
              key: { universityId: 1, reporterId: 1, targetType: 1, targetId: 1 },
              unique: true,
              partialFilterExpression: { status: 'open' },
            },
          ];
        },
      },
    };
    await assert.doesNotReject(() => ensureReportIndexesReady(readyReportModel));
    assert.equal(reportCreateIndexesCalled, true);

    const missingGuardModel = {
      async createIndexes() {},
      collection: {
        async indexes() {
          return [{ key: { _id: 1 } }];
        },
      },
    };
    await assert.rejects(
      () => ensureReportIndexesReady(missingGuardModel),
      /Missing required unique partial index/
    );

    let activityInitCalled = false;
    await assert.doesNotReject(() =>
      ensureActivityLogIndexesReady({
        async init() {
          activityInitCalled = true;
        },
      })
    );
    assert.equal(activityInitCalled, true);
  });

  it('validates ActivityLog schema, indexes, and immutable JSON serialization', async () => {
    const indexes = ActivityLog.schema.indexes();
    assert.ok(indexes.some(([f]) => f.universityId === 1 && f.createdAt === -1));
    assert.ok(
      indexes.some(
        ([f]) =>
          f.universityId === 1 && f.targetType === 1 && f.targetId === 1 && f.createdAt === -1
      )
    );

    const logDoc = new ActivityLog({
      universityId: UNIV_ID,
      actorId: MOD_ID,
      actorRole: ROLES.MODERATOR,
      action: 'unpublish_resource',
      targetType: 'resource',
      targetId: TARGET_ID,
      reason: 'Copyright violation confirmed',
      metadata: { vectorCleanupStatus: 'completed' },
    });
    await logDoc.validate();
    const json = logDoc.toJSON();
    assert.equal('id' in json, true);
    assert.equal('_id' in json, false);
    assert.equal('__v' in json, false);
  });
});
