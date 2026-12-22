import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';

import app from '../src/app.js';
import { ProjectSuggestion } from '../src/modules/buildlab/projectSuggestion.model.js';
import { Project, PROJECT_PROGRESS_STATES } from '../src/modules/buildlab/project.model.js';
import { buildlabValidation } from '../src/modules/buildlab/buildlab.validation.js';
import { createBuildLabService } from '../src/modules/buildlab/buildlab.service.js';
import { createBuildLabController } from '../src/modules/buildlab/buildlab.controller.js';
import { createBuildLabRouter } from '../src/modules/buildlab/buildlab.routes.js';
import { errorHandler } from '../src/shared/errors/errorHandler.js';
import { ROLES } from '../src/shared/constants/roles.js';

const UNIV_A = '675f00000000000000000001';
const UNIV_B = '675f00000000000000000002';
const COURSE_A = '675f00000000000000000021';
const COURSE_B = '675f00000000000000000022';
const TERM_A = '675f00000000000000000041';
const TERM_B = '675f00000000000000000042';
const STUDENT_A = '675f00000000000000000101';
const STUDENT_B = '675f00000000000000000102';
const STUDENT_C = '675f00000000000000000103';
const SUGGESTION_A = '675f00000000000000000201';
const SUGGESTION_B = '675f00000000000000000202';
const SUGGESTION_UNPUBLISHED = '675f00000000000000000203';
const SUGGESTION_ARCHIVED = '675f00000000000000000204';
const SUGGESTION_HIDDEN = '675f00000000000000000205';
const SUGGESTION_OTHER_UNIV = '675f00000000000000000206';

describe('BuildLab ProjectSuggestion model', () => {
  it('uses the documented collection name and enables timestamps', () => {
    assert.equal(ProjectSuggestion.collection.collectionName, 'projectsuggestions');
    assert.equal(ProjectSuggestion.schema.options.timestamps, true);
    assert.ok(ProjectSuggestion.schema.path('createdAt'));
    assert.ok(ProjectSuggestion.schema.path('updatedAt'));
  });

  it('requires universityId, courseId, termId, and content', () => {
    const doc = new ProjectSuggestion({});
    const error = doc.validateSync();

    assert.ok(error);
    assert.ok(error.errors.universityId);
    assert.ok(error.errors.courseId);
    assert.ok(error.errors.termId);
    assert.ok(error.errors.content);
  });

  it('rejects whitespace-only content after trimming', () => {
    const doc = new ProjectSuggestion({
      universityId: UNIV_A,
      courseId: COURSE_A,
      termId: TERM_A,
      content: '   ',
    });
    const error = doc.validateSync();

    assert.ok(error);
    assert.ok(error.errors.content);
  });

  it('applies documented defaults for valid suggestions', () => {
    const doc = new ProjectSuggestion({
      universityId: UNIV_A,
      courseId: COURSE_A,
      termId: TERM_A,
      content: '  Build a campus study planner REST API  ',
    });
    const error = doc.validateSync();

    assert.equal(error, undefined);
    assert.equal(doc.content, 'Build a campus study planner REST API');
    assert.equal(doc.isPublished, false);
    assert.equal(doc.isAIGenerated, true);
    assert.equal(doc.isArchived, false);
    assert.equal(doc.isHidden, false);
  });

  it('marks universityId as immutable and sets schema refs', () => {
    const universityPath = ProjectSuggestion.schema.path('universityId');
    const coursePath = ProjectSuggestion.schema.path('courseId');
    const termPath = ProjectSuggestion.schema.path('termId');

    assert.equal(universityPath.options.immutable, true);
    assert.equal(universityPath.options.ref, 'University');
    assert.equal(coursePath.options.ref, 'Course');
    assert.equal(termPath.options.ref, 'Term');
  });

  it('defines university-scoped query indexes without restricting one suggestion per course/term', () => {
    const indexes = ProjectSuggestion.schema.indexes();

    assert.ok(
      indexes.some(
        ([fields, opts]) =>
          fields.universityId === 1 &&
          fields.courseId === 1 &&
          fields.termId === 1 &&
          !opts.unique
      )
    );

    assert.ok(
      indexes.some(
        ([fields]) =>
          fields.universityId === 1 &&
          fields.termId === 1 &&
          fields.isPublished === 1 &&
          fields.isArchived === 1 &&
          fields.isHidden === 1
      )
    );
  });
});

describe('BuildLab Project model', () => {
  it('uses the documented collection name and enables timestamps', () => {
    assert.equal(Project.collection.collectionName, 'projects');
    assert.equal(Project.schema.options.timestamps, true);
    assert.ok(Project.schema.path('createdAt'));
    assert.ok(Project.schema.path('updatedAt'));
  });

  it('requires universityId, studentId, and suggestionId', () => {
    const doc = new Project({});
    const error = doc.validateSync();

    assert.ok(error);
    assert.ok(error.errors.universityId);
    assert.ok(error.errors.studentId);
    assert.ok(error.errors.suggestionId);
  });

  it('applies documented defaults for a valid project', () => {
    const doc = new Project({
      universityId: UNIV_A,
      studentId: STUDENT_A,
      suggestionId: SUGGESTION_A,
    });
    const error = doc.validateSync();

    assert.equal(error, undefined);
    assert.equal(doc.progress, 'not_started');
    assert.equal(doc.githubUrl, '');
  });

  it('accepts all documented progress enum states and rejects invalid ones', () => {
    for (const progress of PROJECT_PROGRESS_STATES) {
      const doc = new Project({
        universityId: UNIV_A,
        studentId: STUDENT_A,
        suggestionId: SUGGESTION_A,
        progress,
      });
      assert.equal(doc.validateSync(), undefined);
    }

    const invalidDoc = new Project({
      universityId: UNIV_A,
      studentId: STUDENT_A,
      suggestionId: SUGGESTION_A,
      progress: 'archived',
    });
    const error = invalidDoc.validateSync();
    assert.ok(error);
    assert.ok(error.errors.progress);
  });

  it('accepts valid HTTPS GitHub repository URLs and rejects invalid URLs', () => {
    const validUrls = [
      '',
      'https://github.com/kalid/campus-planner',
      'https://www.github.com/kalid-dev/nexora_api/',
      'https://github.com/kalid/nexora.git',
    ];

    for (const githubUrl of validUrls) {
      const doc = new Project({
        universityId: UNIV_A,
        studentId: STUDENT_A,
        suggestionId: SUGGESTION_A,
        githubUrl,
      });
      assert.equal(doc.validateSync(), undefined, `Expected valid URL: ${githubUrl}`);
    }

    const invalidUrls = [
      'http://github.com/kalid/repo',
      'https://gitlab.com/kalid/repo',
      'https://github.com/kalid',
      'javascript:alert(1)',
      'not-a-url',
    ];

    for (const githubUrl of invalidUrls) {
      const doc = new Project({
        universityId: UNIV_A,
        studentId: STUDENT_A,
        suggestionId: SUGGESTION_A,
        githubUrl,
      });
      const error = doc.validateSync();
      assert.ok(error, `Expected invalid URL: ${githubUrl}`);
      assert.ok(error.errors.githubUrl);
    }
  });

  it('marks universityId, studentId, and suggestionId as immutable and sets schema refs', () => {
    const universityPath = Project.schema.path('universityId');
    const studentPath = Project.schema.path('studentId');
    const suggestionPath = Project.schema.path('suggestionId');

    assert.equal(universityPath.options.immutable, true);
    assert.equal(universityPath.options.ref, 'University');
    assert.equal(studentPath.options.immutable, true);
    assert.equal(studentPath.options.ref, 'User');
    assert.equal(suggestionPath.options.immutable, true);
    assert.equal(suggestionPath.options.ref, 'ProjectSuggestion');
  });

  it('enforces BL-04 unique compound index on (studentId, suggestionId) and university query index', () => {
    const indexes = Project.schema.indexes();

    assert.ok(
      indexes.some(
        ([fields, opts]) =>
          fields.studentId === 1 &&
          fields.suggestionId === 1 &&
          Object.keys(fields).length === 2 &&
          opts.unique === true
      )
    );

    assert.ok(
      indexes.some(
        ([fields]) =>
          fields.universityId === 1 && fields.studentId === 1 && fields.updatedAt === -1
      )
    );
  });
});

// --- Phase 2: Validation, Service, Route & Isolation Helpers ---

function createMemoryModel(initialDocs = [], { uniqueKeys = [], defaults = {}, onCreate } = {}) {
  const store = initialDocs.map((doc) => ({ ...doc }));
  let seq = 1;

  function makeId() {
    return `675f0000000000000000${String(seq++).padStart(4, '0')}`;
  }

  function matches(doc, filter = {}) {
    return Object.entries(filter).every(([key, expected]) => String(doc[key]) === String(expected));
  }

  function assertUnique(candidate) {
    for (const keySet of uniqueKeys) {
      const duplicate = store.find((doc) =>
        keySet.every((key) => String(doc[key]) === String(candidate[key]))
      );
      if (duplicate) {
        const err = new Error('Duplicate key error');
        err.code = 11000;
        throw err;
      }
    }
  }

  return {
    store,
    find(filter = {}) {
      let result = store.filter((doc) => matches(doc, filter)).map((doc) => ({ ...doc }));
      const chain = {
        sort(sortSpec = {}) {
          const [[field, dir]] = Object.entries(sortSpec);
          if (field) {
            result.sort((a, b) => {
              const av = a[field] instanceof Date ? a[field].getTime() : a[field];
              const bv = b[field] instanceof Date ? b[field].getTime() : b[field];
              if (av === bv) return 0;
              return av > bv ? dir : -dir;
            });
          }
          return chain;
        },
        skip(count = 0) {
          result = result.slice(count);
          return chain;
        },
        limit(count) {
          if (count !== undefined) {
            result = result.slice(0, count);
          }
          return Promise.resolve(result);
        },
        then(resolve, reject) {
          return Promise.resolve(result).then(resolve, reject);
        },
      };
      return chain;
    },
    async countDocuments(filter = {}) {
      return store.filter((doc) => matches(doc, filter)).length;
    },
    async findOne(filter = {}) {
      const found = store.find((doc) => matches(doc, filter));
      return found ? { ...found } : null;
    },
    async create(payload) {
      if (onCreate) {
        await onCreate(payload);
      }
      const now = new Date();
      const doc = {
        _id: payload._id || makeId(),
        ...defaults,
        ...payload,
        createdAt: now,
        updatedAt: now,
      };
      assertUnique(doc);
      store.push(doc);
      return { ...doc };
    },
    async findOneAndUpdate(filter, update) {
      const idx = store.findIndex((doc) => matches(doc, filter));
      if (idx === -1) {
        return null;
      }
      const updated = {
        ...store[idx],
        ...(update?.$set || {}),
        updatedAt: new Date(Date.now() + 1000),
      };
      store[idx] = updated;
      return { ...updated };
    },
  };
}

function seedSuggestions() {
  const baseTime = Date.parse('2026-10-01T08:00:00.000Z');
  return [
    {
      _id: SUGGESTION_A,
      universityId: UNIV_A,
      courseId: COURSE_A,
      termId: TERM_A,
      content: 'Course tracker REST API',
      isPublished: true,
      isAIGenerated: true,
      isArchived: false,
      isHidden: false,
      createdAt: new Date(baseTime + 1000),
      updatedAt: new Date(baseTime + 1000),
    },
    {
      _id: SUGGESTION_B,
      universityId: UNIV_A,
      courseId: COURSE_B,
      termId: TERM_B,
      content: 'CLI study schedule optimizer',
      isPublished: true,
      isAIGenerated: true,
      isArchived: false,
      isHidden: false,
      createdAt: new Date(baseTime + 2000),
      updatedAt: new Date(baseTime + 2000),
    },
    {
      _id: SUGGESTION_UNPUBLISHED,
      universityId: UNIV_A,
      courseId: COURSE_A,
      termId: TERM_A,
      content: 'Draft suggestion',
      isPublished: false,
      isAIGenerated: true,
      isArchived: false,
      isHidden: false,
      createdAt: new Date(baseTime + 3000),
      updatedAt: new Date(baseTime + 3000),
    },
    {
      _id: SUGGESTION_ARCHIVED,
      universityId: UNIV_A,
      courseId: COURSE_A,
      termId: TERM_A,
      content: 'Archived suggestion',
      isPublished: true,
      isAIGenerated: true,
      isArchived: true,
      isHidden: false,
      createdAt: new Date(baseTime + 4000),
      updatedAt: new Date(baseTime + 4000),
    },
    {
      _id: SUGGESTION_HIDDEN,
      universityId: UNIV_A,
      courseId: COURSE_A,
      termId: TERM_A,
      content: 'Hidden suggestion',
      isPublished: true,
      isAIGenerated: true,
      isArchived: false,
      isHidden: true,
      createdAt: new Date(baseTime + 5000),
      updatedAt: new Date(baseTime + 5000),
    },
    {
      _id: SUGGESTION_OTHER_UNIV,
      universityId: UNIV_B,
      courseId: COURSE_A,
      termId: TERM_A,
      content: 'Other university suggestion',
      isPublished: true,
      isAIGenerated: true,
      isArchived: false,
      isHidden: false,
      createdAt: new Date(baseTime + 6000),
      updatedAt: new Date(baseTime + 6000),
    },
  ];
}

function createBuildLabFixtures(projectOverrides = {}) {
  const ProjectSuggestionModel = createMemoryModel(seedSuggestions());
  const ProjectModel = createMemoryModel([], {
    uniqueKeys: [['studentId', 'suggestionId']],
    defaults: { progress: 'not_started', githubUrl: '' },
    ...projectOverrides,
  });
  const service = createBuildLabService({
    ProjectSuggestion: ProjectSuggestionModel,
    Project: ProjectModel,
  });
  return { ProjectSuggestionModel, ProjectModel, service };
}

function createBuildLabTestApp(service) {
  const testUsers = {
    studentA: { userId: STUDENT_A, role: ROLES.STUDENT, universityId: UNIV_A },
    studentB: { userId: STUDENT_B, role: ROLES.STUDENT, universityId: UNIV_A },
    studentC: { userId: STUDENT_C, role: ROLES.STUDENT, universityId: UNIV_B },
    noUniversity: { userId: STUDENT_A, role: ROLES.STUDENT },
    unknownRole: { userId: STUDENT_A, role: 'guest', universityId: UNIV_A },
  };

  const testApp = express();
  testApp.use(express.json());
  testApp.use((req, _res, next) => {
    const userKey = req.get('x-test-user');
    if (userKey && testUsers[userKey]) {
      req.user = testUsers[userKey];
    }
    next();
  });
  testApp.use('/api/v1/buildlab', createBuildLabRouter(createBuildLabController(service)));
  testApp.use(errorHandler);
  return testApp;
}

async function withHttpServer(expressApp, fn) {
  const server = await new Promise((resolve, reject) => {
    const instance = expressApp.listen(0, '127.0.0.1', () => resolve(instance));
    instance.once('error', reject);
  });

  try {
    const { port } = server.address();
    return await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise((resolve, reject) => {
      server.close((err) => (err ? reject(err) : resolve()));
    });
  }
}

async function requestJson(baseUrl, path, { method = 'GET', body, user } = {}) {
  const headers = {};
  if (body !== undefined) {
    headers['content-type'] = 'application/json';
  }
  if (user) {
    headers['x-test-user'] = user;
  }

  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });

  return {
    status: response.status,
    json: await response.json(),
  };
}

describe('BuildLab validation schemas', () => {
  it('validates listSuggestions query defaults and rejects unknown fields', () => {
    const valid = buildlabValidation.listSuggestions.safeParse({
      query: { courseId: COURSE_A },
    });
    assert.equal(valid.success, true);
    assert.equal(valid.data.query.page, 1);
    assert.equal(valid.data.query.limit, 10);
    assert.equal(valid.data.query.order, 'desc');

    const invalid = buildlabValidation.listSuggestions.safeParse({
      query: { isPublished: 'false' },
    });
    assert.equal(invalid.success, false);
  });

  it('rejects client-supplied identity fields and invalid URLs on createProject', () => {
    assert.equal(
      buildlabValidation.createProject.safeParse({
        body: { suggestionId: SUGGESTION_A, universityId: UNIV_B },
      }).success,
      false
    );
    assert.equal(
      buildlabValidation.createProject.safeParse({
        body: { suggestionId: SUGGESTION_A, studentId: STUDENT_B },
      }).success,
      false
    );
    assert.equal(
      buildlabValidation.createProject.safeParse({
        body: { suggestionId: SUGGESTION_A, githubUrl: 'http://github.com/kalid/repo' },
      }).success,
      false
    );
    assert.equal(
      buildlabValidation.createProject.safeParse({
        body: { suggestionId: 'not-an-object-id' },
      }).success,
      false
    );
  });

  it('rejects empty body, immutable fields, and invalid progress on updateProject', () => {
    assert.equal(
      buildlabValidation.updateProject.safeParse({
        params: { id: SUGGESTION_A },
        body: {},
      }).success,
      false
    );
    assert.equal(
      buildlabValidation.updateProject.safeParse({
        params: { id: SUGGESTION_A },
        body: { suggestionId: SUGGESTION_B },
      }).success,
      false
    );
    assert.equal(
      buildlabValidation.updateProject.safeParse({
        params: { id: SUGGESTION_A },
        body: { progress: 'paused' },
      }).success,
      false
    );
    assert.equal(
      buildlabValidation.updateProject.safeParse({
        params: { id: SUGGESTION_A },
        body: { progress: 'completed', githubUrl: 'https://github.com/kalid/nexora' },
      }).success,
      true
    );
  });
});

describe('BuildLab service', () => {
  it('lists only published, non-archived, non-hidden suggestions for the caller university', async () => {
    const { service } = createBuildLabFixtures();

    const all = await service.listSuggestions({}, UNIV_A);
    assert.equal(all.meta.total, 2);
    assert.deepEqual(
      all.items.map((item) => item._id),
      [SUGGESTION_B, SUGGESTION_A]
    );

    const filtered = await service.listSuggestions({ courseId: COURSE_A, termId: TERM_A }, UNIV_A);
    assert.equal(filtered.meta.total, 1);
    assert.equal(filtered.items[0]._id, SUGGESTION_A);

    const otherUniv = await service.listSuggestions({}, UNIV_B);
    assert.equal(otherUniv.meta.total, 1);
    assert.equal(otherUniv.items[0]._id, SUGGESTION_OTHER_UNIV);
  });

  it('fails closed when universityId or studentId is missing', async () => {
    const { service } = createBuildLabFixtures();

    await assert.rejects(() => service.listSuggestions({}, ''), {
      code: 'UNIVERSITY_SCOPE_REQUIRED',
      statusCode: 403,
    });
    await assert.rejects(
      () => service.startProject({ suggestionId: SUGGESTION_A }, { universityId: UNIV_A }),
      { code: 'UNAUTHENTICATED', statusCode: 401 }
    );
    await assert.rejects(
      () => service.listMyProjects({}, { studentId: STUDENT_A }),
      { code: 'UNIVERSITY_SCOPE_REQUIRED', statusCode: 403 }
    );
  });

  it('starts a project, enforces BL-04 duplicate prevention, and blocks invalid targets', async () => {
    const { service } = createBuildLabFixtures();
    const studentACtx = { universityId: UNIV_A, studentId: STUDENT_A };

    const created = await service.startProject(
      { suggestionId: SUGGESTION_A, githubUrl: 'https://github.com/kalid/tracker' },
      studentACtx
    );
    assert.equal(created.universityId, UNIV_A);
    assert.equal(created.studentId, STUDENT_A);
    assert.equal(created.suggestionId, SUGGESTION_A);
    assert.equal(created.progress, 'not_started');
    assert.equal(created.githubUrl, 'https://github.com/kalid/tracker');

    // Duplicate project for same student & suggestion is rejected with 409
    await assert.rejects(() => service.startProject({ suggestionId: SUGGESTION_A }, studentACtx), {
      code: 'PROJECT_ALREADY_EXISTS',
      statusCode: 409,
    });

    // Another student in the same university CAN start a project on the same suggestion
    const studentBProject = await service.startProject(
      { suggestionId: SUGGESTION_A },
      { universityId: UNIV_A, studentId: STUDENT_B }
    );
    assert.equal(studentBProject.studentId, STUDENT_B);

    // Unpublished, archived, hidden, and cross-university suggestions all return 404
    for (const blockedId of [
      SUGGESTION_UNPUBLISHED,
      SUGGESTION_ARCHIVED,
      SUGGESTION_HIDDEN,
      SUGGESTION_OTHER_UNIV,
    ]) {
      await assert.rejects(() => service.startProject({ suggestionId: blockedId }, studentACtx), {
        code: 'SUGGESTION_NOT_FOUND',
        statusCode: 404,
      });
    }
  });

  it('maps Mongo duplicate key (11000) races to 409 PROJECT_ALREADY_EXISTS', async () => {
    const { service } = createBuildLabFixtures({
      onCreate: async () => {
        const err = new Error('E11000 duplicate key error');
        err.code = 11000;
        throw err;
      },
    });

    await assert.rejects(
      () =>
        service.startProject(
          { suggestionId: SUGGESTION_A },
          { universityId: UNIV_A, studentId: STUDENT_A }
        ),
      { code: 'PROJECT_ALREADY_EXISTS', statusCode: 409 }
    );
  });

  it('rejects direct-service attempts to pass universityId or studentId', async () => {
    const { service } = createBuildLabFixtures();

    await assert.rejects(
      () =>
        service.startProject(
          { suggestionId: SUGGESTION_A, universityId: UNIV_B },
          { universityId: UNIV_A, studentId: STUDENT_A }
        ),
      { code: 'VALIDATION_ERROR', statusCode: 400 }
    );
    await assert.rejects(
      () =>
        service.startProject(
          { suggestionId: SUGGESTION_A, studentId: STUDENT_B },
          { universityId: UNIV_A, studentId: STUDENT_A }
        ),
      { code: 'VALIDATION_ERROR', statusCode: 400 }
    );
  });

  it('lists and updates only the authenticated student own projects within their university', async () => {
    const { service } = createBuildLabFixtures();
    const studentACtx = { universityId: UNIV_A, studentId: STUDENT_A };
    const studentBCtx = { universityId: UNIV_A, studentId: STUDENT_B };
    const studentCCtx = { universityId: UNIV_B, studentId: STUDENT_C };

    const projectA1 = await service.startProject({ suggestionId: SUGGESTION_A }, studentACtx);
    await service.startProject({ suggestionId: SUGGESTION_B, progress: 'in_progress' }, studentACtx);
    await service.startProject({ suggestionId: SUGGESTION_A }, studentBCtx);

    const mine = await service.listMyProjects({}, studentACtx);
    assert.equal(mine.meta.total, 2);
    assert.ok(mine.items.every((item) => item.studentId === STUDENT_A && item.universityId === UNIV_A));

    const inProgress = await service.listMyProjects({ progress: 'in_progress' }, studentACtx);
    assert.equal(inProgress.meta.total, 1);
    assert.equal(inProgress.items[0].suggestionId, SUGGESTION_B);

    const updated = await service.updateProject(
      projectA1._id,
      { progress: 'completed', githubUrl: 'https://github.com/kalid/finished' },
      studentACtx
    );
    assert.equal(updated.progress, 'completed');
    assert.equal(updated.githubUrl, 'https://github.com/kalid/finished');

    // Clearing optional githubUrl with empty string succeeds
    const cleared = await service.updateProject(projectA1._id, { githubUrl: '' }, studentACtx);
    assert.equal(cleared.githubUrl, '');

    // Another student (same university) or another university cannot update Student A's project
    await assert.rejects(
      () => service.updateProject(projectA1._id, { progress: 'in_progress' }, studentBCtx),
      { code: 'PROJECT_NOT_FOUND', statusCode: 404 }
    );
    await assert.rejects(
      () => service.updateProject(projectA1._id, { progress: 'in_progress' }, studentCCtx),
      { code: 'PROJECT_NOT_FOUND', statusCode: 404 }
    );
  });
});

describe('BuildLab HTTP routes and middleware', () => {
  it('enforces fail-closed auth, university scope, and role checks', async () => {
    const { service } = createBuildLabFixtures();
    const testApp = createBuildLabTestApp(service);

    await withHttpServer(testApp, async (baseUrl) => {
      const unauth = await requestJson(baseUrl, '/api/v1/buildlab/suggestions');
      assert.equal(unauth.status, 401);
      assert.equal(unauth.json.error.code, 'UNAUTHENTICATED');

      const noUniv = await requestJson(baseUrl, '/api/v1/buildlab/suggestions', {
        user: 'noUniversity',
      });
      assert.equal(noUniv.status, 403);
      assert.equal(noUniv.json.error.code, 'UNIVERSITY_SCOPE_REQUIRED');

      const badRole = await requestJson(baseUrl, '/api/v1/buildlab/suggestions', {
        user: 'unknownRole',
      });
      assert.equal(badRole.status, 403);
      assert.equal(badRole.json.error.code, 'FORBIDDEN');
    });
  });

  it('rejects forged universityId or studentId in query or body', async () => {
    const { service } = createBuildLabFixtures();
    const testApp = createBuildLabTestApp(service);

    await withHttpServer(testApp, async (baseUrl) => {
      const querySpoof = await requestJson(
        baseUrl,
        `/api/v1/buildlab/suggestions?universityId=${UNIV_B}`,
        { user: 'studentA' }
      );
      assert.equal(querySpoof.status, 400);
      assert.equal(querySpoof.json.error.code, 'VALIDATION_ERROR');

      const bodyUnivSpoof = await requestJson(baseUrl, '/api/v1/buildlab/projects', {
        method: 'POST',
        user: 'studentA',
        body: { suggestionId: SUGGESTION_A, universityId: UNIV_B },
      });
      assert.equal(bodyUnivSpoof.status, 400);
      assert.equal(bodyUnivSpoof.json.error.code, 'VALIDATION_ERROR');

      const bodyStudentSpoof = await requestJson(baseUrl, '/api/v1/buildlab/projects', {
        method: 'POST',
        user: 'studentA',
        body: { suggestionId: SUGGESTION_A, studentId: STUDENT_B },
      });
      assert.equal(bodyStudentSpoof.status, 400);
      assert.equal(bodyStudentSpoof.json.error.code, 'VALIDATION_ERROR');
    });
  });

  it('handles full student workflow across all four documented endpoints', async () => {
    const { service } = createBuildLabFixtures();
    const testApp = createBuildLabTestApp(service);

    await withHttpServer(testApp, async (baseUrl) => {
      // GET /api/v1/buildlab/suggestions
      const suggestionsRes = await requestJson(baseUrl, '/api/v1/buildlab/suggestions', {
        user: 'studentA',
      });
      assert.equal(suggestionsRes.status, 200);
      assert.equal(suggestionsRes.json.success, true);
      assert.equal(suggestionsRes.json.meta.total, 2);

      // POST /api/v1/buildlab/projects
      const createRes = await requestJson(baseUrl, '/api/v1/buildlab/projects', {
        method: 'POST',
        user: 'studentA',
        body: { suggestionId: SUGGESTION_A },
      });
      assert.equal(createRes.status, 201);
      assert.equal(createRes.json.success, true);
      assert.equal(createRes.json.data.studentId, STUDENT_A);
      assert.equal(createRes.json.data.universityId, UNIV_A);
      const projectId = createRes.json.data._id;

      // Duplicate POST -> 409
      const dupRes = await requestJson(baseUrl, '/api/v1/buildlab/projects', {
        method: 'POST',
        user: 'studentA',
        body: { suggestionId: SUGGESTION_A },
      });
      assert.equal(dupRes.status, 409);
      assert.equal(dupRes.json.error.code, 'PROJECT_ALREADY_EXISTS');

      // GET /api/v1/buildlab/projects/me (isolated per student)
      const myProjectsA = await requestJson(baseUrl, '/api/v1/buildlab/projects/me', {
        user: 'studentA',
      });
      assert.equal(myProjectsA.status, 200);
      assert.equal(myProjectsA.json.meta.total, 1);

      const myProjectsB = await requestJson(baseUrl, '/api/v1/buildlab/projects/me', {
        user: 'studentB',
      });
      assert.equal(myProjectsB.status, 200);
      assert.equal(myProjectsB.json.meta.total, 0);

      // PATCH /api/v1/buildlab/projects/:id (owner succeeds, others get 404)
      const patchRes = await requestJson(baseUrl, `/api/v1/buildlab/projects/${projectId}`, {
        method: 'PATCH',
        user: 'studentA',
        body: { progress: 'in_progress', githubUrl: 'https://github.com/kalid/nexora' },
      });
      assert.equal(patchRes.status, 200);
      assert.equal(patchRes.json.data.progress, 'in_progress');
      assert.equal(patchRes.json.data.githubUrl, 'https://github.com/kalid/nexora');

      const otherStudentPatch = await requestJson(
        baseUrl,
        `/api/v1/buildlab/projects/${projectId}`,
        {
          method: 'PATCH',
          user: 'studentB',
          body: { progress: 'completed' },
        }
      );
      assert.equal(otherStudentPatch.status, 404);
      assert.equal(otherStudentPatch.json.error.code, 'PROJECT_NOT_FOUND');

      const otherUnivPatch = await requestJson(
        baseUrl,
        `/api/v1/buildlab/projects/${projectId}`,
        {
          method: 'PATCH',
          user: 'studentC',
          body: { progress: 'completed' },
        }
      );
      assert.equal(otherUnivPatch.status, 404);
      assert.equal(otherUnivPatch.json.error.code, 'PROJECT_NOT_FOUND');
    });
  });

  it('mounts BuildLab routes on app.js and fails closed while authMiddleware is a placeholder', async () => {
    await withHttpServer(app, async (baseUrl) => {
      const res = await requestJson(baseUrl, '/api/v1/buildlab/suggestions');
      assert.equal(res.status, 401);
      assert.equal(res.json.success, false);
      assert.equal(res.json.error.code, 'UNAUTHENTICATED');
    });
  });
});
