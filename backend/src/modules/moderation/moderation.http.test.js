import { Readable } from 'node:stream';
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import mongoose from 'mongoose';
import { createModerationRouter, ensureModeratorContext } from './moderation.routes.js';
import { createModerationService } from './moderation.service.js';
import { createLibraryRouter } from '../library/library.routes.js';
import { createLibraryService } from '../library/library.service.js';
import { createStorageAdapter } from '../library/storage.adapter.js';
import { errorHandler } from '../../shared/errors/errorHandler.js';
import { ROLES } from '../../shared/constants/roles.js';

const UNIV_A = '675f00000000000000000001';
const UNIV_B = '675f00000000000000000002';
const COURSE_A = '675f00000000000000000011';
const STUDENT_A = '675f00000000000000000021';
const STUDENT_A2 = '675f00000000000000000022';
const MOD_A = '675f00000000000000000023';
const MOD_A2 = '675f00000000000000000024';
const ADMIN_A = '675f00000000000000000025';
const MOD_B = '675f00000000000000000026';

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
        if ('$in' in value && !value.$in.includes(doc[key])) return false;
        if ('$lte' in value) {
          const actual = doc[key] instanceof Date ? doc[key].getTime() : Number(doc[key]);
          const bound = value.$lte instanceof Date ? value.$lte.getTime() : Number(value.$lte);
          if (!(actual <= bound)) return false;
        }
        return true;
      }
    }
    return String(doc[key]) === String(value);
  });
}

function createMemoryModel({ uniqueOpenReports = false, uniqueFileHash = false } = {}) {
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
        uniqueOpenReports &&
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
        const err = new Error('Duplicate open report');
        err.code = 11000;
        throw err;
      }
      if (
        uniqueFileHash &&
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

function createInMemoryStorageAdapter() {
  const files = new Map();
  return {
    files,
    seedFile(id, content = '%PDF-1.7\nModeration test PDF') {
      files.set(String(id), {
        buffer: Buffer.from(content),
        mimeType: 'application/pdf',
        filename: 'sample.pdf',
      });
    },
    async openDownloadStream(id) {
      const entry = files.get(String(id));
      return {
        stream: Readable.from([entry.buffer]),
        fileDoc: { filename: entry.filename, metadata: { mimeType: entry.mimeType } },
      };
    },
    async deleteFile(id) {
      return { deleted: files.delete(String(id)) };
    },
  };
}

function testAuthFromHeaders(req, _res, next) {
  const userId = req.headers['x-test-user-id'];
  const universityId = req.headers['x-test-university-id'];
  const role = req.headers['x-test-role'];
  const emailVerified = req.headers['x-test-email-verified'];

  if (
    userId !== undefined ||
    universityId !== undefined ||
    role !== undefined ||
    emailVerified !== undefined
  ) {
    req.user = {
      ...(userId !== undefined ? { userId: String(userId) } : {}),
      ...(universityId !== undefined ? { universityId: String(universityId) } : {}),
      ...(role !== undefined ? { role: String(role) } : {}),
      ...(emailVerified !== undefined ? { emailVerified: emailVerified === 'true' } : {}),
    };
  }
  next();
}

function modHeaders(overrides = {}) {
  return {
    'content-type': 'application/json',
    'x-test-user-id': MOD_A,
    'x-test-university-id': UNIV_A,
    'x-test-role': ROLES.MODERATOR,
    'x-test-email-verified': 'true',
    ...overrides,
  };
}

describe('Moderation HTTP routes', () => {
  let server;
  let modUrl;
  let libUrl;
  let libService;
  let modService;
  let ReportModel;
  let ResourceModel;
  let storageAdapter;
  let serviceCallCountOnInvalidId = 0;

  let unpublishShouldFail = false;
  let delayResolveUpdate = false;

  before(async () => {
    ReportModel = createMemoryModel({ uniqueOpenReports: true });
    const ActivityLogModel = createMemoryModel();
    ResourceModel = createMemoryModel({ uniqueFileHash: true });
    storageAdapter = createStorageAdapter({
      getBucket: () => ({
        openUploadStream() {
          throw new Error('Direct stream upload not used in seeded HTTP tests');
        },
        find() {
          return { limit: () => ({ toArray: async () => [] }) };
        },
        openDownloadStream() {
          throw new Error('FileNotFound');
        },
        async delete() {},
      }),
    });
    const memStorage = createInMemoryStorageAdapter();
    storageAdapter = memStorage;

    const validCourses = new Map([[COURSE_A, UNIV_A]]);
    libService = createLibraryService({
      Resource: ResourceModel,
      storageAdapter,
      hooks: {
        async verifyCourse({ courseId, universityId }) {
          if (validCourses.get(String(courseId)) !== String(universityId)) {
            const err = new Error('Course not found');
            err.statusCode = 404;
            err.code = 'COURSE_NOT_FOUND';
            throw err;
          }
          return { _id: courseId };
        },
        async onResourceUnpublished() {
          if (unpublishShouldFail) {
            throw new Error('Vector cleanup temporarily unavailable');
          }
        },
      },
    });

    const baseModService = createModerationService({
      Report: ReportModel,
      ActivityLog: ActivityLogModel,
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
              actor: {
                userId: reporterId,
                universityId,
                role: ROLES.STUDENT,
                emailVerified: true,
              },
            });
          }
          const err = new Error(`Target integration missing for ${targetType}`);
          err.statusCode = 503;
          err.code = 'INTEGRATION_NOT_READY';
          throw err;
        },
      },
    });

    const origFindOneAndUpdate = ReportModel.findOneAndUpdate.bind(ReportModel);
    ReportModel.findOneAndUpdate = async (filter, update) => {
      if (delayResolveUpdate) {
        await new Promise((resolve) => setTimeout(resolve, 15));
      }
      return origFindOneAndUpdate(filter, update);
    };

    modService = {
      ...baseModService,
      async approveResource(args) {
        serviceCallCountOnInvalidId += 1;
        return baseModService.approveResource(args);
      },
      async resolveReport(args) {
        serviceCallCountOnInvalidId += 1;
        return baseModService.resolveReport(args);
      },
    };

    libService.registerHooks({
      reportResource: (payload) => baseModService.createReport(payload),
    });

    const app = express();
    app.use(express.json());
    app.use(
      '/api/v1/moderation',
      createModerationRouter({
        service: modService,
        authMiddleware: testAuthFromHeaders,
      })
    );
    app.use(
      '/api/v1/library',
      createLibraryRouter({
        service: libService,
        storageAdapter,
        authMiddleware: testAuthFromHeaders,
      })
    );
    app.use(errorHandler);

    server = await new Promise((resolve) => {
      const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
    });
    const base = `http://127.0.0.1:${server.address().port}/api/v1`;
    modUrl = `${base}/moderation`;
    libUrl = `${base}/library`;
  });

  after(async () => {
    if (server) {
      server.closeAllConnections?.();
      await new Promise((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve()))
      );
    }
  });

  it('fails closed for missing auth, missing university context, student, admin, and unverified moderator', async () => {
    // 1. Default router fails closed with 401 when auth middleware is stubbed.
    const defaultRouterApp = express();
    defaultRouterApp.use('/api/v1/moderation', createModerationRouter({ service: modService }));
    defaultRouterApp.use(errorHandler);
    const defaultSrv = await new Promise((resolve) => {
      const s = defaultRouterApp.listen(0, '127.0.0.1', () => resolve(s));
    });
    try {
      const res = await fetch(
        `http://127.0.0.1:${defaultSrv.address().port}/api/v1/moderation/pending`
      );
      const body = await res.json();
      assert.equal(res.status, 401);
      assert.equal(body.success, false);
      assert.equal(body.error.code, 'AUTHENTICATION_REQUIRED');
    } finally {
      defaultSrv.closeAllConnections?.();
      await new Promise((resolve) => defaultSrv.close(resolve));
    }

    // 2. Missing authentication headers
    const noAuth = await fetch(`${modUrl}/pending`);
    const noAuthBody = await noAuth.json();
    assert.equal(noAuth.status, 401);
    assert.equal(noAuthBody.success, false);
    assert.equal(noAuthBody.error.code, 'AUTHENTICATION_REQUIRED');

    // 3. Missing university context in req.user
    const noUniv = await fetch(`${modUrl}/pending`, {
      headers: {
        'x-test-user-id': MOD_A,
        'x-test-role': ROLES.MODERATOR,
        'x-test-email-verified': 'true',
      },
    });
    const noUnivBody = await noUniv.json();
    assert.equal(noUniv.status, 401);
    assert.equal(noUnivBody.error.code, 'AUTHENTICATION_REQUIRED');

    // 4. Student role -> 403
    const studentRes = await fetch(`${modUrl}/pending`, {
      headers: modHeaders({ 'x-test-user-id': STUDENT_A, 'x-test-role': ROLES.STUDENT }),
    });
    assert.equal(studentRes.status, 403);
    assert.equal((await studentRes.json()).error.code, 'FORBIDDEN');

    // 5. Admin role -> 403 (MVP restriction)
    const adminRes = await fetch(`${modUrl}/pending`, {
      headers: modHeaders({ 'x-test-user-id': ADMIN_A, 'x-test-role': ROLES.ADMIN }),
    });
    assert.equal(adminRes.status, 403);
    assert.equal((await adminRes.json()).error.code, 'FORBIDDEN');

    // 6. Unverified moderator -> 403
    const unverifiedRes = await fetch(`${modUrl}/pending`, {
      headers: modHeaders({ 'x-test-email-verified': 'false' }),
    });
    assert.equal(unverifiedRes.status, 403);
    assert.equal((await unverifiedRes.json()).error.code, 'EMAIL_NOT_VERIFIED');

    // 7. Verified moderator -> 200 and does NOT mount POST /reports on moderation router
    const okRes = await fetch(`${modUrl}/pending`, { headers: modHeaders() });
    const okBody = await okRes.json();
    assert.equal(okRes.status, 200);
    assert.equal(okBody.success, true);

    const noPostReports = await fetch(`${modUrl}/reports`, {
      method: 'POST',
      headers: modHeaders(),
      body: JSON.stringify({}),
    });
    assert.equal(noPostReports.status, 404);
  });

  it('lists pending resources with pagination, rejects invalid queries/spoofs, and enforces actor university scope', async () => {
    const g1 = new mongoose.Types.ObjectId();
    const g2 = new mongoose.Types.ObjectId();
    storageAdapter.seedFile(g1);
    storageAdapter.seedFile(g2);

    await libService.createResource({
      payload: { courseId: COURSE_A, type: 'notes', title: 'Queue First' },
      file: {
        gridFsId: g1,
        fileHash: '1'.repeat(64),
        filename: 'q1.pdf',
        mimeType: 'application/pdf',
        size: 20,
      },
      actor: { userId: STUDENT_A, universityId: UNIV_A, role: ROLES.STUDENT },
    });
    await libService.createResource({
      payload: { courseId: COURSE_A, type: 'notes', title: 'Queue Second' },
      file: {
        gridFsId: g2,
        fileHash: '2'.repeat(64),
        filename: 'q2.pdf',
        mimeType: 'application/pdf',
        size: 20,
      },
      actor: { userId: STUDENT_A, universityId: UNIV_A, role: ROLES.STUDENT },
    });

    const page1 = await fetch(`${modUrl}/pending?page=1&limit=1`, { headers: modHeaders() });
    const page1Body = await page1.json();
    assert.equal(page1.status, 200);
    assert.equal(page1Body.success, true);
    assert.equal(page1Body.data.items.length, 1);
    assert.equal(page1Body.data.items[0].title, 'Queue First');
    assert.equal(page1Body.data.pagination.total, 2);
    assert.equal(page1Body.data.pagination.hasMore, true);

    // Moderator from UNIV_B sees 0 pending resources from UNIV_A
    const univBRes = await fetch(`${modUrl}/pending`, {
      headers: modHeaders({ 'x-test-user-id': MOD_B, 'x-test-university-id': UNIV_B }),
    });
    const univBBody = await univBRes.json();
    assert.equal(univBRes.status, 200);
    assert.equal(univBBody.data.items.length, 0);

    // Invalid pagination & client universityId query rejected
    for (const badQs of ['?page=0', '?page=10001', '?limit=101', `?universityId=${UNIV_B}`]) {
      const badRes = await fetch(`${modUrl}/pending${badQs}`, { headers: modHeaders() });
      const badBody = await badRes.json();
      assert.equal(badRes.status, 400);
      assert.equal(badBody.success, false);
      assert.equal(badBody.error.code, 'VALIDATION_ERROR');
    }
  });

  it('handles approve, reject, and unpublish endpoints with validation and vectorCleanupStatus preservation', async () => {
    const gApprove = new mongoose.Types.ObjectId();
    const gReject = new mongoose.Types.ObjectId();
    storageAdapter.seedFile(gApprove);
    storageAdapter.seedFile(gReject);

    const toApprove = await libService.createResource({
      payload: { courseId: COURSE_A, type: 'notes', title: 'To Approve HTTP' },
      file: {
        gridFsId: gApprove,
        fileHash: '3'.repeat(64),
        filename: 'app.pdf',
        mimeType: 'application/pdf',
        size: 20,
      },
      actor: { userId: STUDENT_A, universityId: UNIV_A, role: ROLES.STUDENT },
    });
    const toReject = await libService.createResource({
      payload: { courseId: COURSE_A, type: 'notes', title: 'To Reject HTTP' },
      file: {
        gridFsId: gReject,
        fileHash: '4'.repeat(64),
        filename: 'rej.pdf',
        mimeType: 'application/pdf',
        size: 20,
      },
      actor: { userId: STUDENT_A, universityId: UNIV_A, role: ROLES.STUDENT },
    });

    // Invalid ObjectId must fail at router validation BEFORE reaching service
    const callsBeforeInvalid = serviceCallCountOnInvalidId;
    const badIdRes = await fetch(`${modUrl}/resources/not-an-object-id/approve`, {
      method: 'POST',
      headers: modHeaders(),
    });
    assert.equal(badIdRes.status, 400);
    assert.equal((await badIdRes.json()).error.code, 'VALIDATION_ERROR');
    assert.equal(serviceCallCountOnInvalidId, callsBeforeInvalid);

    // Client ownership spoofing rejected
    const spoofRes = await fetch(`${modUrl}/resources/${toApprove.id}/approve`, {
      method: 'POST',
      headers: modHeaders(),
      body: JSON.stringify({ universityId: UNIV_B }),
    });
    assert.equal(spoofRes.status, 400);
    assert.equal((await spoofRes.json()).error.code, 'VALIDATION_ERROR');

    // Approve success returns 200 (never 201)
    const approveRes = await fetch(`${modUrl}/resources/${toApprove.id}/approve`, {
      method: 'POST',
      headers: modHeaders(),
      body: JSON.stringify({ reason: 'Approved for coursework' }),
    });
    const approveBody = await approveRes.json();
    assert.equal(approveRes.status, 200);
    assert.equal(approveBody.success, true);
    assert.equal(approveBody.data.resource.status, 'approved');

    // Double approve returns 400 INVALID_RESOURCE_STATUS
    const dupApprove = await fetch(`${modUrl}/resources/${toApprove.id}/approve`, {
      method: 'POST',
      headers: modHeaders(),
    });
    assert.equal(dupApprove.status, 400);
    assert.equal((await dupApprove.json()).error.code, 'INVALID_RESOURCE_STATUS');

    // Reject success deletes GridFS file & resource doc
    const rejectRes = await fetch(`${modUrl}/resources/${toReject.id}/reject`, {
      method: 'POST',
      headers: modHeaders(),
      body: JSON.stringify({ reason: 'Low quality scan' }),
    });
    const rejectBody = await rejectRes.json();
    assert.equal(rejectRes.status, 200);
    assert.equal(rejectBody.success, true);
    assert.equal(rejectBody.data.deleted, true);
    assert.equal(storageAdapter.files.has(String(gReject)), false);

    // Reject missing/cross-university resource returns 404
    const missingReject = await fetch(`${modUrl}/resources/${toReject.id}/reject`, {
      method: 'POST',
      headers: modHeaders(),
    });
    assert.equal(missingReject.status, 404);

    // Unpublish returns 200 with vectorCleanupStatus (`completed` when Library hook ran)
    const unpubRes = await fetch(`${modUrl}/resources/${toApprove.id}/unpublish`, {
      method: 'POST',
      headers: modHeaders(),
      body: JSON.stringify({ reason: 'Curriculum deprecated' }),
    });
    const unpubBody = await unpubRes.json();
    assert.equal(unpubRes.status, 200);
    assert.equal(unpubBody.data.resource.status, 'unpublished');
    assert.equal(unpubBody.data.resource.vectorCleanupStatus, 'completed');

    // Unpublish also works cleanly with no AI hook (`pending_hook` preserved)
    const noHookLib = createLibraryService({
      Resource: ResourceModel,
      storageAdapter,
      hooks: {
        async verifyCourse({ courseId }) {
          return { _id: courseId };
        },
      },
    });
    const gUnpub2 = new mongoose.Types.ObjectId();
    storageAdapter.seedFile(gUnpub2);
    const app2 = await noHookLib.createResource({
      payload: { courseId: COURSE_A, type: 'notes', title: 'No Hook Unpublish' },
      file: {
        gridFsId: gUnpub2,
        fileHash: '5'.repeat(64),
        filename: 'nh.pdf',
        mimeType: 'application/pdf',
        size: 20,
      },
      actor: { userId: MOD_A, universityId: UNIV_A, role: ROLES.MODERATOR },
    });
    const isolatedModSvc = createModerationService({
      Report: ReportModel,
      ActivityLog: createMemoryModel(),
      hooks: {
        unpublishResource: (args) => noHookLib.unpublishResourceForModeration(args),
      },
    });
    const isolatedApp = express();
    isolatedApp.use(express.json());
    isolatedApp.use(
      '/api/v1/moderation',
      createModerationRouter({ service: isolatedModSvc, authMiddleware: testAuthFromHeaders })
    );
    isolatedApp.use(errorHandler);
    const isoSrv = await new Promise((resolve) => {
      const s = isolatedApp.listen(0, '127.0.0.1', () => resolve(s));
    });
    try {
      const res = await fetch(
        `http://127.0.0.1:${isoSrv.address().port}/api/v1/moderation/resources/${app2.id}/unpublish`,
        { method: 'POST', headers: modHeaders() }
      );
      const body = await res.json();
      assert.equal(res.status, 200);
      assert.equal(body.data.resource.vectorCleanupStatus, 'pending_hook');
    } finally {
      isoSrv.closeAllConnections?.();
      await new Promise((resolve) => isoSrv.close(resolve));
    }
  });

  it('lists, filters, dismisses, concurrently resolves, and fails cleanly when report action fails', async () => {
    const g1 = new mongoose.Types.ObjectId();
    storageAdapter.seedFile(g1);
    const approved = await libService.createResource({
      payload: { courseId: COURSE_A, type: 'notes', title: 'Reported PDF' },
      file: {
        gridFsId: g1,
        fileHash: '6'.repeat(64),
        filename: 'rep.pdf',
        mimeType: 'application/pdf',
        size: 20,
      },
      actor: { userId: MOD_A, universityId: UNIV_A, role: ROLES.MODERATOR },
    });

    // Students submit reports through Library's endpoint (verifying real HTTP Library -> Moderation hook)
    const libRep1 = await fetch(`${libUrl}/resources/${approved.id}/report`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-test-user-id': STUDENT_A,
        'x-test-university-id': UNIV_A,
        'x-test-role': ROLES.STUDENT,
        'x-test-email-verified': 'true',
      },
      body: JSON.stringify({ category: 'inappropriate', reason: 'First student HTTP report' }),
    });
    assert.equal(libRep1.status, 201);
    const r1 = (await libRep1.json()).data.report;

    const libRep2 = await fetch(`${libUrl}/resources/${approved.id}/report`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-test-user-id': STUDENT_A2,
        'x-test-university-id': UNIV_A,
        'x-test-role': ROLES.STUDENT,
        'x-test-email-verified': 'true',
      },
      body: JSON.stringify({ category: 'copyright', reason: 'Second student HTTP report' }),
    });
    assert.equal(libRep2.status, 201);
    const r2 = (await libRep2.json()).data.report;

    // Filter + paginate reports
    const listPage1 = await fetch(
      `${modUrl}/reports?status=open&targetType=resource&page=1&limit=1`,
      { headers: modHeaders() }
    );
    const listBody = await listPage1.json();
    assert.equal(listPage1.status, 200);
    assert.equal(listBody.data.items.length, 1);
    assert.equal(listBody.data.items[0].id, r1.id);
    assert.equal(listBody.data.pagination.hasMore, true);

    // Invalid resolution payload and missing report checks
    const badResolve = await fetch(`${modUrl}/reports/${r1.id}/resolve`, {
      method: 'POST',
      headers: modHeaders(),
      body: JSON.stringify({ outcome: 'action_taken' }),
    });
    assert.equal(badResolve.status, 400);
    assert.equal((await badResolve.json()).error.code, 'VALIDATION_ERROR');

    const badReportIdCalls = serviceCallCountOnInvalidId;
    const invalidReportId = await fetch(`${modUrl}/reports/invalid-id/resolve`, {
      method: 'POST',
      headers: modHeaders(),
      body: JSON.stringify({ outcome: 'dismiss' }),
    });
    assert.equal(invalidReportId.status, 400);
    assert.equal(serviceCallCountOnInvalidId, badReportIdCalls);

    const missingId = new mongoose.Types.ObjectId().toString();
    const missingReport = await fetch(`${modUrl}/reports/${missingId}/resolve`, {
      method: 'POST',
      headers: modHeaders(),
      body: JSON.stringify({ outcome: 'dismiss' }),
    });
    assert.equal(missingReport.status, 404);
    assert.equal((await missingReport.json()).error.code, 'REPORT_NOT_FOUND');

    // Concurrent resolution on r1: only one succeeds (200), contender fails cleanly (400)
    delayResolveUpdate = true;
    const [raceA, raceB] = await Promise.all([
      fetch(`${modUrl}/reports/${r1.id}/resolve`, {
        method: 'POST',
        headers: modHeaders(),
        body: JSON.stringify({ outcome: 'dismiss', note: 'Mod 1 dismiss race' }),
      }),
      fetch(`${modUrl}/reports/${r1.id}/resolve`, {
        method: 'POST',
        headers: modHeaders({ 'x-test-user-id': MOD_A2 }),
        body: JSON.stringify({ outcome: 'dismiss', note: 'Mod 2 dismiss race' }),
      }),
    ]);
    delayResolveUpdate = false;
    const statuses = [raceA.status, raceB.status].sort();
    assert.deepEqual(statuses, [200, 400]);

    // Target action failure on r2 does NOT mark r2 resolved and returns error
    unpublishShouldFail = true;
    const failedActionRes = await fetch(`${modUrl}/reports/${r2.id}/resolve`, {
      method: 'POST',
      headers: modHeaders(),
      body: JSON.stringify({
        outcome: 'action_taken',
        action: 'unpublish_resource',
        note: 'Attempt unpublish while vector cleanup down',
      }),
    });
    assert.equal(failedActionRes.status, 500);
    assert.equal((await failedActionRes.json()).success, false);

    // Verify r2 is still `open`
    const stillOpen = await fetch(`${modUrl}/reports?status=open&targetId=${approved.id}`, {
      headers: modHeaders(),
    });
    const stillOpenBody = await stillOpen.json();
    assert.equal(stillOpenBody.data.items.length, 1);
    assert.equal(stillOpenBody.data.items[0].id, r2.id);

    // Retry succeeds once downstream cleanup recovers
    unpublishShouldFail = false;
    const resolvedRes = await fetch(`${modUrl}/reports/${r2.id}/resolve`, {
      method: 'POST',
      headers: modHeaders(),
      body: JSON.stringify({
        outcome: 'action_taken',
        action: 'unpublish_resource',
        note: 'Confirmed copyright violation',
      }),
    });
    const resolvedBody = await resolvedRes.json();
    assert.equal(resolvedRes.status, 200);
    assert.equal(resolvedBody.success, true);
    assert.equal(resolvedBody.data.report.status, 'resolved');
    assert.equal(resolvedBody.data.report.resolutionAction, 'unpublish_resource');
    assert.equal(resolvedBody.data.report.targetResult.status, 'unpublished');

    // ensureModeratorContext standalone middleware export behaves identically
    let guardErr = null;
    ensureModeratorContext(
      { user: { userId: ADMIN_A, universityId: UNIV_A, role: ROLES.ADMIN } },
      {},
      (e) => {
        guardErr = e;
      }
    );
    assert.equal(guardErr.statusCode, 403);
  });
});
