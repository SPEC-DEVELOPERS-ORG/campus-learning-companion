import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';

import app from '../src/app.js';
import { ProjectSuggestion } from '../src/modules/buildlab/projectSuggestion.model.js';
import { Project, PROJECT_PROGRESS_STATES } from '../src/modules/buildlab/project.model.js';
import { buildlabValidation } from '../src/modules/buildlab/buildlab.validation.js';
import {
  buildSuggestionPrompt,
  createBuildLabService,
} from '../src/modules/buildlab/buildlab.service.js';
import { createBuildLabGenerationJob } from '../src/modules/buildlab/buildlab.job.js';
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
    return Object.entries(filter).every(([key, expected]) => {
      if (expected && typeof expected === 'object' && '$ne' in expected) {
        return String(doc[key]) !== String(expected.$ne);
      }
      return String(doc[key]) === String(expected);
    });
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
    async updateMany(filter, update) {
      let modifiedCount = 0;
      for (let i = 0; i < store.length; i += 1) {
        if (matches(store[i], filter)) {
          store[i] = {
            ...store[i],
            ...(update?.$set || {}),
            updatedAt: new Date(Date.now() + 1000),
          };
          modifiedCount += 1;
        }
      }
      return { modifiedCount };
    },
    async deleteOne() {
      throw new Error('BL-06 violation: deleteOne must never be called on suggestions');
    },
    async deleteMany() {
      throw new Error('BL-06 violation: deleteMany must never be called on suggestions');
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

// --- Phase 3: AI Project Suggestion Generation & Scheduled Job ---

function createPhase3Logger() {
  const entries = { info: [], warn: [], error: [] };
  return {
    entries,
    info(message, meta = {}) {
      entries.info.push({ message, meta });
    },
    warn(message, meta = {}) {
      entries.warn.push({ message, meta });
    },
    error(message, meta = {}) {
      entries.error.push({ message, meta });
    },
  };
}

function createFakeAcademicService({ terms = [], courses = [] } = {}) {
  return {
    async listTerms(query = {}, universityId) {
      const filtered = terms.filter((term) => {
        if (String(term.universityId) !== String(universityId)) return false;
        if (query.isCurrent === 'true' && !term.isCurrent) return false;
        if (query.isCurrent === 'false' && term.isCurrent) return false;
        return true;
      });
      return {
        items: filtered.slice(0, query.limit || 10),
        meta: { page: 1, limit: query.limit || 10, total: filtered.length, totalPages: 1 },
      };
    },
    async getTermById(termId, universityId) {
      const found = terms.find(
        (term) => String(term._id) === String(termId) && String(term.universityId) === String(universityId)
      );
      if (!found) {
        const err = new Error('Term not found');
        err.statusCode = 404;
        err.code = 'TERM_NOT_FOUND';
        throw err;
      }
      return found;
    },
    async listCourses(query = {}, universityId) {
      const filtered = courses.filter(
        (course) => String(course.universityId) === String(universityId)
      );
      const page = query.page || 1;
      const limit = query.limit || 10;
      const total = filtered.length;
      const totalPages = total === 0 ? 0 : Math.ceil(total / limit);
      const start = (page - 1) * limit;
      return {
        items: filtered.slice(start, start + limit),
        meta: { page, limit, total, totalPages },
      };
    },
  };
}

describe('BuildLab Phase 3 — AI suggestion generation and job', () => {
  const ACTIVE_TERM = {
    _id: TERM_A,
    universityId: UNIV_A,
    label: '2026 Semester 1',
    startDate: new Date('2026-09-01T00:00:00.000Z'),
    endDate: new Date('2027-01-31T23:59:59.000Z'),
    isCurrent: true,
  };
  const OLD_TERM = {
    _id: TERM_B,
    universityId: UNIV_A,
    label: '2025 Semester 2',
    startDate: new Date('2026-02-01T00:00:00.000Z'),
    endDate: new Date('2026-06-30T23:59:59.000Z'),
    isCurrent: false,
  };
  const DURING_TERM = new Date('2026-10-15T12:00:00.000Z');
  const BEFORE_TERM = new Date('2026-08-15T12:00:00.000Z');
  const AFTER_TERM = new Date('2027-02-15T12:00:00.000Z');

  it('builds a prompt from course name and outline and enforces individual MVP scope', () => {
    const prompt = buildSuggestionPrompt({
      name: 'Software Engineering',
      outline: '  Requirements, architecture, testing, deployment  ',
    });

    assert.ok(prompt.includes('Software Engineering'));
    assert.ok(prompt.includes('Requirements, architecture, testing, deployment'));
    assert.ok(prompt.includes('individual'));
    assert.ok(prompt.includes('plain text'));
  });

  it('generates and publishes plain-text AI suggestions at semester start and archives old ones', async () => {
    const prompts = [];
    const oldActive = {
      _id: SUGGESTION_A,
      universityId: UNIV_A,
      courseId: COURSE_A,
      termId: OLD_TERM._id,
      content: 'Old semester project',
      isPublished: true,
      isAIGenerated: true,
      isArchived: false,
      isHidden: false,
    };
    const otherUnivSuggestion = {
      _id: SUGGESTION_OTHER_UNIV,
      universityId: UNIV_B,
      courseId: COURSE_A,
      termId: OLD_TERM._id,
      content: 'University B project',
      isPublished: true,
      isAIGenerated: true,
      isArchived: false,
      isHidden: false,
    };

    const ProjectSuggestionModel = createMemoryModel([oldActive, otherUnivSuggestion]);
    const academicService = createFakeAcademicService({
      terms: [ACTIVE_TERM],
      courses: [
        {
          _id: COURSE_A,
          universityId: UNIV_A,
          code: 'SE101',
          name: 'Software Engineering',
          outline: 'Requirements, design patterns, REST APIs, testing.',
        },
        {
          _id: COURSE_B,
          universityId: UNIV_A,
          code: 'CS202',
          name: 'Database Systems',
          outline: 'ER modeling, normalization, indexing, transactions.',
        },
      ],
    });
    const aiAdapter = {
      resolveProvider: () => ({
        name: 'mock',
        async generateAnswer({ question }) {
          prompts.push(question);
          return `  Project idea generated for: ${question.split('Course Name: ')[1].split('\n')[0]}  `;
        },
      }),
    };
    const log = createPhase3Logger();
    const service = createBuildLabService({
      ProjectSuggestion: ProjectSuggestionModel,
      Project: createMemoryModel(),
      academicService,
      aiAdapter,
      logger: log,
    });

    const summary = await service.generateSuggestionsForTerm({
      universityId: UNIV_A,
      now: DURING_TERM,
      pageSize: 1, // Forces multi-page fetch across both courses
    });

    assert.equal(summary.status, 'completed');
    assert.equal(summary.termId, TERM_A);
    assert.equal(summary.publishedForTerm, true);
    assert.equal(summary.generated, 2);
    assert.equal(summary.published, 2);
    assert.equal(summary.archivedCount, 1);
    assert.equal(summary.skippedExisting, 0);
    assert.equal(summary.flaggedCourses.length, 0);
    assert.equal(summary.failed.length, 0);
    assert.equal(prompts.length, 2);

    const newForCourseA = ProjectSuggestionModel.store.find(
      (doc) => doc.universityId === UNIV_A && doc.courseId === COURSE_A && doc.termId === TERM_A
    );
    assert.ok(newForCourseA);
    assert.equal(newForCourseA.isAIGenerated, true);
    assert.equal(newForCourseA.isPublished, true);
    assert.equal(newForCourseA.isArchived, false);
    assert.equal(newForCourseA.isHidden, false);
    assert.equal(newForCourseA.content, 'Project idea generated for: Software Engineering');

    // Old suggestion in same university was archived (NOT deleted)
    const oldAfter = ProjectSuggestionModel.store.find((doc) => doc._id === SUGGESTION_A);
    assert.ok(oldAfter);
    assert.equal(oldAfter.isArchived, true);

    // University B suggestion was completely untouched
    const univBAfter = ProjectSuggestionModel.store.find(
      (doc) => doc._id === SUGGESTION_OTHER_UNIV
    );
    assert.equal(univBAfter.isArchived, false);
  });

  it('skips empty and whitespace-only outlines, flags them, and makes zero AI calls', async () => {
    let aiCalls = 0;
    const oldActive = {
      _id: SUGGESTION_A,
      universityId: UNIV_A,
      courseId: COURSE_A,
      termId: OLD_TERM._id,
      content: 'Keep me active',
      isPublished: true,
      isAIGenerated: true,
      isArchived: false,
      isHidden: false,
    };

    const ProjectSuggestionModel = createMemoryModel([oldActive]);
    const academicService = createFakeAcademicService({
      terms: [ACTIVE_TERM],
      courses: [
        { _id: COURSE_A, universityId: UNIV_A, code: 'SE101', name: 'Course Empty', outline: '' },
        { _id: COURSE_B, universityId: UNIV_A, code: 'SE102', name: 'Course Spaces', outline: '   \n\t ' },
      ],
    });
    const aiAdapter = {
      resolveProvider: () => ({
        name: 'mock',
        async generateAnswer() {
          aiCalls += 1;
          return 'Should never run';
        },
      }),
    };
    const log = createPhase3Logger();
    const service = createBuildLabService({
      ProjectSuggestion: ProjectSuggestionModel,
      Project: createMemoryModel(),
      academicService,
      aiAdapter,
      logger: log,
    });

    const summary = await service.generateSuggestionsForTerm({
      universityId: UNIV_A,
      now: DURING_TERM,
    });

    assert.equal(aiCalls, 0);
    assert.equal(summary.generated, 0);
    assert.equal(summary.archivedCount, 0);
    assert.equal(summary.flaggedCourses.length, 2);
    assert.deepEqual(
      summary.flaggedCourses.map((c) => c.reason),
      ['EMPTY_OUTLINE', 'EMPTY_OUTLINE']
    );
    assert.equal(log.entries.warn.length, 2);
    // Existing suggestion was NOT archived when course was skipped
    assert.equal(ProjectSuggestionModel.store[0].isArchived, false);
  });

  it('saves drafts before semester start without archiving active suggestions, then promotes at start', async () => {
    let aiCalls = 0;
    const oldActive = {
      _id: SUGGESTION_A,
      universityId: UNIV_A,
      courseId: COURSE_A,
      termId: OLD_TERM._id,
      content: 'Previous term active suggestion',
      isPublished: true,
      isAIGenerated: true,
      isArchived: false,
      isHidden: false,
    };

    const ProjectSuggestionModel = createMemoryModel([oldActive]);
    const academicService = createFakeAcademicService({
      terms: [ACTIVE_TERM],
      courses: [
        {
          _id: COURSE_A,
          universityId: UNIV_A,
          code: 'SE101',
          name: 'Software Engineering',
          outline: 'Architecture and testing',
        },
      ],
    });
    const aiAdapter = {
      resolveProvider: () => ({
        name: 'mock',
        async generateAnswer() {
          aiCalls += 1;
          return 'Draft idea for new term';
        },
      }),
    };
    const service = createBuildLabService({
      ProjectSuggestion: ProjectSuggestionModel,
      Project: createMemoryModel(),
      academicService,
      aiAdapter,
      logger: createPhase3Logger(),
    });

    // Run BEFORE semester start -> creates draft, does NOT publish or archive old term
    const preStart = await service.generateSuggestionsForTerm({
      universityId: UNIV_A,
      now: BEFORE_TERM,
    });
    assert.equal(preStart.publishedForTerm, false);
    assert.equal(preStart.generated, 1);
    assert.equal(preStart.published, 0);
    assert.equal(preStart.archivedCount, 0);
    assert.equal(aiCalls, 1);

    const draft = ProjectSuggestionModel.store.find((doc) => doc.termId === TERM_A);
    assert.equal(draft.isPublished, false);
    assert.equal(ProjectSuggestionModel.store.find((doc) => doc._id === SUGGESTION_A).isArchived, false);

    // Run AT/DURING semester start -> promotes draft without re-calling AI, THEN archives old term
    const atStart = await service.generateSuggestionsForTerm({
      universityId: UNIV_A,
      now: DURING_TERM,
    });
    assert.equal(atStart.publishedForTerm, true);
    assert.equal(atStart.generated, 0);
    assert.equal(atStart.published, 1);
    assert.equal(atStart.archivedCount, 1);
    assert.equal(aiCalls, 1);

    assert.equal(ProjectSuggestionModel.store.find((doc) => doc.termId === TERM_A).isPublished, true);
    assert.equal(ProjectSuggestionModel.store.find((doc) => doc._id === SUGGESTION_A).isArchived, true);
  });

  it('is idempotent on repeated executions during an active term', async () => {
    let aiCalls = 0;
    const ProjectSuggestionModel = createMemoryModel();
    const academicService = createFakeAcademicService({
      terms: [ACTIVE_TERM],
      courses: [
        {
          _id: COURSE_A,
          universityId: UNIV_A,
          code: 'SE101',
          name: 'Algorithms',
          outline: 'Sorting, graphs, dynamic programming',
        },
      ],
    });
    const aiAdapter = {
      resolveProvider: () => ({
        name: 'mock',
        async generateAnswer() {
          aiCalls += 1;
          return 'Build a shortest-path visualizer';
        },
      }),
    };
    const service = createBuildLabService({
      ProjectSuggestion: ProjectSuggestionModel,
      Project: createMemoryModel(),
      academicService,
      aiAdapter,
      logger: createPhase3Logger(),
    });

    const first = await service.generateSuggestionsForTerm({
      universityId: UNIV_A,
      now: DURING_TERM,
    });
    const second = await service.generateSuggestionsForTerm({
      universityId: UNIV_A,
      now: DURING_TERM,
    });

    assert.equal(first.generated, 1);
    assert.equal(second.generated, 0);
    assert.equal(second.skippedExisting, 1);
    assert.equal(aiCalls, 1);
    assert.equal(ProjectSuggestionModel.store.length, 1);
  });

  it('preserves previously published suggestions when AI fails, returns empty text, or adapter is unconfigured', async () => {
    const scenarios = [
      {
        name: 'provider throws',
        aiAdapter: {
          resolveProvider: () => ({
            name: 'nvidia',
            async generateAnswer() {
              throw new Error('Upstream timeout');
            },
          }),
        },
      },
      {
        name: 'provider returns empty string',
        aiAdapter: {
          resolveProvider: () => ({
            name: 'mock',
            async generateAnswer() {
              return '   ';
            },
          }),
        },
      },
      {
        name: 'placeholder adapter without resolveProvider',
        aiAdapter: {},
      },
    ];

    for (const scenario of scenarios) {
      const oldActive = {
        _id: SUGGESTION_A,
        universityId: UNIV_A,
        courseId: COURSE_A,
        termId: OLD_TERM._id,
        content: 'Published suggestion must survive',
        isPublished: true,
        isAIGenerated: true,
        isArchived: false,
        isHidden: false,
      };
      const ProjectSuggestionModel = createMemoryModel([oldActive]);
      const service = createBuildLabService({
        ProjectSuggestion: ProjectSuggestionModel,
        Project: createMemoryModel(),
        academicService: createFakeAcademicService({
          terms: [ACTIVE_TERM],
          courses: [
            {
              _id: COURSE_A,
              universityId: UNIV_A,
              code: 'SE101',
              name: 'Networks',
              outline: 'TCP/IP, HTTP, sockets',
            },
          ],
        }),
        aiAdapter: scenario.aiAdapter,
        logger: createPhase3Logger(),
      });

      const summary = await service.generateSuggestionsForTerm({
        universityId: UNIV_A,
        now: DURING_TERM,
      });

      assert.equal(summary.generated, 0, scenario.name);
      assert.equal(summary.archivedCount, 0, scenario.name);
      assert.equal(summary.failed.length, 1, scenario.name);
      assert.equal(ProjectSuggestionModel.store.length, 1, scenario.name);
      assert.equal(ProjectSuggestionModel.store[0].isArchived, false, scenario.name);
      assert.equal(ProjectSuggestionModel.store[0].isPublished, true, scenario.name);
    }
  });

  it('skips cleanly when no current term exists or the term has already ended', async () => {
    const academicNoTerm = createFakeAcademicService({ terms: [], courses: [] });
    const serviceNoTerm = createBuildLabService({
      ProjectSuggestion: createMemoryModel(),
      Project: createMemoryModel(),
      academicService: academicNoTerm,
      aiAdapter: {},
      logger: createPhase3Logger(),
    });
    const noTermResult = await serviceNoTerm.generateSuggestionsForTerm({
      universityId: UNIV_A,
      now: DURING_TERM,
    });
    assert.equal(noTermResult.status, 'skipped_no_current_term');

    const serviceEnded = createBuildLabService({
      ProjectSuggestion: createMemoryModel(),
      Project: createMemoryModel(),
      academicService: createFakeAcademicService({ terms: [ACTIVE_TERM], courses: [] }),
      aiAdapter: {},
      logger: createPhase3Logger(),
    });
    const endedResult = await serviceEnded.generateSuggestionsForTerm({
      universityId: UNIV_A,
      now: AFTER_TERM,
    });
    assert.equal(endedResult.status, 'skipped_term_ended');
  });

  it('does not archive older suggestions if draft promotion returns null concurrently', async () => {
    const oldActive = {
      _id: SUGGESTION_A,
      universityId: UNIV_A,
      courseId: COURSE_A,
      termId: OLD_TERM._id,
      content: 'Old active suggestion',
      isPublished: true,
      isAIGenerated: true,
      isArchived: false,
      isHidden: false,
    };
    const draft = {
      _id: SUGGESTION_B,
      universityId: UNIV_A,
      courseId: COURSE_A,
      termId: TERM_A,
      content: 'Draft suggestion',
      isPublished: false,
      isAIGenerated: true,
      isArchived: false,
      isHidden: false,
    };

    const ProjectSuggestionModel = createMemoryModel([oldActive, draft]);
    ProjectSuggestionModel.findOneAndUpdate = async () => null;

    const service = createBuildLabService({
      ProjectSuggestion: ProjectSuggestionModel,
      Project: createMemoryModel(),
      academicService: createFakeAcademicService({
        terms: [ACTIVE_TERM],
        courses: [
          {
            _id: COURSE_A,
            universityId: UNIV_A,
            code: 'SE101',
            name: 'Operating Systems',
            outline: 'Processes, scheduling, memory',
          },
        ],
      }),
      aiAdapter: {},
      logger: createPhase3Logger(),
    });

    const summary = await service.generateSuggestionsForTerm({
      universityId: UNIV_A,
      now: DURING_TERM,
    });

    assert.equal(summary.published, 0);
    assert.equal(summary.archivedCount, 0);
    assert.equal(summary.skippedExisting, 1);
    assert.equal(ProjectSuggestionModel.store.find((doc) => doc._id === SUGGESTION_A).isArchived, false);
  });

  it('runs the scheduler-independent job across universities and isolates failures', async () => {
    const calls = [];
    const job = createBuildLabGenerationJob({
      listUniversityIds: async () => [UNIV_A, UNIV_B, UNIV_A],
      logger: createPhase3Logger(),
      service: {
        async generateSuggestionsForTerm({ universityId }) {
          calls.push(universityId);
          if (universityId === UNIV_B) {
            throw new Error('University B failure');
          }
          return { universityId, status: 'completed', generated: 1 };
        },
      },
    });

    const report = await job({ now: DURING_TERM });
    assert.deepEqual(calls, [UNIV_A, UNIV_B]);
    assert.equal(report.universitiesProcessed, 1);
    assert.equal(report.results.length, 1);
    assert.equal(report.errors.length, 1);
    assert.equal(report.errors[0].universityId, UNIV_B);

    const unconfiguredJob = createBuildLabGenerationJob({
      service: { generateSuggestionsForTerm: async () => ({}) },
    });
    await assert.rejects(() => unconfiguredJob({}), /requires universityIds or listUniversityIds/);
  });
  it('records a single controlled failure when the AI adapter is misconfigured, even if multiple courses need generation', async () => {
    const courses = [
      { _id: COURSE_A, universityId: UNIV_A, code: 'SE101', name: 'Software Engineering', outline: 'Requirements, design, testing' },
      { _id: COURSE_B, universityId: UNIV_A, code: 'CS202', name: 'Database Systems', outline: 'ER modeling, indexing' },
    ];
    const ProjectSuggestionModel = createMemoryModel();
    const service = createBuildLabService({
      ProjectSuggestion: ProjectSuggestionModel,
      Project: createMemoryModel(),
      academicService: createFakeAcademicService({ terms: [ACTIVE_TERM], courses }),
      aiAdapter: {},
      logger: createPhase3Logger(),
    });

    const summary = await service.generateSuggestionsForTerm({
      universityId: UNIV_A,
      now: DURING_TERM,
    });

    assert.ok(summary.aiConfigurationError);
    assert.equal(summary.generated, 0);
    assert.equal(summary.failed.length, 1);
    assert.equal(ProjectSuggestionModel.store.length, 0);
  });

  it('records Course A as failed and creates a suggestion for Course B when only Course A AI call fails', async () => {
    const courses = [
      { _id: COURSE_A, universityId: UNIV_A, code: 'SE101', name: 'Software Engineering', outline: 'Requirements, design, testing' },
      { _id: COURSE_B, universityId: UNIV_A, code: 'CS202', name: 'Database Systems', outline: 'ER modeling, indexing' },
    ];
    const prompts = [];
    const ProjectSuggestionModel = createMemoryModel();
    const service = createBuildLabService({
      ProjectSuggestion: ProjectSuggestionModel,
      Project: createMemoryModel(),
      academicService: createFakeAcademicService({ terms: [ACTIVE_TERM], courses }),
      aiAdapter: {
        resolveProvider: () => ({
          name: 'mock',
          async generateAnswer({ question }) {
            prompts.push(question);
            if (question.includes('Course Name: Software Engineering')) {
              throw new Error('Upstream timeout');
            }
            return 'Database Systems project idea';
          },
        }),
      },
      logger: createPhase3Logger(),
    });

    const summary = await service.generateSuggestionsForTerm({
      universityId: UNIV_A,
      now: DURING_TERM,
    });

    assert.equal(prompts.length, 2);
    assert.equal(summary.failed.length, 1);
    assert.equal(summary.failed[0].courseId, COURSE_A);
    assert.equal(summary.generated, 1);
    assert.equal(summary.published, 1);
    assert.equal(summary.status, 'completed');
    assert.equal(ProjectSuggestionModel.store.length, 1);
    const created = ProjectSuggestionModel.store.find((doc) => doc.courseId === COURSE_B);
    assert.ok(created);
    assert.equal(created.isAIGenerated, true);
    assert.equal(created.isPublished, true);
  });

  it('treats now exactly equal to startDate or endDate as inside the semester', async () => {
    const courses = [
      { _id: COURSE_A, universityId: UNIV_A, code: 'SE101', name: 'Software Engineering', outline: 'Requirements, design' },
    ];
    const runAt = async (now) => {
      const ProjectSuggestionModel = createMemoryModel();
      const service = createBuildLabService({
        ProjectSuggestion: ProjectSuggestionModel,
        Project: createMemoryModel(),
        academicService: createFakeAcademicService({ terms: [ACTIVE_TERM], courses }),
        aiAdapter: {
          resolveProvider: () => ({ name: 'mock', async generateAnswer() { return 'Boundary project idea'; } }),
        },
        logger: createPhase3Logger(),
      });
      return service.generateSuggestionsForTerm({ universityId: UNIV_A, now });
    };

    const atStart = await runAt(new Date('2026-09-01T00:00:00.000Z'));
    assert.equal(atStart.publishedForTerm, true);
    assert.equal(atStart.generated, 1);
    assert.equal(atStart.published, 1);

    const atEnd = await runAt(new Date('2027-01-31T23:59:59.000Z'));
    assert.equal(atEnd.publishedForTerm, true);
    assert.equal(atEnd.generated, 1);
  });

  it('rejects term date ranges where startDate is not before endDate', async () => {
    const badRangeTerm = {
      _id: TERM_A,
      universityId: UNIV_A,
      startDate: new Date('2027-01-01T00:00:00.000Z'),
      endDate: new Date('2027-01-01T00:00:00.000Z'),
    };
    const missingEndDateTerm = {
      _id: TERM_A,
      universityId: UNIV_A,
      startDate: new Date('2026-01-01T00:00:00.000Z'),
    };

    const makeTermService = (term) => {
      const badAcademic = createFakeAcademicService({ terms: [], courses: [] });
      badAcademic.getTermById = async () => term;
      return createBuildLabService({
        ProjectSuggestion: createMemoryModel(),
        Project: createMemoryModel(),
        academicService: badAcademic,
        aiAdapter: {},
        logger: createPhase3Logger(),
      });
    };

    await assert.rejects(
      () => makeTermService(badRangeTerm).generateSuggestionsForTerm({
        universityId: UNIV_A,
        termId: TERM_A,
        now: DURING_TERM,
      }),
      (err) => err && err.code === 'INVALID_TERM_DATES'
    );
    await assert.rejects(
      () => makeTermService(missingEndDateTerm).generateSuggestionsForTerm({
        universityId: UNIV_A,
        termId: TERM_A,
        now: DURING_TERM,
      }),
      (err) => err && err.code === 'INVALID_TERM_DATES'
    );
  });

  it('does not create duplicate drafts on repeated pre-start runs', async () => {
    const courses = [
      { _id: COURSE_A, universityId: UNIV_A, code: 'SE101', name: 'Software Engineering', outline: 'Requirements, design' },
    ];
    const ProjectSuggestionModel = createMemoryModel();
    const service = createBuildLabService({
      ProjectSuggestion: ProjectSuggestionModel,
      Project: createMemoryModel(),
      academicService: createFakeAcademicService({ terms: [ACTIVE_TERM], courses }),
      aiAdapter: {
        resolveProvider: () => ({ name: 'mock', async generateAnswer() { return 'Draft idea'; } }),
      },
      logger: createPhase3Logger(),
    });

    const first = await service.generateSuggestionsForTerm({
      universityId: UNIV_A,
      now: BEFORE_TERM,
    });
    assert.equal(first.generated, 1);
    assert.equal(first.publishedForTerm, false);
    assert.equal(first.published, 0);

    const second = await service.generateSuggestionsForTerm({
      universityId: UNIV_A,
      now: BEFORE_TERM,
    });
    assert.equal(second.generated, 0);
    assert.equal(second.skippedExisting, 1);
    assert.equal(ProjectSuggestionModel.store.length, 1);

    const draft = ProjectSuggestionModel.store.find((doc) => doc.courseId === COURSE_A);
    assert.ok(draft);
    assert.equal(draft.isPublished, false);
  });

  it('never promotes a hidden draft and does not archive the visible suggestion for that course', async () => {
    const hiddenDraft = {
      _id: '675f00000000000000000299',
      universityId: UNIV_A,
      courseId: COURSE_A,
      termId: TERM_A,
      content: 'Hidden draft',
      isPublished: false,
      isAIGenerated: true,
      isArchived: false,
      isHidden: true,
    };
    const oldActive = {
      _id: SUGGESTION_A,
      universityId: UNIV_A,
      courseId: COURSE_A,
      termId: OLD_TERM._id,
      content: 'Old semester project',
      isPublished: true,
      isAIGenerated: true,
      isArchived: false,
      isHidden: false,
    };
    const courses = [
      { _id: COURSE_A, universityId: UNIV_A, code: 'SE101', name: 'Software Engineering', outline: 'Requirements, design' },
    ];
    const ProjectSuggestionModel = createMemoryModel([hiddenDraft, oldActive]);
    const service = createBuildLabService({
      ProjectSuggestion: ProjectSuggestionModel,
      Project: createMemoryModel(),
      academicService: createFakeAcademicService({ terms: [ACTIVE_TERM], courses }),
      aiAdapter: {
        resolveProvider: () => ({ name: 'mock', async generateAnswer() { return 'Idea'; } }),
      },
      logger: createPhase3Logger(),
    });

    const summary = await service.generateSuggestionsForTerm({
      universityId: UNIV_A,
      now: DURING_TERM,
    });

    assert.equal(summary.generated, 0);
    assert.equal(summary.published, 0);
    assert.equal(summary.archivedCount, 0);
    assert.equal(summary.skippedExisting, 1);

    const hiddenAfter = ProjectSuggestionModel.store.find((doc) => doc._id === hiddenDraft._id);
    assert.equal(hiddenAfter.isPublished, false);
    assert.equal(hiddenAfter.isHidden, true);

    const oldAfter = ProjectSuggestionModel.store.find((doc) => doc._id === SUGGESTION_A);
    assert.equal(oldAfter.isArchived, false);
  });

  it('reports archive failure after create without rolling back the new suggestion', async () => {
    const courses = [
      { _id: COURSE_A, universityId: UNIV_A, code: 'SE101', name: 'Software Engineering', outline: 'Requirements, design' },
    ];
    const oldActive = {
      _id: SUGGESTION_A,
      universityId: UNIV_A,
      courseId: COURSE_A,
      termId: OLD_TERM._id,
      content: 'Old semester project',
      isPublished: true,
      isAIGenerated: true,
      isArchived: false,
      isHidden: false,
    };
    const ProjectSuggestionModel = createMemoryModel([oldActive]);
    ProjectSuggestionModel.updateMany = async () => {
      throw new Error('archive boom');
    };
    const service = createBuildLabService({
      ProjectSuggestion: ProjectSuggestionModel,
      Project: createMemoryModel(),
      academicService: createFakeAcademicService({ terms: [ACTIVE_TERM], courses }),
      aiAdapter: {
        resolveProvider: () => ({ name: 'mock', async generateAnswer() { return 'New project idea'; } }),
      },
      logger: createPhase3Logger(),
    });

    const summary = await service.generateSuggestionsForTerm({
      universityId: UNIV_A,
      now: DURING_TERM,
    });

    assert.equal(summary.generated, 1);
    assert.equal(summary.published, 1);
    assert.equal(summary.archivedCount, 0);
    assert.equal(summary.archiveFailed.length, 1);
    assert.equal(summary.archiveFailed[0].action, 'create');
    assert.equal(summary.status, 'completed_with_archive_failures');

    const created = ProjectSuggestionModel.store.find((doc) => doc.courseId === COURSE_A && doc.termId === TERM_A);
    assert.ok(created);
    assert.equal(created.isPublished, true);
    assert.equal(created.isArchived, false);

    const oldAfter = ProjectSuggestionModel.store.find((doc) => doc._id === SUGGESTION_A);
    assert.equal(oldAfter.isArchived, false);
  });

  it('reports archive failure after promotion without archiving the old suggestion', async () => {
    const courses = [
      { _id: COURSE_A, universityId: UNIV_A, code: 'SE101', name: 'Software Engineering', outline: 'Requirements, design' },
    ];
    const draft = {
      _id: SUGGESTION_UNPUBLISHED,
      universityId: UNIV_A,
      courseId: COURSE_A,
      termId: TERM_A,
      content: 'Draft for the active term',
      isPublished: false,
      isAIGenerated: true,
      isArchived: false,
      isHidden: false,
    };
    const oldActive = {
      _id: SUGGESTION_A,
      universityId: UNIV_A,
      courseId: COURSE_A,
      termId: OLD_TERM._id,
      content: 'Old semester project',
      isPublished: true,
      isAIGenerated: true,
      isArchived: false,
      isHidden: false,
    };
    const ProjectSuggestionModel = createMemoryModel([draft, oldActive]);
    ProjectSuggestionModel.updateMany = async () => {
      throw new Error('archive boom');
    };
    const service = createBuildLabService({
      ProjectSuggestion: ProjectSuggestionModel,
      Project: createMemoryModel(),
      academicService: createFakeAcademicService({ terms: [ACTIVE_TERM], courses }),
      aiAdapter: {
        resolveProvider: () => ({ name: 'mock', async generateAnswer() { return 'Idea'; } }),
      },
      logger: createPhase3Logger(),
    });

    const summary = await service.generateSuggestionsForTerm({
      universityId: UNIV_A,
      now: DURING_TERM,
    });

    assert.equal(summary.generated, 0);
    assert.equal(summary.published, 1);
    assert.equal(summary.archivedCount, 0);
    assert.equal(summary.archiveFailed.length, 1);
    assert.equal(summary.archiveFailed[0].action, 'promote');
    assert.equal(summary.status, 'completed_with_archive_failures');

    const promoted = ProjectSuggestionModel.store.find((doc) => doc._id === draft._id);
    assert.equal(promoted.isPublished, true);

    const oldAfter = ProjectSuggestionModel.store.find((doc) => doc._id === SUGGESTION_A);
    assert.equal(oldAfter.isArchived, false);
  });

  it('rejects invalid pageSize values', async () => {
    const service = createBuildLabService({
      ProjectSuggestion: createMemoryModel(),
      Project: createMemoryModel(),
      academicService: createFakeAcademicService({ terms: [ACTIVE_TERM], courses: [] }),
      aiAdapter: {},
      logger: createPhase3Logger(),
    });

    for (const bad of [0, -1, 101, 1.5, 'abc', null]) {
      await assert.rejects(
        () => service.generateSuggestionsForTerm({
          universityId: UNIV_A,
          now: DURING_TERM,
          pageSize: bad,
        }),
        (err) => err && err.code === 'VALIDATION_ERROR'
      );
    }
  });

  it('throws when Academic pagination reports inconsistent totalPages', async () => {
    const courses = [
      { _id: COURSE_A, universityId: UNIV_A, code: 'SE101', name: 'Software Engineering', outline: 'Requirements, design' },
    ];
    const inconsistentAcademic = {
      async listTerms(query, universityId) {
        return { items: [ACTIVE_TERM], meta: { total: 1, totalPages: 1 } };
      },
      async getTermById(termId, universityId) {
        return ACTIVE_TERM;
      },
      async listCourses(query) {
        if (query.page === 1) {
          return { items: courses, meta: { total: courses.length, totalPages: 2 } };
        }
        return { items: [], meta: { total: courses.length, totalPages: 1 } };
      },
    };
    const service = createBuildLabService({
      ProjectSuggestion: createMemoryModel(),
      Project: createMemoryModel(),
      academicService: inconsistentAcademic,
      aiAdapter: {},
      logger: createPhase3Logger(),
    });

    await assert.rejects(
      () => service.generateSuggestionsForTerm({ universityId: UNIV_A, now: DURING_TERM }),
      (err) => err && err.code === 'INVALID_PAGINATION'
    );
  });

  it('throws when Academic returns an empty page before the expected last page', async () => {
    const courses = [
      { _id: COURSE_A, universityId: UNIV_A, code: 'SE101', name: 'Software Engineering', outline: 'Requirements, design' },
    ];
    const emptyPageAcademic = {
      async listTerms(query, universityId) {
        return { items: [ACTIVE_TERM], meta: { total: 1, totalPages: 1 } };
      },
      async getTermById(termId, universityId) {
        return ACTIVE_TERM;
      },
      async listCourses(query) {
        if (query.page === 1) {
          return { items: courses, meta: { total: courses.length, totalPages: 2 } };
        }
        return { items: [], meta: { total: courses.length, totalPages: 2 } };
      },
    };
    const service = createBuildLabService({
      ProjectSuggestion: createMemoryModel(),
      Project: createMemoryModel(),
      academicService: emptyPageAcademic,
      aiAdapter: {},
      logger: createPhase3Logger(),
    });

    await assert.rejects(
      () => service.generateSuggestionsForTerm({ universityId: UNIV_A, now: DURING_TERM }),
      (err) => err && err.code === 'INVALID_PAGINATION'
    );
  });

  it('rejects whitespace-only universityId and studentId', async () => {
    const { service } = createBuildLabFixtures();

    await assert.rejects(
      () => service.listSuggestions({}, '   '),
      (err) => err && err.code === 'UNIVERSITY_SCOPE_REQUIRED'
    );
    await assert.rejects(
      () => service.startProject({ suggestionId: SUGGESTION_A }, { universityId: UNIV_A, studentId: '   ' }),
      (err) => err && err.code === 'UNAUTHENTICATED'
    );
    await assert.rejects(
      () => service.generateSuggestionsForTerm({ universityId: '   ', now: DURING_TERM }),
      (err) => err && err.code === 'UNIVERSITY_SCOPE_REQUIRED'
    );
  });

  it('rejects unsupported universityId and studentId types', async () => {
    const { service } = createBuildLabFixtures();

    for (const bad of [{}, [], null, 123]) {
      await assert.rejects(
        () => service.listSuggestions({}, bad),
        (err) => err && err.code === 'UNIVERSITY_SCOPE_REQUIRED'
      );
    }
    await assert.rejects(
      () => service.startProject({ suggestionId: SUGGESTION_A }, { universityId: UNIV_A, studentId: {} }),
      (err) => err && err.code === 'UNAUTHENTICATED'
    );
    await assert.rejects(
      () => service.startProject({ suggestionId: SUGGESTION_A }, { universityId: UNIV_A, studentId: [] }),
      (err) => err && err.code === 'UNAUTHENTICATED'
    );
  });

  it('rejects a termId when the job would process multiple universities', async () => {
    const job = createBuildLabGenerationJob({
      service: { async generateSuggestionsForTerm() { return {}; } },
      listUniversityIds: async () => [UNIV_A, UNIV_B],
    });

    await assert.rejects(
      () => job({ universityIds: [UNIV_A, UNIV_B], termId: TERM_A }),
      (err) => err && err.code === 'VALIDATION_ERROR'
    );
    await assert.rejects(
      () => job({ universityIds: [UNIV_A], termId: 'not-an-object-id' }),
      (err) => err && err.code === 'VALIDATION_ERROR'
    );
  });

  it('rejects invalid university ID types in the job runner', async () => {
    const job = createBuildLabGenerationJob({
      service: { async generateSuggestionsForTerm() { return {}; } },
    });

    for (const bad of [{}, [], null, 123, '   ']) {
      await assert.rejects(
        () => job({ universityIds: [bad] }),
        (err) => err && err.code === 'VALIDATION_ERROR'
      );
    }
    await assert.rejects(
      () => job({ universityId: {} }),
      (err) => err && err.code === 'VALIDATION_ERROR'
    );
  });

  it('rejects invalid options.now values', async () => {
    const service = createBuildLabService({
      ProjectSuggestion: createMemoryModel(),
      Project: createMemoryModel(),
      academicService: createFakeAcademicService({ terms: [ACTIVE_TERM], courses: [] }),
      aiAdapter: {},
      logger: createPhase3Logger(),
    });

    for (const bad of [true, {}, null, 123, 'not-a-date', undefined]) {
      await assert.rejects(
        () => service.generateSuggestionsForTerm({ universityId: UNIV_A, now: bad }),
        (err) => err && err.code === 'INVALID_NOW_DATE'
      );
    }
  });
});
