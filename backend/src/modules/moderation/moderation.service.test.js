import { Readable } from 'node:stream';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { createModerationService } from './moderation.service.js';
import { createLibraryService } from '../library/library.service.js';
import { ROLES } from '../../shared/constants/roles.js';

const UNIV_A = '675f00000000000000000001';
const UNIV_B = '675f00000000000000000002';
const COURSE_A1 = '675f00000000000000000011';
const STUDENT_A1 = '675f00000000000000000021';
const STUDENT_A2 = '675f00000000000000000022';
const MOD_A1 = '675f00000000000000000023';
const MOD_A2 = '675f00000000000000000024';
const ADMIN_A = '675f00000000000000000025';
const MOD_B = '675f00000000000000000026';
const STUDENT_B = '675f00000000000000000027';

function compareValues(a, b) {
  const av = a instanceof Date ? a.getTime() : String(a);
  const bv = b instanceof Date ? b.getTime() : String(b);
  if (av < bv) return -1;
  if (av > bv) return 1;
  return 0;
}

function matchesFilter(doc, filter = {}) {
  return Object.entries(filter).every(([key, value]) => {
    if (key === '$or') {
      return value.some((clause) => matchesFilter(doc, clause));
    }
    if (value instanceof RegExp) {
      return value.test(String(doc[key] || ''));
    }
    if (
      value &&
      typeof value === 'object' &&
      !(value instanceof Date) &&
      !(value instanceof mongoose.Types.ObjectId) &&
      !Array.isArray(value)
    ) {
      const keys = Object.keys(value);
      if (keys.some((k) => k.startsWith('$'))) {
        if ('$in' in value && !value.$in.includes(doc[key])) {
          return false;
        }
        if ('$lte' in value) {
          const actual = doc[key] instanceof Date ? doc[key].getTime() : Number(doc[key]);
          const bound = value.$lte instanceof Date ? value.$lte.getTime() : Number(value.$lte);
          if (!(actual <= bound)) {
            return false;
          }
        }
        return true;
      }
    }
    return String(doc[key]) === String(value);
  });
}

function createMemoryReportModel() {
  const docs = [];

  function wrapDoc(raw) {
    return {
      ...raw,
      toObject() {
        const copy = { ...this };
        delete copy.toObject;
        return copy;
      },
    };
  }

  return {
    docs,
    async create(input) {
      // Simulate unique partial compound index `{ universityId, reporterId, targetType, targetId }` for `status: 'open'`.
      if (
        input.status === 'open' &&
        docs.some(
          (d) =>
            d.status === 'open' &&
            String(d.universityId) === String(input.universityId) &&
            String(d.reporterId) === String(input.reporterId) &&
            d.targetType === input.targetType &&
            String(d.targetId) === String(input.targetId)
        )
      ) {
        const dup = new Error('Duplicate open report');
        dup.code = 11000;
        throw dup;
      }

      const now = new Date(Date.now() + docs.length);
      const record = {
        _id: new mongoose.Types.ObjectId(),
        ...input,
        createdAt: now,
        updatedAt: now,
      };
      docs.push(record);
      return wrapDoc(record);
    },

    async findOne(filter) {
      const match = docs.find((d) => matchesFilter(d, filter));
      return match ? wrapDoc(match) : null;
    },

    async findOneAndUpdate(filter, update) {
      const idx = docs.findIndex((d) => matchesFilter(d, filter));
      if (idx < 0) {
        return null;
      }
      const next = { ...docs[idx], updatedAt: new Date() };
      const patch = update?.$set ? update.$set : !update?.$unset ? update : null;
      if (patch) {
        Object.assign(next, patch);
      }
      if (update?.$unset) {
        for (const field of Object.keys(update.$unset)) {
          delete next[field];
        }
      }
      docs[idx] = next;
      return wrapDoc(docs[idx]);
    },

    find(filter) {
      let matched = docs.filter((d) => matchesFilter(d, filter));
      const chain = {
        sort(sortSpec) {
          const entries = Object.entries(sortSpec);
          matched = [...matched].sort((a, b) => {
            for (const [field, dir] of entries) {
              const cmp = compareValues(a[field], b[field]);
              if (cmp !== 0) {
                return cmp * dir;
              }
            }
            return 0;
          });
          return chain;
        },
        skip(offset) {
          matched = matched.slice(offset);
          return chain;
        },
        limit(count) {
          matched = matched.slice(0, count);
          return Promise.resolve(matched.map(wrapDoc));
        },
        then(onFulfilled, onRejected) {
          return Promise.resolve(matched.map(wrapDoc)).then(onFulfilled, onRejected);
        },
      };
      return chain;
    },

    async countDocuments(filter) {
      return docs.filter((d) => matchesFilter(d, filter)).length;
    },
  };
}

function createMemoryActivityLogModel() {
  const docs = [];

  return {
    docs,
    async create(input) {
      const record = {
        _id: new mongoose.Types.ObjectId(),
        ...input,
        createdAt: new Date(Date.now() + docs.length),
      };
      docs.push(record);
      return record;
    },
    find(filter) {
      let matched = docs.filter((d) => matchesFilter(d, filter));
      const chain = {
        sort(sortSpec) {
          const entries = Object.entries(sortSpec);
          matched = [...matched].sort((a, b) => {
            for (const [field, dir] of entries) {
              const cmp = compareValues(a[field], b[field]);
              if (cmp !== 0) {
                return cmp * dir;
              }
            }
            return 0;
          });
          return chain;
        },
        skip(offset) {
          matched = matched.slice(offset);
          return chain;
        },
        limit(count) {
          return Promise.resolve(matched.slice(0, count));
        },
      };
      return chain;
    },
    async countDocuments(filter) {
      return docs.filter((d) => matchesFilter(d, filter)).length;
    },
  };
}

function createMemoryResourceModel() {
  const docs = [];
  function wrapDoc(raw) {
    return {
      ...raw,
      toObject() {
        const copy = { ...this };
        delete copy.toObject;
        return copy;
      },
    };
  }
  return {
    docs,
    async create(input) {
      if (
        input.fileHash &&
        docs.some(
          (d) =>
            String(d.universityId) === String(input.universityId) && d.fileHash === input.fileHash
        )
      ) {
        const err = new Error('Duplicate fileHash');
        err.code = 11000;
        throw err;
      }
      const now = new Date(Date.now() + docs.length);
      const record = {
        _id: new mongoose.Types.ObjectId(),
        ...input,
        createdAt: now,
        updatedAt: now,
      };
      docs.push(record);
      return wrapDoc(record);
    },
    async findOne(filter) {
      const m = docs.find((d) => matchesFilter(d, filter));
      return m ? wrapDoc(m) : null;
    },
    async findOneAndUpdate(filter, update) {
      const idx = docs.findIndex((d) => matchesFilter(d, filter));
      if (idx < 0) return null;
      const next = { ...docs[idx], updatedAt: new Date() };
      const patch = update?.$set ? update.$set : !update?.$unset ? update : null;
      if (patch) Object.assign(next, patch);
      if (update?.$unset) {
        for (const f of Object.keys(update.$unset)) delete next[f];
      }
      docs[idx] = next;
      return wrapDoc(docs[idx]);
    },
    find(filter) {
      let matched = docs.filter((d) => matchesFilter(d, filter));
      const chain = {
        sort(spec) {
          const entries = Object.entries(spec);
          matched = [...matched].sort((a, b) => {
            for (const [f, dir] of entries) {
              const cmp = compareValues(a[f], b[f]);
              if (cmp !== 0) return cmp * dir;
            }
            return 0;
          });
          return chain;
        },
        skip(n) {
          matched = matched.slice(n);
          return chain;
        },
        limit(n) {
          return Promise.resolve(matched.slice(0, n).map(wrapDoc));
        },
        then(onFulfilled, onRejected) {
          return Promise.resolve(matched.map(wrapDoc)).then(onFulfilled, onRejected);
        },
      };
      return chain;
    },
    async countDocuments(filter) {
      return docs.filter((d) => matchesFilter(d, filter)).length;
    },
    async deleteOne(filter) {
      const idx = docs.findIndex((d) => matchesFilter(d, filter));
      if (idx >= 0) docs.splice(idx, 1);
      return { deletedCount: idx >= 0 ? 1 : 0 };
    },
  };
}

function createMemoryStorage() {
  const files = new Map();
  return {
    files,
    seedFile(id, content = '%PDF-1.7\nsample') {
      files.set(String(id), { buffer: Buffer.from(content), mimeType: 'application/pdf' });
    },
    async openDownloadStream(id) {
      const entry = files.get(String(id));
      return { stream: Readable.from([entry.buffer]), fileDoc: { metadata: entry } };
    },
    async deleteFile(id) {
      return { deleted: files.delete(String(id)) };
    },
  };
}

function makeIntegratedHarness({ aiUnpublishHook } = {}) {
  const Report = createMemoryReportModel();
  const ActivityLog = createMemoryActivityLogModel();
  const Resource = createMemoryResourceModel();
  const storageAdapter = createMemoryStorage();

  const libService = createLibraryService({
    Resource,
    storageAdapter,
    hooks: {
      async verifyCourse({ courseId, universityId }) {
        return { _id: courseId, universityId };
      },
      ...(aiUnpublishHook ? { onResourceUnpublished: aiUnpublishHook } : {}),
    },
  });

  const modService = createModerationService({
    Report,
    ActivityLog,
    hooks: {
      listPendingResources: ({ universityId, page, limit }) =>
        libService.listPendingResourcesForModeration({ universityId, page, limit }),
      approveResource: ({ resourceId, universityId, actor }) =>
        libService.approveResourceForModeration({ resourceId, universityId, actor }),
      rejectResource: ({ resourceId, universityId }) =>
        libService.rejectResourceForModeration({ resourceId, universityId }),
      unpublishResource: ({ resourceId, universityId, actor, reason }) =>
        libService.unpublishResourceForModeration({ resourceId, universityId, actor, reason }),
      verifyReportTarget: ({ targetType, targetId, universityId, reporterId }) => {
        if (targetType === 'resource') {
          return libService.getResourceById({
            resourceId: targetId,
            actor: { userId: reporterId, universityId, role: ROLES.STUDENT, emailVerified: true },
          });
        }
        throw Object.assign(new Error(`Missing hook for ${targetType}`), {
          statusCode: 503,
          code: 'INTEGRATION_NOT_READY',
        });
      },
    },
  });

  libService.registerHooks({
    reportResource: (payload) => modService.createReport(payload),
  });

  return { Report, ActivityLog, Resource, storageAdapter, libService, modService };
}

describe('Moderation service core rules, isolation, and concurrency', () => {
  it('enforces fail-closed moderator authentication, email verification, and role-only access', async () => {
    const { modService } = makeIntegratedHarness();

    for (const badActor of [
      undefined,
      null,
      { userId: 'bad-id', universityId: UNIV_A, role: ROLES.MODERATOR },
      { userId: MOD_A1, universityId: 'bad-univ', role: ROLES.MODERATOR },
    ]) {
      assert.throws(
        () => modService.assertModeratorContext(badActor),
        (err) => err.statusCode === 401 && err.code === 'AUTHENTICATION_REQUIRED'
      );
      await assert.rejects(
        () => modService.listPendingResources({ actor: badActor }),
        (err) => err.statusCode === 401
      );
    }

    assert.throws(
      () =>
        modService.assertModeratorContext({
          userId: MOD_A1,
          universityId: UNIV_A,
          role: ROLES.MODERATOR,
          emailVerified: false,
        }),
      (err) => err.statusCode === 403 && err.code === 'EMAIL_NOT_VERIFIED'
    );

    // Neither Students nor Admins may perform Moderation actions for MVP.
    for (const forbiddenRole of [ROLES.STUDENT, ROLES.ADMIN, 'unknown']) {
      assert.throws(
        () =>
          modService.assertModeratorContext({
            userId: ADMIN_A,
            universityId: UNIV_A,
            role: forbiddenRole,
            emailVerified: true,
          }),
        (err) => err.statusCode === 403 && err.code === 'FORBIDDEN'
      );
    }
  });

  it('delegates pending queue, approve, reject, and unpublish actions to Library with audit logging', async () => {
    const { ActivityLog, Resource, storageAdapter, libService, modService } =
      makeIntegratedHarness();

    const g1 = new mongoose.Types.ObjectId();
    const g2 = new mongoose.Types.ObjectId();
    storageAdapter.seedFile(g1);
    storageAdapter.seedFile(g2);

    const pending1 = await libService.createResource({
      payload: { courseId: COURSE_A1, type: 'notes', title: 'Approve Target' },
      file: {
        gridFsId: g1,
        fileHash: 'a'.repeat(64),
        filename: 'approve.pdf',
        mimeType: 'application/pdf',
        size: 16,
      },
      actor: { userId: STUDENT_A1, universityId: UNIV_A, role: ROLES.STUDENT },
    });
    const pending2 = await libService.createResource({
      payload: { courseId: COURSE_A1, type: 'notes', title: 'Reject Target' },
      file: {
        gridFsId: g2,
        fileHash: 'b'.repeat(64),
        filename: 'reject.pdf',
        mimeType: 'application/pdf',
        size: 16,
      },
      actor: { userId: STUDENT_A1, universityId: UNIV_A, role: ROLES.STUDENT },
    });

    const modActor = {
      userId: MOD_A1,
      universityId: UNIV_A,
      role: ROLES.MODERATOR,
      emailVerified: true,
    };

    const queue = await modService.listPendingResources({
      query: { page: 1, limit: 10 },
      actor: modActor,
    });
    assert.equal(queue.items.length, 2);
    assert.equal(queue.items[0].id, pending1.id);

    const approved = await modService.approveResource({
      resourceId: pending1.id,
      payload: { reason: 'Verified course syllabus match' },
      actor: modActor,
    });
    assert.equal(approved.status, 'approved');

    const rejected = await modService.rejectResource({
      resourceId: pending2.id,
      payload: { reason: 'Spam upload' },
      actor: modActor,
    });
    assert.equal(rejected.deleted, true);
    assert.equal(storageAdapter.files.has(String(g2)), false);
    assert.equal(
      Resource.docs.some((d) => String(d._id) === pending2.id),
      false
    );

    // Unpublish preserves Library's vectorCleanupStatus (`pending_hook` when AI hook unconfigured).
    const unpublishedPendingHook = await modService.unpublishResource({
      resourceId: pending1.id,
      payload: { reason: 'Outdated curriculum notes' },
      actor: modActor,
    });
    assert.equal(unpublishedPendingHook.status, 'unpublished');
    assert.equal(unpublishedPendingHook.vectorCleanupStatus, 'pending_hook');

    // Audit log recorded all three actions in caller university.
    const logs = await modService.listActivityLogs({ actor: modActor });
    assert.equal(logs.items.length, 3);
    assert.deepEqual(
      logs.items.map((l) => l.action),
      ['unpublish_resource', 'reject_resource', 'approve_resource']
    );
    assert.equal(ActivityLog.docs[2].metadata.vectorCleanupStatus, 'pending_hook');
  });

  it('does not revert or fail completed Library operations if ActivityLog persistence fails', async () => {
    const { ActivityLog, Resource, storageAdapter, libService, modService } =
      makeIntegratedHarness();

    const g1 = new mongoose.Types.ObjectId();
    storageAdapter.seedFile(g1);
    const pending = await libService.createResource({
      payload: { courseId: COURSE_A1, type: 'notes', title: 'Audit Resilient Note' },
      file: {
        gridFsId: g1,
        fileHash: 'c'.repeat(64),
        filename: 'audit.pdf',
        mimeType: 'application/pdf',
        size: 16,
      },
      actor: { userId: STUDENT_A1, universityId: UNIV_A, role: ROLES.STUDENT },
    });

    const modActor = { userId: MOD_A1, universityId: UNIV_A, role: ROLES.MODERATOR };

    for (const failureValue of [new Error('Audit write failure'), null, 'string failure']) {
      ActivityLog.create = async () => Promise.reject(failureValue);
      await assert.doesNotReject(() =>
        modService.approveResource({ resourceId: pending.id, actor: modActor })
      );
      const doc = Resource.docs.find((d) => String(d._id) === pending.id);
      assert.equal(doc.status, 'approved');
      // Reset to pending to exercise other error shapes cleanly.
      doc.status = 'pending';
    }

    await assert.doesNotReject(() =>
      modService.rejectResource({
        resourceId: pending.id,
        payload: { reason: 'Audit should not reverse rejection' },
        actor: modActor,
      })
    );
    assert.equal(storageAdapter.files.has(String(g1)), false);
  });

  it('enforces cross-university isolation across resources, queues, reports, and resolutions', async () => {
    const { storageAdapter, libService, modService } = makeIntegratedHarness();

    const gA = new mongoose.Types.ObjectId();
    storageAdapter.seedFile(gA);
    const resA = await libService.createResource({
      payload: { courseId: COURSE_A1, type: 'notes', title: 'Univ A Pending' },
      file: {
        gridFsId: gA,
        fileHash: 'd'.repeat(64),
        filename: 'a.pdf',
        mimeType: 'application/pdf',
        size: 16,
      },
      actor: { userId: STUDENT_A1, universityId: UNIV_A, role: ROLES.STUDENT },
    });

    const gAApp = new mongoose.Types.ObjectId();
    storageAdapter.seedFile(gAApp);
    const approvedA = await libService.createResource({
      payload: { courseId: COURSE_A1, type: 'notes', title: 'Univ A Approved' },
      file: {
        gridFsId: gAApp,
        fileHash: 'e'.repeat(64),
        filename: 'a-app.pdf',
        mimeType: 'application/pdf',
        size: 16,
      },
      actor: { userId: MOD_A1, universityId: UNIV_A, role: ROLES.MODERATOR },
    });

    const reportA = await libService.reportResource({
      resourceId: approvedA.id,
      payload: { reason: 'Wrong course tag in Univ A', category: 'wrong_course' },
      actor: { userId: STUDENT_A1, universityId: UNIV_A, role: ROLES.STUDENT },
    });

    const modB = { userId: MOD_B, universityId: UNIV_B, role: ROLES.MODERATOR };

    assert.equal((await modService.listPendingResources({ actor: modB })).items.length, 0);
    assert.equal((await modService.listReports({ actor: modB })).items.length, 0);
    assert.equal((await modService.listActivityLogs({ actor: modB })).items.length, 0);

    await assert.rejects(
      () => modService.approveResource({ resourceId: resA.id, actor: modB }),
      (err) => err.statusCode === 404
    );
    await assert.rejects(
      () => modService.rejectResource({ resourceId: resA.id, actor: modB }),
      (err) => err.statusCode === 404
    );
    assert.equal(storageAdapter.files.has(String(gA)), true);

    await assert.rejects(
      () => modService.unpublishResource({ resourceId: approvedA.id, actor: modB }),
      (err) => err.statusCode === 404
    );
    await assert.rejects(
      () =>
        modService.resolveReport({
          reportId: reportA.id,
          payload: { outcome: 'dismiss', note: 'Cross-university attempt' },
          actor: modB,
        }),
      (err) => err.statusCode === 404 && err.code === 'REPORT_NOT_FOUND'
    );

    // Cross-university reporting against University A target fails cleanly.
    await assert.rejects(
      () =>
        modService.createReport({
          targetType: 'resource',
          targetId: approvedA.id,
          reason: 'Cross-tenant reporter probe',
          category: 'other',
          actor: { userId: STUDENT_B, universityId: UNIV_B, role: ROLES.STUDENT },
        }),
      (err) => err.statusCode === 404
    );

    // Client-supplied universityId overrides in payloads/queries are rejected.
    await assert.rejects(
      () =>
        modService.listReports({
          query: { universityId: UNIV_B },
          actor: { userId: MOD_A1, universityId: UNIV_A, role: ROLES.MODERATOR },
        }),
      (err) => err.code === 'VALIDATION_ERROR'
    );
    await assert.rejects(
      () =>
        modService.createReport({
          universityId: UNIV_B,
          reporterId: STUDENT_A1,
          targetType: 'resource',
          targetId: approvedA.id,
          reason: 'Spoofed university attempt',
          actor: { userId: STUDENT_A1, universityId: UNIV_A, role: ROLES.STUDENT },
        }),
      (err) => err.statusCode === 403
    );
  });

  it('prevents duplicate open reports while allowing distinct reporters and post-close re-reports', async () => {
    const { storageAdapter, libService, modService } = makeIntegratedHarness();

    const g1 = new mongoose.Types.ObjectId();
    storageAdapter.seedFile(g1);
    const approved = await libService.createResource({
      payload: { courseId: COURSE_A1, type: 'notes', title: 'Reportable Resource' },
      file: {
        gridFsId: g1,
        fileHash: 'f'.repeat(64),
        filename: 'reportable.pdf',
        mimeType: 'application/pdf',
        size: 16,
      },
      actor: { userId: MOD_A1, universityId: UNIV_A, role: ROLES.MODERATOR },
    });

    // Sequential and concurrent duplicate open reports from STUDENT_A1 fail with DUPLICATE_OPEN_REPORT.
    const dupRace = await Promise.allSettled([
      libService.reportResource({
        resourceId: approved.id,
        payload: { reason: 'First open report from student 1', category: 'other' },
        actor: { userId: STUDENT_A1, universityId: UNIV_A, role: ROLES.STUDENT },
      }),
      libService.reportResource({
        resourceId: approved.id,
        payload: { reason: 'Second concurrent duplicate report', category: 'other' },
        actor: { userId: STUDENT_A1, universityId: UNIV_A, role: ROLES.STUDENT },
      }),
    ]);

    assert.equal(dupRace[0].status, 'fulfilled');
    assert.equal(dupRace[1].status, 'rejected');
    assert.equal(dupRace[1].reason.code, 'DUPLICATE_OPEN_REPORT');

    // A second student CAN open a report on the same resource.
    const secondReporterReport = await libService.reportResource({
      resourceId: approved.id,
      payload: { reason: 'Corrupted pages reported by student 2', category: 'corrupted' },
      actor: { userId: STUDENT_A2, universityId: UNIV_A, role: ROLES.STUDENT },
    });

    const queue = await modService.listReports({
      query: { status: 'open' },
      actor: { userId: MOD_A1, universityId: UNIV_A, role: ROLES.MODERATOR },
    });
    assert.equal(queue.items.length, 2);
    assert.equal(queue.items[0].id, dupRace[0].value.id);
    assert.equal(queue.items[1].id, secondReporterReport.id);

    // Dismissing STUDENT_A1's report leaves STUDENT_A2's report open AND lets STUDENT_A1 re-report later.
    await modService.resolveReport({
      reportId: dupRace[0].value.id,
      payload: { outcome: 'dismiss', note: 'False alarm' },
      actor: { userId: MOD_A1, universityId: UNIV_A, role: ROLES.MODERATOR },
    });

    const remainingOpen = await modService.listReports({
      query: { status: 'open' },
      actor: { userId: MOD_A1, universityId: UNIV_A, role: ROLES.MODERATOR },
    });
    assert.equal(remainingOpen.items.length, 1);
    assert.equal(remainingOpen.items[0].id, secondReporterReport.id);

    await assert.doesNotReject(() =>
      libService.reportResource({
        resourceId: approved.id,
        payload: { reason: 'New issue found after previous dismiss', category: 'copyright' },
        actor: { userId: STUDENT_A1, universityId: UNIV_A, role: ROLES.STUDENT },
      })
    );
  });

  it('enforces single-winner concurrent report resolution and retry-safe action failure recovery', async () => {
    let vectorFail = true;
    let vectorCalls = 0;
    const { Report, storageAdapter, libService, modService } = makeIntegratedHarness({
      async aiUnpublishHook() {
        vectorCalls += 1;
        if (vectorFail) {
          throw new Error('Vector DB temporarily unreachable');
        }
      },
    });

    const g1 = new mongoose.Types.ObjectId();
    storageAdapter.seedFile(g1);
    const approved = await libService.createResource({
      payload: { courseId: COURSE_A1, type: 'notes', title: 'Concurrent Resolution Target' },
      file: {
        gridFsId: g1,
        fileHash: '1'.repeat(64),
        filename: 'concurrent.pdf',
        mimeType: 'application/pdf',
        size: 16,
      },
      actor: { userId: MOD_A1, universityId: UNIV_A, role: ROLES.MODERATOR },
    });

    const report = await libService.reportResource({
      resourceId: approved.id,
      payload: { reason: 'Policy violation needing unpublish', category: 'inappropriate' },
      actor: { userId: STUDENT_A1, universityId: UNIV_A, role: ROLES.STUDENT },
    });

    // Simulate slow concurrent claim so both moderators enter resolveReport simultaneously.
    const origFindOneAndUpdate = Report.findOneAndUpdate.bind(Report);
    Report.findOneAndUpdate = async (filter, update) => {
      await Promise.resolve();
      return origFindOneAndUpdate(filter, update);
    };

    const mod1 = { userId: MOD_A1, universityId: UNIV_A, role: ROLES.MODERATOR };
    const mod2 = { userId: MOD_A2, universityId: UNIV_A, role: ROLES.MODERATOR };

    const race = await Promise.allSettled([
      modService.resolveReport({
        reportId: report.id,
        payload: { outcome: 'dismiss', note: 'Mod 1 dismisses' },
        actor: mod1,
      }),
      modService.resolveReport({
        reportId: report.id,
        payload: {
          outcome: 'action_taken',
          action: 'unpublish_resource',
          note: 'Mod 2 unpublishes',
        },
        actor: mod2,
      }),
    ]);

    assert.equal(race.filter((r) => r.status === 'fulfilled').length, 1);
    assert.equal(race.filter((r) => r.status === 'rejected').length, 1);
    assert.equal(race[1].reason.code, 'REPORT_ALREADY_RESOLVED');
    assert.equal(vectorCalls, 0);

    // Retry-safe failure recovery on action_taken when downstream unpublish cleanup throws.
    const report2 = await libService.reportResource({
      resourceId: approved.id,
      payload: { reason: 'Retryable resolution report', category: 'copyright' },
      actor: { userId: STUDENT_A2, universityId: UNIV_A, role: ROLES.STUDENT },
    });

    await assert.rejects(
      () =>
        modService.resolveReport({
          reportId: report2.id,
          payload: { outcome: 'action_taken', action: 'unpublish_resource', note: 'Remove now' },
          actor: mod1,
        }),
      /Vector DB temporarily unreachable/
    );

    // Report MUST still be `open` (not `resolved`) so moderator can safely retry.
    const afterFail = await Report.findOne({ _id: report2.id, universityId: UNIV_A });
    assert.equal(afterFail.status, 'open');
    assert.equal(afterFail.resolvedBy, undefined);

    // Concurrent attempt while resolving stays blocked with REPORT_RESOLUTION_IN_PROGRESS.
    vectorFail = false;
    let releaseHookGate;
    libService.registerHooks({
      async onResourceUnpublished() {
        await new Promise((resolve) => {
          releaseHookGate = resolve;
        });
      },
    });

    const inFlightPromise = modService.resolveReport({
      reportId: report2.id,
      payload: { outcome: 'action_taken', action: 'unpublish_resource', note: 'Retry resolves' },
      actor: mod1,
    });
    // Yield until claim is acquired and hook is awaiting.
    await new Promise((resolve) => setTimeout(resolve, 10));

    await assert.rejects(
      () =>
        modService.resolveReport({
          reportId: report2.id,
          payload: { outcome: 'dismiss', note: 'Mid-flight contender' },
          actor: mod2,
        }),
      (err) => err.code === 'REPORT_RESOLUTION_IN_PROGRESS'
    );

    releaseHookGate();
    const resolved = await inFlightPromise;
    assert.equal(resolved.status, 'resolved');
    assert.equal(resolved.resolutionAction, 'unpublish_resource');
    assert.equal(resolved.targetResult.status, 'unpublished');
    assert.equal(resolved.targetResult.vectorCleanupStatus, 'completed');
  });

  it('fails closed on unconfigured external BuildLab/Profile hooks and supports registerHooks integration', async () => {
    const Report = createMemoryReportModel();
    const ActivityLog = createMemoryActivityLogModel();
    const modService = createModerationService({ Report, ActivityLog });
    const suggestionId = new mongoose.Types.ObjectId().toString();
    const modActor = { userId: MOD_A1, universityId: UNIV_A, role: ROLES.MODERATOR };
    const studentActor = { userId: STUDENT_A1, universityId: UNIV_A, role: ROLES.STUDENT };

    // 1. Suggestion report fails closed with 503 when BuildLab hook is unconfigured.
    await assert.rejects(
      () =>
        modService.createReport({
          targetType: 'suggestion',
          targetId: suggestionId,
          reason: 'Inappropriate BuildLab project idea',
          actor: studentActor,
        }),
      (err) => err.statusCode === 503 && err.code === 'INTEGRATION_NOT_READY'
    );

    // 2. Non-function hook registrations are rejected.
    assert.throws(() => modService.registerHooks({ moderateSuggestion: 'not-a-fn' }), TypeError);

    // 3. Register BuildLab target verification, keep moderation action unconfigured -> fail-closed resolution retry-safe.
    modService.registerHooks({
      async verifySuggestion({ targetId, universityId }) {
        return { id: targetId, universityId };
      },
    });

    const createdSuggestionReport = await modService.createReport({
      targetType: 'suggestion',
      targetId: suggestionId,
      reason: 'Harmful project content needs moderator hide',
      actor: studentActor,
    });

    await assert.rejects(
      () =>
        modService.resolveReport({
          reportId: createdSuggestionReport.id,
          payload: {
            outcome: 'action_taken',
            action: 'hide_suggestion',
            note: 'Hide from BuildLab',
          },
          actor: modActor,
        }),
      (err) => err.statusCode === 503 && err.code === 'INTEGRATION_NOT_READY'
    );
    assert.equal((await Report.findOne({ _id: createdSuggestionReport.id })).status, 'open');

    // 4. Register BuildLab moderation hook -> retry succeeds and resolves report.
    const moderatedActions = [];
    modService.registerHooks({
      async moderateSuggestion(args) {
        moderatedActions.push(args);
        return { hidden: true, suggestionId: args.suggestionId };
      },
    });

    const resolved = await modService.resolveReport({
      reportId: createdSuggestionReport.id,
      payload: {
        outcome: 'action_taken',
        action: 'hide_suggestion',
        note: 'Hidden after BuildLab integration',
      },
      actor: modActor,
    });
    assert.equal(resolved.status, 'resolved');
    assert.equal(resolved.targetResult.hidden, true);
    assert.equal(moderatedActions.length, 1);
  });

  it('reclaims stale resolving locks after resolvingLockTtlMs so crashed resolutions remain retryable', async () => {
    const Report = createMemoryReportModel();
    const ActivityLog = createMemoryActivityLogModel();
    const modService = createModerationService({
      Report,
      ActivityLog,
      resolvingLockTtlMs: 20,
      hooks: {
        async verifyReportTarget({ targetId, universityId }) {
          return { id: targetId, universityId };
        },
        async executeTargetAction({ targetId, action }) {
          return { targetId, action, applied: true };
        },
      },
    });

    const report = await modService.createReport({
      universityId: UNIV_A,
      reporterId: STUDENT_A1,
      targetType: 'profile',
      targetId: STUDENT_A2,
      reason: 'Abusive display bio on public profile',
    });

    // Simulate abandoned mid-flight resolving lock older than resolvingLockTtlMs.
    await Report.findOneAndUpdate(
      { _id: report.id, universityId: UNIV_A },
      {
        $set: {
          status: 'resolving',
          resolvingBy: MOD_A1,
          resolvingAt: new Date(Date.now() - 1000),
        },
      }
    );

    const recovered = await modService.resolveReport({
      reportId: report.id,
      payload: {
        outcome: 'action_taken',
        action: 'moderate_profile',
        note: 'Recovered abandoned resolution lock',
      },
      actor: { userId: MOD_A2, universityId: UNIV_A, role: ROLES.MODERATOR },
    });
    assert.equal(recovered.status, 'resolved');
    assert.equal(recovered.resolvedBy, MOD_A2);
    assert.equal(recovered.targetResult.applied, true);
  });
});
