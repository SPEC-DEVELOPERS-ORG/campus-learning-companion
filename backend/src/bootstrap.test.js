import { EventEmitter } from 'node:events';
import { Readable } from 'node:stream';
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import defaultApp, { createApp } from './app.js';
import { initializeIndexes, startServer } from './server.js';
import { createLibraryService, libraryService } from './modules/library/library.service.js';
import {
  createModerationService,
  moderationService,
} from './modules/moderation/moderation.service.js';
import { ROLES } from './shared/constants/roles.js';

const UNIV_A = '675f00000000000000000001';
const UNIV_B = '675f00000000000000000002';
const COURSE_A = '675f00000000000000000011';
const STUDENT_A = '675f00000000000000000021';
const MOD_A = '675f00000000000000000022';
const STUDENT_B = '675f00000000000000000023';
const MOD_B = '675f00000000000000000024';

function matchesFilter(doc, filter = {}) {
  return Object.entries(filter).every(([key, value]) => {
    if (key === '$or') return value.some((c) => matchesFilter(doc, c));
    if (value instanceof RegExp) return value.test(String(doc[key] || ''));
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

function createMemoryModel({ uniqueFields = [], indexes = [] } = {}) {
  const docs = [];
  let createIndexesCalls = 0;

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
    getCreateIndexesCalls: () => createIndexesCalls,
    async createIndexes() {
      createIndexesCalls += 1;
    },
    collection: {
      async indexes() {
        return indexes;
      },
    },
    async create(input) {
      for (const pred of uniqueFields) {
        if (docs.some((d) => pred(d, input))) {
          const dup = new Error('Duplicate key');
          dup.code = 11000;
          throw dup;
        }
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
          const [[field, dir]] = Object.entries(spec);
          matched = [...matched].sort((a, b) => {
            const av = a[field] instanceof Date ? a[field].getTime() : String(a[field]);
            const bv = b[field] instanceof Date ? b[field].getTime() : String(b[field]);
            return av < bv ? -1 * dir : av > bv ? 1 * dir : 0;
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
  };
}

function createMemStorage() {
  const files = new Map();
  return {
    files,
    seedFile(id, content = '%PDF-1.7\nbootstrap test') {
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

function createTestModels() {
  const ResourceModel = createMemoryModel({
    uniqueFields: [
      (d, input) =>
        Boolean(input.fileHash) &&
        String(d.universityId) === String(input.universityId) &&
        d.fileHash === input.fileHash,
    ],
    indexes: [
      {
        key: { universityId: 1, fileHash: 1 },
        unique: true,
        partialFilterExpression: { fileHash: { $type: 'string' } },
      },
    ],
  });
  const ReportModel = createMemoryModel({
    uniqueFields: [
      (d, input) =>
        d.status === 'open' &&
        input.status === 'open' &&
        String(d.universityId) === String(input.universityId) &&
        String(d.reporterId) === String(input.reporterId) &&
        d.targetType === input.targetType &&
        String(d.targetId) === String(input.targetId),
    ],
    indexes: [
      {
        key: { universityId: 1, reporterId: 1, targetType: 1, targetId: 1 },
        unique: true,
        partialFilterExpression: { status: 'open' },
      },
    ],
  });
  const ActivityLogModel = createMemoryModel();
  return { ResourceModel, ReportModel, ActivityLogModel };
}

function testAuthFromHeaders(req, _res, next) {
  const userId = req.headers['x-test-user-id'];
  const universityId = req.headers['x-test-university-id'];
  const role = req.headers['x-test-role'];
  if (userId && universityId && role) {
    req.user = { userId: String(userId), universityId: String(universityId), role: String(role) };
  }
  next();
}

async function listenEphemeral(expressApp) {
  const srv = await new Promise((resolve) => {
    const s = expressApp.listen(0, '127.0.0.1', () => resolve(s));
  });
  return {
    server: srv,
    baseUrl: `http://127.0.0.1:${srv.address().port}`,
    async close() {
      srv.closeAllConnections?.();
      await new Promise((resolve) => srv.close(resolve));
    },
  };
}

describe('Application bootstrap, DI isolation, and startup/shutdown safety', () => {
  let defaultServer;
  let defaultBaseUrl;

  before(async () => {
    const started = await listenEphemeral(defaultApp);
    defaultServer = started;
    defaultBaseUrl = started.baseUrl;
  });

  after(async () => {
    if (defaultServer) {
      await defaultServer.close();
    }
  });

  it('preserves /health, mounts /api/v1/library and /api/v1/moderation, and returns JSON 404 for unknown routes', async () => {
    const healthRes = await fetch(`${defaultBaseUrl}/health`, {
      headers: { 'x-request-id': 'req-health-123' },
    });
    const healthBody = await healthRes.json();
    assert.equal(healthRes.status, 200);
    assert.equal(healthRes.headers.get('x-request-id'), 'req-health-123');
    assert.equal(healthBody.success, true);
    assert.equal(healthBody.data.status, 'ok');
    assert.equal(healthBody.data.requestId, 'req-health-123');

    const libMounted = await fetch(`${defaultBaseUrl}/api/v1/library/resources`);
    assert.equal(libMounted.status, 401);
    assert.equal((await libMounted.json()).error.code, 'AUTHENTICATION_REQUIRED');

    const modMounted = await fetch(`${defaultBaseUrl}/api/v1/moderation/pending`);
    assert.equal(modMounted.status, 401);
    assert.equal((await modMounted.json()).error.code, 'AUTHENTICATION_REQUIRED');

    const notFoundRes = await fetch(`${defaultBaseUrl}/api/v1/does-not-exist`);
    const notFoundBody = await notFoundRes.json();
    assert.equal(notFoundRes.status, 404);
    assert.equal(notFoundBody.success, false);
    assert.equal(notFoundBody.error.code, 'ROUTE_NOT_FOUND');
  });

  it('isolates two independent createApp() instances and protects global singletons from mutation', async () => {
    const origLibRegisterHooks = libraryService.registerHooks;
    const origModRegisterHooks = moderationService.registerHooks;
    let singletonLibMutated = false;
    let singletonModMutated = false;
    libraryService.registerHooks = (...args) => {
      singletonLibMutated = true;
      return origLibRegisterHooks(...args);
    };
    moderationService.registerHooks = (...args) => {
      singletonModMutated = true;
      return origModRegisterHooks(...args);
    };

    try {
      // Even no-arg createApp() and custom-model apps must never mutate global singletons.
      createApp();

      const m1 = createTestModels();
      const s1 = createMemStorage();
      const m2 = createTestModels();
      const s2 = createMemStorage();

      const lib1 = createLibraryService({
        Resource: m1.ResourceModel,
        storageAdapter: s1,
        hooks: { verifyCourse: async ({ courseId }) => ({ _id: courseId }) },
      });
      const lib2 = createLibraryService({
        Resource: m2.ResourceModel,
        storageAdapter: s2,
        hooks: { verifyCourse: async ({ courseId }) => ({ _id: courseId }) },
      });

      const app1 = createApp({
        libraryService: lib1,
        Report: m1.ReportModel,
        ActivityLog: m1.ActivityLogModel,
        authMiddleware: testAuthFromHeaders,
      });
      const app2 = createApp({
        libraryService: lib2,
        Report: m2.ReportModel,
        ActivityLog: m2.ActivityLogModel,
        authMiddleware: testAuthFromHeaders,
      });

      assert.equal(singletonLibMutated, false);
      assert.equal(singletonModMutated, false);

      const g1 = new mongoose.Types.ObjectId();
      s1.seedFile(g1);
      const res1 = await lib1.createResource({
        payload: { courseId: COURSE_A, type: 'notes', title: 'App1 Only Resource' },
        file: {
          gridFsId: g1,
          fileHash: '1'.repeat(64),
          filename: 'a1.pdf',
          mimeType: 'application/pdf',
          size: 12,
        },
        actor: { userId: MOD_A, universityId: UNIV_A, role: ROLES.MODERATOR },
      });

      const h1 = await listenEphemeral(app1);
      const h2 = await listenEphemeral(app2);
      try {
        const rep1 = await fetch(`${h1.baseUrl}/api/v1/library/resources/${res1.id}/report`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-test-user-id': STUDENT_A,
            'x-test-university-id': UNIV_A,
            'x-test-role': ROLES.STUDENT,
          },
          body: JSON.stringify({ reason: 'Report in App 1 only', category: 'other' }),
        });
        assert.equal(rep1.status, 201);

        const q1 = await (
          await fetch(`${h1.baseUrl}/api/v1/moderation/reports`, {
            headers: {
              'x-test-user-id': MOD_A,
              'x-test-university-id': UNIV_A,
              'x-test-role': ROLES.MODERATOR,
            },
          })
        ).json();
        const q2 = await (
          await fetch(`${h2.baseUrl}/api/v1/moderation/reports`, {
            headers: {
              'x-test-user-id': MOD_A,
              'x-test-university-id': UNIV_A,
              'x-test-role': ROLES.MODERATOR,
            },
          })
        ).json();

        assert.equal(q1.data.items.length, 1);
        assert.equal(q2.data.items.length, 0);
      } finally {
        await h1.close();
        await h2.close();
      }
    } finally {
      libraryService.registerHooks = origLibRegisterHooks;
      moderationService.registerHooks = origModRegisterHooks;
    }
  });

  it('handles partial dependency injection symmetrically and preserves verifySuggestion/verifyProfile hooks', async () => {
    // 1. Injecting only moderationService creates isolated LibraryService, wires Moderation symmetrically,
    //    and preserves verifySuggestion / verifyProfile custom hooks without touching singletons.
    const models = createTestModels();
    const storage = createMemStorage();
    const suggestionChecks = [];
    const profileChecks = [];

    const customLib = createLibraryService({
      Resource: models.ResourceModel,
      storageAdapter: storage,
      hooks: {
        verifyCourse: async ({ courseId }) => ({ _id: courseId }),
        onResourceUnpublished: async () => {},
      },
    });
    const modWithCustomHooks = createModerationService({
      libraryService: customLib,
      Report: models.ReportModel,
      ActivityLog: models.ActivityLogModel,
      hooks: {
        async verifySuggestion(args) {
          suggestionChecks.push(args);
          return { id: args.targetId, universityId: args.universityId };
        },
        async verifyProfile(args) {
          profileChecks.push(args);
          return { id: args.targetId, universityId: args.universityId };
        },
      },
    });

    // Partial DI: only moderationService passed (createApp resolves its matching customLib automatically!).
    const partialModApp = createApp({
      moderationService: modWithCustomHooks,
      storageAdapter: storage,
      authMiddleware: testAuthFromHeaders,
    });

    const gPending = new mongoose.Types.ObjectId();
    storage.seedFile(gPending);
    const pending = await customLib.createResource({
      payload: { courseId: COURSE_A, type: 'notes', title: 'Symmetry Pending Resource' },
      file: {
        gridFsId: gPending,
        fileHash: '2'.repeat(64),
        filename: 'p.pdf',
        mimeType: 'application/pdf',
        size: 12,
      },
      actor: { userId: STUDENT_A, universityId: UNIV_A, role: ROLES.STUDENT },
    });

    // Custom suggestion/profile hooks on modWithCustomHooks MUST still execute cleanly.
    const sugId = new mongoose.Types.ObjectId().toString();
    const profId = new mongoose.Types.ObjectId().toString();
    await modWithCustomHooks.createReport({
      universityId: UNIV_A,
      reporterId: STUDENT_A,
      targetType: 'suggestion',
      targetId: sugId,
      reason: 'Preserve verifySuggestion hook test',
    });
    await modWithCustomHooks.createReport({
      universityId: UNIV_A,
      reporterId: STUDENT_A,
      targetType: 'profile',
      targetId: profId,
      reason: 'Preserve verifyProfile hook test',
    });
    assert.equal(suggestionChecks.length, 1);
    assert.equal(profileChecks.length, 1);

    const hosted = await listenEphemeral(partialModApp);
    try {
      // Moderation queue via partialModApp reads from customLib (not global singleton!)
      const pendingRes = await fetch(`${hosted.baseUrl}/api/v1/moderation/pending`, {
        headers: {
          'x-test-user-id': MOD_A,
          'x-test-university-id': UNIV_A,
          'x-test-role': ROLES.MODERATOR,
        },
      });
      const pendingBody = await pendingRes.json();
      assert.equal(pendingBody.data.items.length, 1);
      assert.equal(pendingBody.data.items[0].id, pending.id);
    } finally {
      await hosted.close();
    }

    // 2. Partial DI: injecting only moderationService WITHOUT libraryService binds a fresh isolated LibraryService.
    const modWithoutLib = createModerationService({
      Report: createMemoryModel(),
      ActivityLog: createMemoryModel(),
    });
    createApp({ moderationService: modWithoutLib });
    assert.notEqual(modWithoutLib.getLibraryService(), libraryService);

    // 3. Conflicting reuse of an already-bound ModerationService across two different LibraryServices throws explicitly.
    const otherLib = createLibraryService({ Resource: createMemoryModel() });
    assert.throws(
      () => createApp({ libraryService: otherLib, moderationService: modWithoutLib }),
      /already bound to a different LibraryService/
    );
  });

  it('forwards exact reportResource payload, enforces cross-university isolation over HTTP, and wires bidirectional unpublish', async () => {
    const models = createTestModels();
    const storage = createMemStorage();
    const forwardedPayloads = [];

    const libSvc = createLibraryService({
      Resource: models.ResourceModel,
      storageAdapter: storage,
      hooks: {
        verifyCourse: async ({ courseId }) => ({ _id: courseId }),
        onResourceUnpublished: async () => {},
      },
    });
    const modSvc = createModerationService({
      libraryService: libSvc,
      Report: models.ReportModel,
      ActivityLog: models.ActivityLogModel,
    });
    const origCreateReport = modSvc.createReport;
    modSvc.createReport = (payload) => {
      forwardedPayloads.push(payload);
      return origCreateReport(payload);
    };

    const g1 = new mongoose.Types.ObjectId();
    storage.seedFile(g1);
    const created = await libSvc.createResource({
      payload: { courseId: COURSE_A, type: 'notes', title: 'Bidirectional Hook Target' },
      file: {
        gridFsId: g1,
        fileHash: '9'.repeat(64),
        filename: 'boot.pdf',
        mimeType: 'application/pdf',
        size: 22,
      },
      actor: { userId: MOD_A, universityId: UNIV_A, role: ROLES.MODERATOR },
    });

    const wiredApp = createApp({
      libraryService: libSvc,
      moderationService: modSvc,
      storageAdapter: storage,
      authMiddleware: testAuthFromHeaders,
    });
    const hosted = await listenEphemeral(wiredApp);

    try {
      // Cross-university student (UNIV_B) cannot report UNIV_A resource.
      const crossReport = await fetch(
        `${hosted.baseUrl}/api/v1/library/resources/${created.id}/report`,
        {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-test-user-id': STUDENT_B,
            'x-test-university-id': UNIV_B,
            'x-test-role': ROLES.STUDENT,
          },
          body: JSON.stringify({ reason: 'Cross university probe', category: 'other' }),
        }
      );
      assert.equal(crossReport.status, 404);
      assert.equal(forwardedPayloads.length, 0);

      // Same-university student (UNIV_A) report succeeds and forwards exact payload.
      const repRes = await fetch(
        `${hosted.baseUrl}/api/v1/library/resources/${created.id}/report`,
        {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-test-user-id': STUDENT_A,
            'x-test-university-id': UNIV_A,
            'x-test-role': ROLES.STUDENT,
          },
          body: JSON.stringify({ reason: 'Wrong syllabus uploaded', category: 'wrong_course' }),
        }
      );
      const repBody = await repRes.json();
      assert.equal(repRes.status, 201);
      assert.deepEqual(forwardedPayloads, [
        {
          universityId: UNIV_A,
          reporterId: STUDENT_A,
          targetType: 'resource',
          targetId: created.id,
          reason: 'Wrong syllabus uploaded',
          category: 'wrong_course',
        },
      ]);

      // UNIV_B moderator cannot see or resolve UNIV_A report.
      const modBList = await (
        await fetch(`${hosted.baseUrl}/api/v1/moderation/reports`, {
          headers: {
            'x-test-user-id': MOD_B,
            'x-test-university-id': UNIV_B,
            'x-test-role': ROLES.MODERATOR,
          },
        })
      ).json();
      assert.equal(modBList.data.items.length, 0);

      const modBResolve = await fetch(
        `${hosted.baseUrl}/api/v1/moderation/reports/${repBody.data.report.id}/resolve`,
        {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-test-user-id': MOD_B,
            'x-test-university-id': UNIV_B,
            'x-test-role': ROLES.MODERATOR,
          },
          body: JSON.stringify({ outcome: 'dismiss' }),
        }
      );
      assert.equal(modBResolve.status, 404);

      // UNIV_A moderator resolves -> unpublishes resource cleanly from Library too.
      const modAResolve = await fetch(
        `${hosted.baseUrl}/api/v1/moderation/reports/${repBody.data.report.id}/resolve`,
        {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-test-user-id': MOD_A,
            'x-test-university-id': UNIV_A,
            'x-test-role': ROLES.MODERATOR,
          },
          body: JSON.stringify({
            outcome: 'action_taken',
            action: 'unpublish_resource',
            note: 'Confirmed wrong syllabus',
          }),
        }
      );
      const modABody = await modAResolve.json();
      assert.equal(modAResolve.status, 200);
      assert.equal(modABody.data.report.status, 'resolved');
      assert.equal(modABody.data.report.targetResult.status, 'unpublished');

      // Unpublished resource disappears from Library search.
      const searchAfter = await (
        await fetch(`${hosted.baseUrl}/api/v1/library/resources`, {
          headers: {
            'x-test-user-id': STUDENT_A,
            'x-test-university-id': UNIV_A,
            'x-test-role': ROLES.STUDENT,
          },
        })
      ).json();
      assert.equal(searchAfter.data.items.length, 0);
    } finally {
      await hosted.close();
    }
  });

  it('fails closed with 503 INTEGRATION_NOT_READY over HTTP when explicit null services are injected', async () => {
    const models = createTestModels();
    const storage = createMemStorage();
    const libSvc = createLibraryService({
      Resource: models.ResourceModel,
      storageAdapter: storage,
      hooks: { verifyCourse: async ({ courseId }) => ({ _id: courseId }) },
    });
    const g1 = new mongoose.Types.ObjectId();
    storage.seedFile(g1);
    const created = await libSvc.createResource({
      payload: { courseId: COURSE_A, type: 'notes', title: 'No Moderation Target' },
      file: {
        gridFsId: g1,
        fileHash: '7'.repeat(64),
        filename: 'm.pdf',
        mimeType: 'application/pdf',
        size: 16,
      },
      actor: { userId: MOD_A, universityId: UNIV_A, role: ROLES.MODERATOR },
    });

    // 1. Null Moderation injection: Library report AND Moderation routes return 503 (never fallback to singletons!)
    const noModApp = createApp({
      libraryService: libSvc,
      moderationService: null,
      storageAdapter: storage,
      authMiddleware: testAuthFromHeaders,
    });
    const hNoMod = await listenEphemeral(noModApp);
    try {
      const unauthMod = await fetch(`${hNoMod.baseUrl}/api/v1/moderation/pending`);
      assert.equal(unauthMod.status, 401);

      const modRoute503 = await fetch(`${hNoMod.baseUrl}/api/v1/moderation/pending`, {
        headers: {
          'x-test-user-id': MOD_A,
          'x-test-university-id': UNIV_A,
          'x-test-role': ROLES.MODERATOR,
        },
      });
      const modBody = await modRoute503.json();
      assert.equal(modRoute503.status, 503);
      assert.equal(modBody.success, false);
      assert.equal(modBody.error.code, 'INTEGRATION_NOT_READY');

      const report503 = await fetch(
        `${hNoMod.baseUrl}/api/v1/library/resources/${created.id}/report`,
        {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            'x-test-user-id': STUDENT_A,
            'x-test-university-id': UNIV_A,
            'x-test-role': ROLES.STUDENT,
          },
          body: JSON.stringify({ reason: 'Unwired moderation hook returns 503' }),
        }
      );
      const reportBody = await report503.json();
      assert.equal(report503.status, 503);
      assert.equal(reportBody.success, false);
      assert.equal(reportBody.error.code, 'INTEGRATION_NOT_READY');
    } finally {
      await hNoMod.close();
    }

    // 2. Null Library injection: Library routes AND Moderation Library actions fail closed with 503.
    const noLibApp = createApp({
      libraryService: null,
      Report: models.ReportModel,
      ActivityLog: models.ActivityLogModel,
      authMiddleware: testAuthFromHeaders,
    });
    const hNoLib = await listenEphemeral(noLibApp);
    try {
      const lib503 = await fetch(`${hNoLib.baseUrl}/api/v1/library/resources`, {
        headers: {
          'x-test-user-id': STUDENT_A,
          'x-test-university-id': UNIV_A,
          'x-test-role': ROLES.STUDENT,
        },
      });
      assert.equal(lib503.status, 503);
      assert.equal((await lib503.json()).error.code, 'INTEGRATION_NOT_READY');

      const modPending503 = await fetch(`${hNoLib.baseUrl}/api/v1/moderation/pending`, {
        headers: {
          'x-test-user-id': MOD_A,
          'x-test-university-id': UNIV_A,
          'x-test-role': ROLES.MODERATOR,
        },
      });
      assert.equal(modPending503.status, 503);
      assert.equal((await modPending503.json()).error.code, 'INTEGRATION_NOT_READY');
    } finally {
      await hNoLib.close();
    }
  });

  it('enforces startup order, blocks startup on DB/index/listen failures, deduplicates concurrent init, and cleans up gracefully', async () => {
    const events = [];
    const models = createTestModels();
    const libSvc = createLibraryService({ Resource: models.ResourceModel });
    const modSvc = createModerationService({
      libraryService: libSvc,
      Report: models.ReportModel,
      ActivityLog: models.ActivityLogModel,
    });

    // 1. Strict order + idempotent concurrent initializeIndexes + repeated startServer deduplication
    const fakeApp = {
      listen(_port, cb) {
        events.push('listen');
        const srv = new EventEmitter();
        srv.close = (done) => {
          srv.emit('close');
          done?.();
        };
        process.nextTick(() => cb?.());
        return srv;
      },
    };
    const ensureLibFn = async () => {
      events.push('libraryIndexes');
      await libSvc.ensureIndexesReady();
    };
    const ensureModFn = async () => {
      events.push('moderationIndexes');
      await modSvc.ensureIndexesReady();
    };
    let disconnectCount = 0;

    const [s1, s2] = await Promise.all([
      startServer({
        connectDB: async () => {
          events.push('connectDB');
          return { readyState: 1 };
        },
        ensureLibraryIndexes: ensureLibFn,
        ensureModerationIndexes: ensureModFn,
        disconnectDB: async () => {
          disconnectCount += 1;
        },
        app: fakeApp,
        port: 0,
        nodeEnv: 'test',
        registerSignalHandlers: false,
      }),
      startServer({
        connectDB: async () => ({ readyState: 1 }),
        ensureLibraryIndexes: ensureLibFn,
        ensureModerationIndexes: ensureModFn,
        app: fakeApp,
        port: 0,
        nodeEnv: 'test',
        registerSignalHandlers: false,
      }),
    ]);

    assert.equal(s1, s2);
    assert.deepEqual(events, ['connectDB', 'libraryIndexes', 'moderationIndexes', 'listen']);
    assert.equal(models.ResourceModel.getCreateIndexesCalls(), 1);
    assert.equal(models.ReportModel.getCreateIndexesCalls(), 1);
    assert.equal(models.ActivityLogModel.getCreateIndexesCalls(), 1);

    // Also test initializeIndexes concurrency & transient failure retry directly.
    let initCalls = 0;
    let shouldFailInitOnce = true;
    const retryableLibInit = async () => {
      initCalls += 1;
      if (shouldFailInitOnce) {
        throw new Error('Transient index timeout');
      }
    };
    const noopModInit = async () => {};
    await assert.rejects(
      () =>
        initializeIndexes({
          ensureLibraryIndexes: retryableLibInit,
          ensureModerationIndexes: noopModInit,
        }),
      /Transient index timeout/
    );
    shouldFailInitOnce = false;
    await Promise.all([
      initializeIndexes({
        ensureLibraryIndexes: retryableLibInit,
        ensureModerationIndexes: noopModInit,
      }),
      initializeIndexes({
        ensureLibraryIndexes: retryableLibInit,
        ensureModerationIndexes: noopModInit,
      }),
    ]);
    assert.equal(initCalls, 2); // 1 failed + 1 deduplicated retry
    await new Promise((resolve) => s1.close(resolve));

    // 2. DB connection rejection prevents both index init and listen.
    let indexRanOnDbErr = false;
    let listenRanOnDbErr = false;
    await assert.rejects(
      () =>
        startServer({
          connectDB: async () => {
            throw new Error('Atlas auth failed');
          },
          ensureLibraryIndexes: async () => {
            indexRanOnDbErr = true;
          },
          app: {
            listen() {
              listenRanOnDbErr = true;
              return {};
            },
          },
          nodeEnv: 'test',
          registerSignalHandlers: false,
        }),
      /Atlas auth failed/
    );
    assert.equal(indexRanOnDbErr, false);
    assert.equal(listenRanOnDbErr, false);

    // 3. Index initialization failure disconnects DB cleanly without masking index error and skips listen.
    let listenRanOnIdxErr = false;
    let cleanedUpAfterIdxErr = false;
    await assert.rejects(
      () =>
        startServer({
          connectDB: async () => ({ readyState: 1 }),
          ensureLibraryIndexes: async () => {
            throw new Error('Missing partial unique index on resources');
          },
          disconnectDB: async () => {
            cleanedUpAfterIdxErr = true;
            throw new Error('Cleanup warning should not mask primary error');
          },
          app: {
            listen() {
              listenRanOnIdxErr = true;
              return {};
            },
          },
          nodeEnv: 'test',
          registerSignalHandlers: false,
        }),
      /Missing partial unique index on resources/
    );
    assert.equal(listenRanOnIdxErr, false);
    assert.equal(cleanedUpAfterIdxErr, true);

    // 4. HTTP listen error (EADDRINUSE) rejects startServer and runs DB cleanup.
    let cleanedUpAfterListenErr = false;
    await assert.rejects(
      () =>
        startServer({
          connectDB: async () => ({ readyState: 1 }),
          ensureLibraryIndexes: async () => {},
          ensureModerationIndexes: async () => {},
          disconnectDB: async () => {
            cleanedUpAfterListenErr = true;
          },
          app: {
            listen() {
              const emitter = new EventEmitter();
              process.nextTick(() =>
                emitter.emit(
                  'error',
                  Object.assign(new Error('Port in use'), { code: 'EADDRINUSE' })
                )
              );
              return emitter;
            },
          },
          nodeEnv: 'test',
          registerSignalHandlers: false,
        }),
      (err) => err.code === 'EADDRINUSE'
    );
    assert.equal(cleanedUpAfterListenErr, true);

    // 5. Missing DB policy across production, staging, preview, and local/test with explicit opt-in.
    for (const envName of ['production', 'staging', 'preview', 'development']) {
      let listenCalled = false;
      await assert.rejects(
        () =>
          startServer({
            connectDB: async () => null,
            app: {
              listen() {
                listenCalled = true;
                return {};
              },
            },
            nodeEnv: envName,
            registerSignalHandlers: false,
          }),
        /Database connection is required/
      );
      assert.equal(listenCalled, false);
    }

    // Even with allowWithoutDb=true, staging and production MUST fail closed.
    await assert.rejects(
      () =>
        startServer({
          connectDB: async () => null,
          allowWithoutDb: true,
          app: { listen: () => ({}) },
          nodeEnv: 'staging',
          registerSignalHandlers: false,
        }),
      /Database connection is required/
    );

    // Explicit local/test opt-in allows startup while skipping index initialization.
    let skippedIdxInLocal = true;
    const localSrv = await startServer({
      connectDB: async () => null,
      allowWithoutDb: true,
      ensureLibraryIndexes: async () => {
        skippedIdxInLocal = false;
      },
      app: fakeApp,
      port: 0,
      nodeEnv: 'development',
      registerSignalHandlers: false,
    });
    assert.equal(skippedIdxInLocal, true);
    await new Promise((resolve) => localSrv.close(resolve));

    // 6. Graceful shutdown via signal handler closes HTTP server, disconnects DB, removes listeners, and exits cleanly.
    const fakeProcess = new EventEmitter();
    const exitCodes = [];
    let httpClosed = false;
    let dbDisconnected = false;

    const signalApp = {
      listen(_p, cb) {
        const srv = new EventEmitter();
        srv.closeIdleConnections = () => {};
        srv.close = (done) => {
          httpClosed = true;
          srv.emit('close');
          done?.();
        };
        process.nextTick(() => cb?.());
        return srv;
      },
    };

    const sigSrv = await startServer({
      connectDB: async () => ({ readyState: 1 }),
      ensureLibraryIndexes: async () => {},
      ensureModerationIndexes: async () => {},
      disconnectDB: async () => {
        dbDisconnected = true;
      },
      app: signalApp,
      port: 0,
      nodeEnv: 'test',
      process: fakeProcess,
      onExit: (code) => exitCodes.push(code),
    });

    assert.equal(fakeProcess.listenerCount('SIGINT'), 1);
    assert.equal(fakeProcess.listenerCount('SIGTERM'), 1);
    fakeProcess.emit('SIGINT');
    await new Promise((resolve) => setTimeout(resolve, 15));

    assert.equal(httpClosed, true);
    assert.equal(dbDisconnected, true);
    assert.deepEqual(exitCodes, [0]);
    assert.equal(fakeProcess.listenerCount('SIGINT'), 0);
    assert.equal(fakeProcess.listenerCount('SIGTERM'), 0);
    assert.equal(disconnectCount, 0);
    assert.ok(sigSrv);
  });
});
