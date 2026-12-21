import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import mongoose from 'mongoose';
import { z } from 'zod';

import { University } from '../src/modules/academic/university.model.js';
import { Department } from '../src/modules/academic/department.model.js';
import { Course } from '../src/modules/academic/course.model.js';
import { Curriculum } from '../src/modules/academic/curriculum.model.js';
import { Term } from '../src/modules/academic/term.model.js';
import { academicValidation } from '../src/modules/academic/academic.validation.js';
import { createAcademicService } from '../src/modules/academic/academic.service.js';
import { createAcademicController } from '../src/modules/academic/academic.controller.js';
import {
  createAcademicRouter,
  rejectDeferredUniversityCreation,
} from '../src/modules/academic/academic.routes.js';
import { authMiddleware } from '../src/shared/middleware/auth.middleware.js';
import { universityScopeMiddleware } from '../src/shared/middleware/universityScope.middleware.js';
import { requireRole } from '../src/shared/middleware/role.middleware.js';
import { validate } from '../src/shared/middleware/validate.middleware.js';
import { ROLES } from '../src/shared/constants/roles.js';
import { AppError } from '../src/shared/errors/AppError.js';

const UNIV_A = '675f00000000000000000001';
const UNIV_B = '675f00000000000000000002';
const DEPT_A = '675f00000000000000000011';
const COURSE_A = '675f00000000000000000021';
const TERM_A = '675f00000000000000000041';
const TERM_B = '675f00000000000000000042';

const TEST_USER = Object.freeze({
  userId: '675f00000000000000000101',
  role: ROLES.ADMIN,
  universityId: UNIV_A,
});

function createRecordingController() {
  const handler = (req, res) =>
    res.status(200).json({
      success: true,
      data: {
        universityId: req.universityId,
        params: req.validated?.params,
        body: req.validated?.body,
      },
    });

  return new Proxy(
    {},
    {
      get(_target, property) {
        return typeof property === 'string' ? handler : undefined;
      },
    }
  );
}

function createTestApp() {
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    if (req.get('x-test-auth') === 'admin') {
      req.user = TEST_USER;
    }
    next();
  });
  app.use('/api/v1', createAcademicRouter(createRecordingController()));
  app.use((err, _req, res, _next) => {
    res.status(err.statusCode || 500).json({
      success: false,
      error: {
        code: err.code || 'INTERNAL_ERROR',
        message: err.message,
      },
    });
  });
  return app;
}

async function withHttpServer(app, fn) {
  const server = await new Promise((resolve, reject) => {
    const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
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

async function requestJson(baseUrl, path, { method = 'GET', body, authenticated = false } = {}) {
  const headers = {};
  if (body !== undefined) headers['content-type'] = 'application/json';
  if (authenticated) headers['x-test-auth'] = 'admin';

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

class FakeSession {
  constructor(id) {
    this.id = id;
  }
}

function cloneDoc(doc) {
  const copy = { ...doc };
  if (doc.startDate instanceof Date) {
    copy.startDate = new Date(doc.startDate);
  }
  if (doc.endDate instanceof Date) {
    copy.endDate = new Date(doc.endDate);
  }
  return copy;
}

function applyMemoryUpdate(doc, update) {
  if (!update || typeof update !== 'object') {
    return;
  }

  if (update.$set) {
    Object.assign(doc, update.$set);
  }
  if (update.$inc) {
    for (const [field, amount] of Object.entries(update.$inc)) {
      doc[field] = (doc[field] || 0) + amount;
    }
  }
  for (const [field, value] of Object.entries(update)) {
    if (!field.startsWith('$')) {
      doc[field] = value;
    }
  }
}

function createMemoryModel(uniqueFields = [], behavior = {}) {
  const store = [];
  const sessions = [];
  const operations = [];
  let seq = 1;

  function matches(doc, filter = {}) {
    return Object.entries(filter).every(([key, val]) => {
      if (key === '$or') {
        return val.some((sub) => matches(doc, sub));
      }
      if (val && typeof val === 'object' && !Array.isArray(val)) {
        if ('$ne' in val) return String(doc[key]) !== String(val.$ne);
        if ('$regex' in val) {
          const re = new RegExp(val.$regex, val.$options || '');
          return re.test(String(doc[key] ?? ''));
        }
      }
      return String(doc[key]) === String(val);
    });
  }

  function makeDuplicateError() {
    const err = new Error('E11000 duplicate key error');
    err.code = 11000;
    return err;
  }

  function throwIfConfiguredFailure(kind) {
    const failure = kind === 'create' ? behavior.failCreate : behavior.failUpdate;
    if (failure) {
      throw failure instanceof Error ? failure : new Error(`Simulated ${kind} failure`);
    }
  }

  return {
    store,
    sessions,
    operations,
    async create(data, options) {
      const isArrayInput = Array.isArray(data);
      if (!isArrayInput && options !== undefined) {
        const err = new Error(
          'Model.create() options require an array as the first argument'
        );
        err.name = 'InvalidCreateUsageError';
        throw err;
      }
      const docs = isArrayInput ? data : [data];
      const effectiveOptions = options || {};
      const created = [];
      for (const item of docs) {
        operations.push({ op: 'create', session: effectiveOptions.session || null });
        throwIfConfiguredFailure('create');
        for (const keys of uniqueFields) {
          const conflict = store.find((existing) =>
            keys.every((k) => String(existing[k]) === String(item[k]))
          );
          if (conflict) {
            throw makeDuplicateError();
          }
        }
        const doc = {
          _id: `675f0000000000000000${String(seq++).padStart(4, '0')}`,
          __v: 0,
          ...item,
        };
        store.push(doc);
        created.push(doc);
      }
      return isArrayInput ? created : created[0];
    },
    find(filter = {}) {
      const matched = store.filter((d) => matches(d, filter));
      return {
        sort() {
          return this;
        },
        skip(n) {
          this._skip = n;
          return this;
        },
        limit(n) {
          const start = this._skip || 0;
          return Promise.resolve(matched.slice(start, start + n));
        },
      };
    },
    async countDocuments(filter = {}) {
      return store.filter((d) => matches(d, filter)).length;
    },
    async findOne(filter = {}, _projection, options = {}) {
      operations.push({ op: 'findOne', session: options?.session || null });
      return store.find((d) => matches(d, filter)) || null;
    },
    async findOneAndUpdate(filter, update, options = {}) {
      operations.push({ op: 'findOneAndUpdate', session: options?.session || null });
      throwIfConfiguredFailure('update');
      if (behavior.returnNullUpdate) return null;
      const doc = store.find((d) => matches(d, filter));
      if (!doc) return null;
      applyMemoryUpdate(doc, update);
      return doc;
    },
    async findOneAndDelete(filter, options = {}) {
      operations.push({ op: 'findOneAndDelete', session: options?.session || null });
      const idx = store.findIndex((d) => matches(d, filter));
      if (idx === -1) return null;
      const [removed] = store.splice(idx, 1);
      return removed;
    },
    async updateMany(filter, update, options = {}) {
      operations.push({ op: 'updateMany', session: options?.session || null });
      let modifiedCount = 0;
      for (const doc of store) {
        if (matches(doc, filter)) {
          applyMemoryUpdate(doc, update);
          modifiedCount += 1;
        }
      }
      return { modifiedCount };
    },
    async startSession() {
      const snapshot = store.map(cloneDoc);
      const session = {
        events: [],
        ended: false,
        committed: false,
        aborted: false,
        async withTransaction(fn) {
          session.events.push('begin');
          try {
            const result = await fn(session);
            session.committed = true;
            session.events.push('commit');
            return result;
          } catch (err) {
            session.aborted = true;
            session.events.push('abort');
            store.length = 0;
            store.push(...snapshot.map(cloneDoc));
            throw err;
          }
        },
        async endSession() {
          session.ended = true;
          session.events.push('end');
        },
      };
      sessions.push(session);
      return session;
    },
  };
}

async function withCollectionStubs(stubs, fn) {
  const originals = {};
  for (const [method, stub] of Object.entries(stubs)) {
    originals[method] = Term.collection[method];
    Term.collection[method] = stub;
  }
  try {
    return await fn();
  } finally {
    for (const [method, original] of Object.entries(originals)) {
      if (original === undefined) {
        delete Term.collection[method];
      } else {
        Term.collection[method] = original;
      }
    }
  }
}

function makeCurrentTermCreatePayload(overrides = {}) {
  return {
    label: 'Transaction Term',
    startDate: new Date('2026-09-01'),
    endDate: new Date('2027-01-15'),
    isCurrent: true,
    ...overrides,
  };
}

async function captureCurrentTermCreateError(error, { atStartSession = false } = {}) {
  const termModel = createMemoryModel();
  termModel.store.push({
    _id: TERM_A,
    universityId: UNIV_A,
    label: 'Current',
    startDate: new Date('2026-01-01'),
    endDate: new Date('2026-06-01'),
    isCurrent: true,
    __v: 0,
  });
  if (atStartSession) {
    termModel.startSession = async () => {
      throw error;
    };
  } else {
    termModel.updateMany = async (_filter, _update, options = {}) => {
      termModel.operations.push({ op: 'updateMany', session: options.session || null });
      throw error;
    };
  }
  const service = createAcademicService({ Term: termModel });

  let captured;
  try {
    await service.createTerm(makeCurrentTermCreatePayload(), UNIV_A);
  } catch (err) {
    captured = err;
  }
  assert.ok(captured, 'expected createTerm to reject');
  return { err: captured, termModel };
}

describe('Module 2 — Academic Structure (Unit Tests)', () => {
  it('defines canonical v2.1 collection names and indexes on Mongoose models', () => {
    assert.equal(University.collection.collectionName, 'universities');
    assert.equal(Department.collection.collectionName, 'departments');
    assert.equal(Course.collection.collectionName, 'courses');
    assert.equal(Curriculum.collection.collectionName, 'curriculums');
    assert.equal(Term.collection.collectionName, 'terms');

    const courseIndexes = Course.schema.indexes();
    assert.ok(
      courseIndexes.some(
        ([fields, opts]) => fields.universityId === 1 && fields.code === 1 && opts.unique === true
      )
    );

    const termIndexes = Term.schema.indexes();
    assert.ok(
      termIndexes.some(
        ([fields, opts]) =>
          fields.universityId === 1 &&
          fields.isCurrent === 1 &&
          opts.unique === true &&
          opts.partialFilterExpression?.isCurrent === true
      )
    );
  });

  it('creates and retrieves universities with duplicate emailDomain protection and tenant isolation', async () => {
    const univModel = createMemoryModel([['emailDomain']]);
    const univ = await univModel.create({
      _id: UNIV_A,
      name: 'Jimma University',
      emailDomain: 'ju2.edu.et',
    });
    const service = createAcademicService({ University: univModel });

    const fetched = await service.getUniversityById(univ._id, UNIV_A);
    assert.equal(fetched.emailDomain, 'ju2.edu.et');

    await assert.rejects(
      () => service.getUniversityById(UNIV_A, UNIV_B),
      (err) => err.statusCode === 404 && err.code === 'UNIVERSITY_NOT_FOUND'
    );

    await assert.rejects(
      () => service.createUniversity({ name: 'Duplicate', emailDomain: 'ju2.edu.et' }),
      (err) => err.statusCode === 409 && err.code === 'DUPLICATE_EMAIL_DOMAIN'
    );
  });

  it('creates departments with normalizedName and enforces per-university uniqueness', async () => {
    const deptModel = createMemoryModel([['universityId', 'normalizedName']]);
    const service = createAcademicService({ Department: deptModel });

    const created = await service.createDepartment(
      { name: '  Software Engineering ', description: 'SE Dept' },
      UNIV_A
    );
    assert.equal(created.normalizedName, 'software engineering');
    assert.equal(created.universityId, UNIV_A);

    await assert.rejects(
      () => service.createDepartment({ name: 'software engineering', description: '' }, UNIV_A),
      (err) => err.statusCode === 409 && err.code === 'DUPLICATE_DEPARTMENT'
    );
  });

  it('enforces per-university course code uniqueness (DEC-01)', async () => {
    const courseModel = createMemoryModel([['universityId', 'code']]);
    const service = createAcademicService({ Course: courseModel });

    const c1 = await service.createCourse(
      { code: 'SEng3041', name: 'Software Architecture', outline: 'Week 1...' },
      UNIV_A
    );
    assert.equal(c1.universityId, UNIV_A);

    // Same code in different university is allowed
    const c2 = await service.createCourse(
      { code: 'SEng3041', name: 'Software Architecture', outline: '' },
      UNIV_B
    );
    assert.equal(c2.universityId, UNIV_B);

    // Same code in same university is rejected with 409
    await assert.rejects(
      () => service.createCourse({ code: 'SEng3041', name: 'Duplicate' }, UNIV_A),
      (err) => err.statusCode === 409 && err.code === 'DUPLICATE_COURSE_CODE'
    );
  });

  it('validates department/course university ownership when creating curriculum placements', async () => {
    const deptModel = createMemoryModel([['universityId', 'normalizedName']]);
    const courseModel = createMemoryModel([['universityId', 'code']]);
    const currModel = createMemoryModel([
      ['universityId', 'departmentId', 'academicYear', 'semester', 'courseId'],
    ]);

    deptModel.store.push({ _id: DEPT_A, universityId: UNIV_A, name: 'SE', normalizedName: 'se' });
    courseModel.store.push({ _id: COURSE_A, universityId: UNIV_A, code: 'SEng3041', name: 'Arch' });

    const service = createAcademicService({
      Department: deptModel,
      Course: courseModel,
      Curriculum: currModel,
    });

    const placement = await service.createCurriculum(
      { departmentId: DEPT_A, courseId: COURSE_A, academicYear: 3, semester: 1 },
      UNIV_A
    );
    assert.equal(placement.universityId, UNIV_A);

    // Cross-university access must be rejected
    await assert.rejects(
      () =>
        service.createCurriculum(
          { departmentId: DEPT_A, courseId: COURSE_A, academicYear: 3, semester: 1 },
          UNIV_B
        ),
      (err) => err.statusCode === 404 && err.code === 'DEPARTMENT_NOT_FOUND'
    );
  });

  it('creates and switches current academic terms and rejects invalid date ranges', async () => {
    const termModel = createMemoryModel();
    const service = createAcademicService({ Term: termModel });

    const t1 = await service.createTerm(
      {
        label: 'Sem 1',
        startDate: new Date('2026-09-01'),
        endDate: new Date('2027-01-15'),
        isCurrent: true,
      },
      UNIV_A
    );
    assert.equal(t1.isCurrent, true);

    const t2 = await service.createTerm(
      {
        label: 'Sem 2',
        startDate: new Date('2027-02-01'),
        endDate: new Date('2027-06-15'),
        isCurrent: true,
      },
      UNIV_A
    );
    assert.equal(t2.isCurrent, true);
    assert.equal(t1.isCurrent, false);

    const parsed = academicValidation.createTerm.safeParse({
      body: {
        label: 'Bad Term',
        startDate: '2027-06-01',
        endDate: '2027-01-01',
      },
    });
    assert.equal(parsed.success, false);
  });

  it('enforces university isolation and role guards (fails closed without req.user)', () => {
    let nextErr = null;
    universityScopeMiddleware({ body: { universityId: UNIV_B }, query: {} }, {}, (err) => {
      nextErr = err;
    });
    assert.equal(nextErr.statusCode, 401);

    const req = {
      user: { userId: 'u1', role: ROLES.ADMIN, universityId: UNIV_A },
      body: { universityId: UNIV_B, name: 'Test' },
      query: { universityId: UNIV_B },
    };
    nextErr = null;
    universityScopeMiddleware(req, {}, (err) => {
      nextErr = err || null;
    });
    assert.equal(nextErr, null);
    assert.equal(req.universityId, UNIV_A);
    assert.equal('universityId' in req.body, false);
    assert.equal('universityId' in req.query, false);

    let roleErr = null;
    requireRole(ROLES.ADMIN)(
      { user: { userId: 'u2', role: ROLES.STUDENT, universityId: UNIV_A } },
      {},
      (err) => {
        roleErr = err;
      }
    );
    assert.equal(roleErr.statusCode, 403);
  });

  it('lists only the caller university and defers cross-university university creation (D1)', async () => {
    const univModel = createMemoryModel([['emailDomain']]);
    await univModel.create({
      _id: UNIV_A,
      name: 'Jimma University',
      emailDomain: 'ju2.edu.et',
      isActive: true,
    });
    await univModel.create({
      _id: UNIV_B,
      name: 'Other University',
      emailDomain: 'other.edu.et',
      isActive: true,
    });
    const service = createAcademicService({ University: univModel });

    const result = await service.listUniversities(
      { page: 1, limit: 10, order: 'asc' },
      UNIV_A
    );
    assert.equal(result.items.length, 1);
    assert.equal(String(result.items[0]._id), UNIV_A);
    assert.equal(result.meta.total, 1);

    let nextErr = null;
    rejectDeferredUniversityCreation({}, {}, (err) => {
      nextErr = err;
    });
    assert.equal(nextErr.statusCode, 403);
    assert.equal(nextErr.code, 'FORBIDDEN');
  });

  it('permits only name, requestExpiryDays and isActive on university PATCH and rejects emailDomain (D2)', async () => {
    const univModel = createMemoryModel([['emailDomain']]);
    await univModel.create({
      _id: UNIV_A,
      name: 'Jimma University',
      emailDomain: 'ju2.edu.et',
      requestExpiryDays: 90,
      isActive: true,
    });
    const service = createAcademicService({ University: univModel });

    const valid = academicValidation.updateUniversity.safeParse({
      params: { id: UNIV_A },
      body: { name: 'Jimma University', requestExpiryDays: 60, isActive: false },
    });
    assert.equal(valid.success, true);

    for (const body of [
      { emailDomain: 'other.edu.et' },
      { name: 'Jimma University', emailDomain: 'other.edu.et' },
      { universityId: UNIV_B },
      {},
    ]) {
      const invalid = academicValidation.updateUniversity.safeParse({
        params: { id: UNIV_A },
        body,
      });
      assert.equal(invalid.success, false);
    }

    const updated = await service.updateUniversity(
      UNIV_A,
      { name: 'Jimma University', requestExpiryDays: 60, isActive: false },
      UNIV_A
    );
    assert.equal(updated.requestExpiryDays, 60);
    assert.equal(updated.isActive, false);
    assert.equal(updated.emailDomain, 'ju2.edu.et');

    await assert.rejects(
      () => service.updateUniversity(UNIV_A, { emailDomain: 'other.edu.et' }, UNIV_A),
      (err) => err.statusCode === 400 && err.code === 'VALIDATION_ERROR'
    );
    assert.equal(univModel.store[0].emailDomain, 'ju2.edu.et');
  });

  it('permits only academicYear and semester on curriculum PATCH and rejects reassignment fields (D3)', async () => {
    const deptModel = createMemoryModel([['universityId', 'normalizedName']]);
    const courseModel = createMemoryModel([['universityId', 'code']]);
    const currModel = createMemoryModel([
      ['universityId', 'departmentId', 'academicYear', 'semester', 'courseId'],
    ]);
    deptModel.store.push({ _id: DEPT_A, universityId: UNIV_A, name: 'SE', normalizedName: 'se' });
    courseModel.store.push({ _id: COURSE_A, universityId: UNIV_A, code: 'SEng3041', name: 'Arch' });

    const service = createAcademicService({
      Department: deptModel,
      Course: courseModel,
      Curriculum: currModel,
    });
    const placement = await service.createCurriculum(
      { departmentId: DEPT_A, courseId: COURSE_A, academicYear: 3, semester: 1 },
      UNIV_A
    );

    const valid = academicValidation.updateCurriculum.safeParse({
      params: { id: placement._id },
      body: { academicYear: 4, semester: 2 },
    });
    assert.equal(valid.success, true);

    for (const body of [
      { departmentId: DEPT_A },
      { courseId: COURSE_A },
      { academicYear: 4, departmentId: DEPT_A },
      { semester: 2, courseId: COURSE_A },
      { universityId: UNIV_B },
      {},
    ]) {
      const invalid = academicValidation.updateCurriculum.safeParse({
        params: { id: placement._id },
        body,
      });
      assert.equal(invalid.success, false);
    }

    const updated = await service.updateCurriculum(
      placement._id,
      { academicYear: 4, semester: 2 },
      UNIV_A
    );
    assert.equal(updated.academicYear, 4);
    assert.equal(updated.semester, 2);

    await assert.rejects(
      () => service.updateCurriculum(placement._id, { departmentId: DEPT_A }, UNIV_A),
      (err) => err.statusCode === 400 && err.code === 'VALIDATION_ERROR'
    );
    await assert.rejects(
      () => service.updateCurriculum(placement._id, { courseId: COURSE_A }, UNIV_A),
      (err) => err.statusCode === 400 && err.code === 'VALIDATION_ERROR'
    );
  });

  it('rejects unsupported department and course PATCH fields through service allowlists', async () => {
    const deptModel = createMemoryModel([['universityId', 'normalizedName']]);
    const courseModel = createMemoryModel([['universityId', 'code']]);
    deptModel.store.push({
      _id: DEPT_A,
      universityId: UNIV_A,
      name: 'SE',
      normalizedName: 'se',
      description: '',
    });
    courseModel.store.push({
      _id: COURSE_A,
      universityId: UNIV_A,
      code: 'SEng3041',
      name: 'Architecture',
      outline: '',
    });
    const service = createAcademicService({
      Department: deptModel,
      Course: courseModel,
    });

    for (const payload of [
      { universityId: UNIV_B },
      { normalizedName: 'hacked' },
      { unknown: 'field' },
      {},
    ]) {
      await assert.rejects(
        () => service.updateDepartment(DEPT_A, payload, UNIV_A),
        (err) => err.statusCode === 400 && err.code === 'VALIDATION_ERROR'
      );
    }
    assert.equal(deptModel.store[0].universityId, UNIV_A);
    assert.equal(deptModel.store[0].normalizedName, 'se');

    const updatedDepartment = await service.updateDepartment(
      DEPT_A,
      { name: '  Software Engineering ' },
      UNIV_A
    );
    assert.equal(updatedDepartment.normalizedName, 'software engineering');

    for (const payload of [
      { universityId: UNIV_B },
      { unknown: 'field' },
      {},
    ]) {
      await assert.rejects(
        () => service.updateCourse(COURSE_A, payload, UNIV_A),
        (err) => err.statusCode === 400 && err.code === 'VALIDATION_ERROR'
      );
    }
    assert.equal(courseModel.store[0].universityId, UNIV_A);

    const updatedCourse = await service.updateCourse(
      COURSE_A,
      { name: 'Software Architecture' },
      UNIV_A
    );
    assert.equal(updatedCourse.name, 'Software Architecture');
    assert.equal(updatedCourse.universityId, UNIV_A);
  });

  it('switches current terms in a transaction, closes sessions, and avoids transactions for non-current operations', async () => {
    const termModel = createMemoryModel();
    const service = createAcademicService({ Term: termModel });

    const first = await service.createTerm(
      {
        label: 'Sem 1',
        startDate: new Date('2026-09-01'),
        endDate: new Date('2027-01-15'),
        isCurrent: true,
      },
      UNIV_A
    );
    assert.equal(first.isCurrent, true);
    assert.equal(termModel.sessions.length, 1);
    const firstSession = termModel.sessions[0];
    assert.deepEqual(firstSession.events, ['begin', 'commit', 'end']);
    assert.equal(firstSession.committed, true);
    assert.equal(firstSession.aborted, false);
    assert.equal(firstSession.ended, true);
    assert.ok(
      termModel.operations
        .filter((op) => op.op === 'updateMany' || op.op === 'create')
        .every((op) => op.session === firstSession)
    );

    const nonCurrent = await service.createTerm(
      {
        label: 'Sem 2',
        startDate: new Date('2027-02-01'),
        endDate: new Date('2027-06-15'),
        isCurrent: false,
      },
      UNIV_A
    );
    assert.equal(termModel.sessions.length, 1);
    const createOps = termModel.operations.filter((op) => op.op === 'create');
    assert.equal(createOps[0].session, firstSession);
    assert.equal(createOps[1].session, null);

    const renamed = await service.updateTerm(nonCurrent._id, { label: 'Sem 2 Renamed' }, UNIV_A);
    assert.equal(renamed.label, 'Sem 2 Renamed');
    assert.equal(renamed.__v, 1);
    assert.equal(termModel.sessions.length, 1);

    const replacement = await service.createTerm(
      {
        label: 'Sem 3',
        startDate: new Date('2027-09-01'),
        endDate: new Date('2028-01-15'),
        isCurrent: true,
      },
      UNIV_A
    );
    assert.equal(replacement.isCurrent, true);
    assert.equal(replacement.__v, 0);
    assert.equal(termModel.store.find((term) => term._id === first._id).isCurrent, false);
    assert.equal(termModel.store.find((term) => term._id === first._id).__v, 1);
    assert.equal(termModel.sessions.length, 2);
    const secondSession = termModel.sessions[1];
    assert.equal(secondSession.committed, true);
    assert.equal(secondSession.ended, true);
    assert.deepEqual(secondSession.events, ['begin', 'commit', 'end']);
  });

  it('aborts current-term creation on failure without demoting the prior current term', async () => {
    const termModel = createMemoryModel([], {
      failCreate: new Error('Simulated create failure'),
    });
    termModel.store.push({
      _id: TERM_A,
      universityId: UNIV_A,
      label: 'Current',
      startDate: new Date('2026-01-01'),
      endDate: new Date('2026-06-01'),
      isCurrent: true,
      __v: 0,
    });
    const service = createAcademicService({ Term: termModel });

    await assert.rejects(
      () =>
        service.createTerm(
          {
            label: 'Broken',
            startDate: new Date('2026-09-01'),
            endDate: new Date('2027-01-15'),
            isCurrent: true,
          },
          UNIV_A
        ),
      /Simulated create failure/
    );

    assert.equal(termModel.store.find((term) => term._id === TERM_A).isCurrent, true);
    const session = termModel.sessions[0];
    assert.equal(session.committed, false);
    assert.equal(session.aborted, true);
    assert.equal(session.ended, true);
    assert.deepEqual(session.events, ['begin', 'abort', 'end']);
    assert.ok(
      termModel.operations
        .filter((op) => op.op === 'updateMany' || op.op === 'create')
        .every((op) => op.session === session)
    );
  });

  it('aborts current-term update on failure without demoting the prior current term', async () => {
    const termModel = createMemoryModel([], {
      failUpdate: new Error('Simulated update failure'),
    });
    termModel.store.push(
      {
        _id: TERM_A,
        universityId: UNIV_A,
        label: 'Current',
        startDate: new Date('2026-01-01'),
        endDate: new Date('2026-06-01'),
        isCurrent: true,
        __v: 0,
      },
      {
        _id: TERM_B,
        universityId: UNIV_A,
        label: 'Next',
        startDate: new Date('2026-09-01'),
        endDate: new Date('2027-01-15'),
        isCurrent: false,
        __v: 0,
      }
    );
    const service = createAcademicService({ Term: termModel });

    await assert.rejects(
      () => service.updateTerm(TERM_B, { isCurrent: true }, UNIV_A),
      /Simulated update failure/
    );

    assert.equal(termModel.store.find((term) => term._id === TERM_A).isCurrent, true);
    assert.equal(termModel.store.find((term) => term._id === TERM_B).isCurrent, false);
    const session = termModel.sessions[0];
    assert.equal(session.committed, false);
    assert.equal(session.aborted, true);
    assert.equal(session.ended, true);
    assert.deepEqual(session.events, ['begin', 'abort', 'end']);
    assert.ok(
      termModel.operations
        .filter((op) => op.op === 'findOne' || op.op === 'updateMany' || op.op === 'findOneAndUpdate')
        .every((op) => op.session === session)
    );
  });

  it('rolls back demotion when a stale conditional update returns null', async () => {
    const termModel = createMemoryModel();
    termModel.store.push(
      {
        _id: TERM_A,
        universityId: UNIV_A,
        label: 'Current',
        startDate: new Date('2026-01-01'),
        endDate: new Date('2026-06-01'),
        isCurrent: true,
        __v: 0,
      },
      {
        _id: TERM_B,
        universityId: UNIV_A,
        label: 'Next',
        startDate: new Date('2026-09-01'),
        endDate: new Date('2027-01-15'),
        isCurrent: false,
        __v: 0,
      }
    );
    termModel.findOneAndUpdate = async (_filter, _update, options = {}) => {
      termModel.operations.push({
        op: 'findOneAndUpdate',
        session: options?.session || null,
      });
      return null;
    };
    const service = createAcademicService({ Term: termModel });

    await assert.rejects(
      () => service.updateTerm(TERM_B, { isCurrent: true }, UNIV_A),
      (err) => err.statusCode === 409 && err.code === 'TERM_CONCURRENT_UPDATE'
    );

    const current = termModel.store.find((term) => term._id === TERM_A);
    const next = termModel.store.find((term) => term._id === TERM_B);
    assert.equal(current.isCurrent, true);
    assert.equal(current.__v, 0);
    assert.equal(next.isCurrent, false);
    assert.equal(next.__v, 0);
    const session = termModel.sessions[0];
    assert.equal(session.committed, false);
    assert.equal(session.aborted, true);
    assert.equal(session.ended, true);
    assert.ok(
      termModel.operations
        .filter(
          (op) =>
            op.op === 'findOne' ||
            op.op === 'updateMany' ||
            op.op === 'findOneAndUpdate'
        )
        .every((op) => op.session === session)
    );
  });

  it('does not overwrite a concurrent term edit when a current-term transaction retries', async () => {
    const termModel = createMemoryModel();
    const initialCurrent = {
      _id: TERM_A,
      universityId: UNIV_A,
      label: 'Current',
      startDate: new Date('2026-01-01'),
      endDate: new Date('2026-06-01'),
      isCurrent: true,
      __v: 0,
    };
    const initialTarget = {
      _id: TERM_B,
      universityId: UNIV_A,
      label: 'Next',
      startDate: new Date('2026-09-01'),
      endDate: new Date('2027-01-15'),
      isCurrent: false,
      __v: 0,
    };
    const concurrentTarget = {
      ...cloneDoc(initialTarget),
      label: 'Concurrent edit',
      __v: 1,
    };
    const restoreCommittedState = () => {
      termModel.store.length = 0;
      termModel.store.push(cloneDoc(initialCurrent), cloneDoc(concurrentTarget));
    };
    termModel.store.push(cloneDoc(initialCurrent), cloneDoc(initialTarget));

    const originalStartSession = termModel.startSession.bind(termModel);
    termModel.startSession = async () => {
      const session = await originalStartSession();
      let attempts = 0;
      session.withTransaction = async (fn) => {
        while (attempts < 2) {
          attempts += 1;
          try {
            const result = await fn(session);
            session.committed = true;
            session.events.push('commit');
            return result;
          } catch (err) {
            session.events.push('abort');
            restoreCommittedState();
            if (
              attempts === 1 &&
              err &&
              Array.isArray(err.errorLabels) &&
              err.errorLabels.includes('TransientTransactionError')
            ) {
              continue;
            }
            session.aborted = true;
            throw err;
          }
        }
        throw new Error('transaction did not converge');
      };
      return session;
    };

    const originalFindOneAndUpdate = termModel.findOneAndUpdate.bind(termModel);
    let firstWrite = true;
    termModel.findOneAndUpdate = async (filter, update, options) => {
      if (firstWrite) {
        firstWrite = false;
        const conflict = new Error('WriteConflict');
        conflict.errorLabels = ['TransientTransactionError'];
        const target = termModel.store.find((term) => term._id === TERM_B);
        target.label = 'Concurrent edit';
        target.__v = 1;
        throw conflict;
      }
      return originalFindOneAndUpdate(filter, update, options);
    };

    const service = createAcademicService({ Term: termModel });
    await assert.rejects(
      () =>
        service.updateTerm(
          TERM_B,
          { isCurrent: true, label: 'Promote B' },
          UNIV_A
        ),
      (err) => err.statusCode === 409 && err.code === 'TERM_CONCURRENT_UPDATE'
    );

    const current = termModel.store.find((term) => term._id === TERM_A);
    const target = termModel.store.find((term) => term._id === TERM_B);
    assert.equal(current.isCurrent, true);
    assert.equal(current.__v, 0);
    assert.equal(target.label, 'Concurrent edit');
    assert.equal(target.isCurrent, false);
    assert.equal(target.__v, 1);
    assert.equal(termModel.sessions[0].events.filter((event) => event === 'abort').length, 2);
  });

  it('rejects non-boolean isCurrent values before term current-state decisions', async () => {
    const termModel = createMemoryModel();
    termModel.store.push(
      {
        _id: TERM_A,
        universityId: UNIV_A,
        label: 'Current',
        startDate: new Date('2026-01-01'),
        endDate: new Date('2026-06-01'),
        isCurrent: true,
        __v: 0,
      },
      {
        _id: TERM_B,
        universityId: UNIV_A,
        label: 'Next',
        startDate: new Date('2026-09-01'),
        endDate: new Date('2027-01-15'),
        isCurrent: false,
        __v: 0,
      }
    );
    const service = createAcademicService({ Term: termModel });

    for (const value of ['false', 'true', 0, 1, null, {}]) {
      await assert.rejects(
        () =>
          service.createTerm(
            {
              label: 'Invalid current flag',
              startDate: new Date('2027-02-01'),
              endDate: new Date('2027-06-01'),
              isCurrent: value,
            },
            UNIV_A
          ),
        (err) => err.statusCode === 400 && err.code === 'VALIDATION_ERROR'
      );
      await assert.rejects(
        () => service.updateTerm(TERM_B, { isCurrent: value }, UNIV_A),
        (err) => err.statusCode === 400 && err.code === 'VALIDATION_ERROR'
      );
    }

    assert.equal(termModel.store.length, 2);
    assert.equal(termModel.store.find((term) => term._id === TERM_A).isCurrent, true);
    assert.equal(termModel.store.find((term) => term._id === TERM_B).isCurrent, false);
    assert.equal(termModel.sessions.length, 0);
  });

  it('validates the complete resulting date range for partial term updates and create', async () => {
    const termModel = createMemoryModel();
    termModel.store.push({
      _id: TERM_A,
      universityId: UNIV_A,
      label: 'Sem',
      startDate: new Date('2026-01-01'),
      endDate: new Date('2026-06-01'),
      isCurrent: true,
      __v: 0,
    });
    const service = createAcademicService({ Term: termModel });

    const updatedStart = await service.updateTerm(
      TERM_A,
      { startDate: new Date('2026-03-01') },
      UNIV_A
    );
    assert.equal(updatedStart.startDate.toISOString(), '2026-03-01T00:00:00.000Z');
    assert.equal(updatedStart.endDate.toISOString(), '2026-06-01T00:00:00.000Z');
    assert.equal(updatedStart.__v, 1);

    await assert.rejects(
      () =>
        service.updateTerm(TERM_A, { startDate: new Date('2026-07-01') }, UNIV_A),
      (err) => err.statusCode === 400 && err.code === 'INVALID_DATE_RANGE'
    );
    await assert.rejects(
      () =>
        service.updateTerm(TERM_A, { endDate: new Date('2026-02-01') }, UNIV_A),
      (err) => err.statusCode === 400 && err.code === 'INVALID_DATE_RANGE'
    );
    assert.equal(termModel.store[0].startDate.toISOString(), '2026-03-01T00:00:00.000Z');
    assert.equal(termModel.store[0].endDate.toISOString(), '2026-06-01T00:00:00.000Z');
    assert.equal(termModel.store[0].__v, 1);

    const updatedEnd = await service.updateTerm(
      TERM_A,
      { endDate: new Date('2026-08-01') },
      UNIV_A
    );
    assert.equal(updatedEnd.startDate.toISOString(), '2026-03-01T00:00:00.000Z');
    assert.equal(updatedEnd.endDate.toISOString(), '2026-08-01T00:00:00.000Z');
    assert.equal(updatedEnd.__v, 2);

    await assert.rejects(
      () =>
        service.createTerm(
          {
            label: 'Invalid',
            startDate: new Date('2026-06-01'),
            endDate: new Date('2026-01-01'),
            isCurrent: false,
          },
          UNIV_A
        ),
      (err) => err.statusCode === 400 && err.code === 'INVALID_DATE_RANGE'
    );
  });

  it('rejects concurrent term date updates with 409 instead of persisting an inverted range', async () => {
    const termModel = createMemoryModel();
    termModel.store.push({
      _id: TERM_A,
      universityId: UNIV_A,
      label: 'Sem',
      startDate: new Date('2026-01-01'),
      endDate: new Date('2026-06-01'),
      isCurrent: true,
      __v: 0,
    });
    const stale = cloneDoc(termModel.store[0]);
    termModel.findOne = async () => cloneDoc(stale);
    const service = createAcademicService({ Term: termModel });

    const results = await Promise.allSettled([
      service.updateTerm(TERM_A, { startDate: new Date('2026-05-01') }, UNIV_A),
      service.updateTerm(TERM_A, { endDate: new Date('2026-02-01') }, UNIV_A),
    ]);

    assert.equal(results.filter((result) => result.status === 'fulfilled').length, 1);
    const rejected = results.find((result) => result.status === 'rejected');
    assert.ok(rejected);
    assert.equal(rejected.reason.statusCode, 409);
    assert.equal(rejected.reason.code, 'TERM_CONCURRENT_UPDATE');

    const saved = termModel.store[0];
    assert.equal(saved.startDate < saved.endDate, true);
    assert.equal(termModel.sessions.length, 0);
  });

  it('pins observed term dates in service conditional writes against unversioned date edits', async () => {
    const termModel = createMemoryModel();
    termModel.store.push({
      _id: TERM_A,
      universityId: UNIV_A,
      label: 'Sem',
      startDate: new Date('2026-01-01'),
      endDate: new Date('2026-06-01'),
      isCurrent: true,
      __v: 0,
    });
    const baseFindOneAndUpdate = termModel.findOneAndUpdate;
    termModel.findOneAndUpdate = async (filter, update, options) => {
      termModel.store[0].endDate = new Date('2026-02-01');
      return baseFindOneAndUpdate(filter, update, options);
    };
    const service = createAcademicService({ Term: termModel });

    await assert.rejects(
      () => service.updateTerm(TERM_A, { startDate: new Date('2026-05-01') }, UNIV_A),
      (err) => err.statusCode === 409 && err.code === 'TERM_CONCURRENT_UPDATE'
    );
    assert.equal(termModel.store[0].startDate.toISOString(), '2026-01-01T00:00:00.000Z');
    assert.equal(termModel.store[0].endDate.toISOString(), '2026-02-01T00:00:00.000Z');
    assert.equal(termModel.store[0].__v, 0);
  });

  it('returns 409 TERM_CONCURRENT_UPDATE for a stale version and never sends a false success', async () => {
    const termModel = createMemoryModel();
    termModel.store.push({
      _id: TERM_A,
      universityId: UNIV_A,
      label: 'Sem',
      startDate: new Date('2026-01-01'),
      endDate: new Date('2026-06-01'),
      isCurrent: true,
      __v: 3,
    });
    const stale = { ...cloneDoc(termModel.store[0]), __v: 2 };
    termModel.findOne = async () => cloneDoc(stale);
    const service = createAcademicService({ Term: termModel });

    await assert.rejects(
      () => service.updateTerm(TERM_A, { label: 'Stale' }, UNIV_A),
      (err) => err.statusCode === 409 && err.code === 'TERM_CONCURRENT_UPDATE'
    );
    assert.equal(termModel.store[0].label, 'Sem');
    assert.equal(termModel.store[0].__v, 3);

    const controller = createAcademicController(service);
    let nextErr = null;
    const res = {
      status() {
        throw new Error('res.status must not be called for a failed update');
      },
      json() {
        throw new Error('res.json must not be called for a failed update');
      },
    };
    await controller.updateTerm(
      {
        validated: { params: { id: TERM_A }, body: { label: 'Stale' } },
        universityId: UNIV_A,
      },
      res,
      (err) => {
        nextErr = err;
      }
    );
    assert.equal(nextErr.statusCode, 409);
    assert.equal(nextErr.code, 'TERM_CONCURRENT_UPDATE');
  });

  it('returns 404 TERM_NOT_FOUND without a false success when updating a missing term', async () => {
    const termModel = createMemoryModel();
    const service = createAcademicService({ Term: termModel });
    const missingId = '675f00000000000000000099';

    await assert.rejects(
      () => service.updateTerm(missingId, { label: 'Missing' }, UNIV_A),
      (err) => err.statusCode === 404 && err.code === 'TERM_NOT_FOUND'
    );
    assert.equal(termModel.sessions.length, 0);
    assert.equal(
      termModel.operations.some((op) => op.op === 'findOneAndUpdate'),
      false
    );

    const controller = createAcademicController(service);
    let nextErr = null;
    const res = {
      status() {
        throw new Error('res.status must not be called for a failed update');
      },
      json() {
        throw new Error('res.json must not be called for a failed update');
      },
    };
    await controller.updateTerm(
      {
        validated: { params: { id: missingId }, body: { label: 'Missing' } },
        universityId: UNIV_A,
      },
      res,
      (err) => {
        nextErr = err;
      }
    );
    assert.equal(nextErr.statusCode, 404);
    assert.equal(nextErr.code, 'TERM_NOT_FOUND');
  });

  it('enforces cross-field term date validation at the model level for ranges and invalid dates', async () => {
    const invalid = new Term({
      universityId: UNIV_A,
      label: 'Invalid',
      startDate: new Date('2026-06-01'),
      endDate: new Date('2026-01-01'),
    });
    await assert.rejects(
      () => invalid.validate(),
      (err) =>
        err.name === 'ValidationError' &&
        Boolean(err.errors.startDate) &&
        /earlier than endDate/.test(err.errors.startDate.message)
    );

    const invalidDate = new Term({
      universityId: UNIV_A,
      label: 'Invalid Date',
      startDate: new Date('invalid'),
      endDate: new Date('2026-06-01'),
    });
    await assert.rejects(
      () => invalidDate.validate(),
      (err) => err.name === 'ValidationError' && Boolean(err.errors.startDate)
    );

    const valid = new Term({
      universityId: UNIV_A,
      label: 'Valid',
      startDate: new Date('2026-01-01'),
      endDate: new Date('2026-06-01'),
    });
    await valid.validate();
  });

  it('increments the demoted version through createTerm and rejects a stale pre-demotion update', async () => {
    const termModel = createMemoryModel();
    termModel.store.push({
      _id: TERM_A,
      universityId: UNIV_A,
      label: 'Current',
      startDate: new Date('2026-01-01'),
      endDate: new Date('2026-06-01'),
      isCurrent: true,
      __v: 0,
    });
    const staleTerm = cloneDoc(termModel.store[0]);
    const service = createAcademicService({ Term: termModel });

    const replacement = await service.createTerm(
      {
        label: 'Replacement',
        startDate: new Date('2026-09-01'),
        endDate: new Date('2027-01-15'),
        isCurrent: true,
      },
      UNIV_A
    );

    const demoted = termModel.store.find((term) => term._id === TERM_A);
    assert.equal(demoted.isCurrent, false);
    assert.equal(demoted.__v, 1);
    assert.equal(replacement.isCurrent, true);
    assert.equal(replacement.__v, 0);

    termModel.findOne = async () => cloneDoc(staleTerm);
    await assert.rejects(
      () => service.updateTerm(TERM_A, { label: 'Stale update' }, UNIV_A),
      (err) => err.statusCode === 409 && err.code === 'TERM_CONCURRENT_UPDATE'
    );
    assert.equal(demoted.label, 'Current');
    assert.equal(demoted.__v, 1);
  });

  it('increments the demoted version through updateTerm without double-incrementing the replacement', async () => {
    const termModel = createMemoryModel();
    termModel.store.push(
      {
        _id: TERM_A,
        universityId: UNIV_A,
        label: 'Current',
        startDate: new Date('2026-01-01'),
        endDate: new Date('2026-06-01'),
        isCurrent: true,
        __v: 0,
      },
      {
        _id: TERM_B,
        universityId: UNIV_A,
        label: 'Next',
        startDate: new Date('2026-09-01'),
        endDate: new Date('2027-01-15'),
        isCurrent: false,
        __v: 0,
      }
    );
    const staleTerm = cloneDoc(termModel.store[0]);
    const service = createAcademicService({ Term: termModel });

    const promoted = await service.updateTerm(TERM_B, { isCurrent: true }, UNIV_A);
    assert.equal(promoted.isCurrent, true);
    assert.equal(promoted.__v, 1);

    const demoted = termModel.store.find((term) => term._id === TERM_A);
    assert.equal(demoted.isCurrent, false);
    assert.equal(demoted.__v, 1);
    assert.equal(termModel.sessions.length, 1);
    assert.equal(termModel.sessions[0].committed, true);
    assert.equal(termModel.sessions[0].ended, true);
    assert.ok(
      termModel.operations
        .filter((op) => op.op === 'findOne' || op.op === 'updateMany' || op.op === 'findOneAndUpdate')
        .every((op) => op.session === termModel.sessions[0])
    );

    termModel.findOne = async () => cloneDoc(staleTerm);
    await assert.rejects(
      () => service.updateTerm(TERM_A, { label: 'Stale update' }, UNIV_A),
      (err) => err.statusCode === 409 && err.code === 'TERM_CONCURRENT_UPDATE'
    );
    assert.equal(demoted.label, 'Current');
    assert.equal(demoted.__v, 1);
  });

  it('distinguishes a term deleted between lookup and conditional update from a version conflict', async () => {
    const termModel = createMemoryModel();
    termModel.store.push({
      _id: TERM_A,
      universityId: UNIV_A,
      label: 'Soon Deleted',
      startDate: new Date('2026-01-01'),
      endDate: new Date('2026-06-01'),
      isCurrent: true,
      __v: 0,
    });
    termModel.findOneAndUpdate = async () => {
      termModel.store.length = 0;
      return null;
    };
    const service = createAcademicService({ Term: termModel });

    await assert.rejects(
      () => service.updateTerm(TERM_A, { label: 'After deletion' }, UNIV_A),
      (err) => err.statusCode === 404 && err.code === 'TERM_NOT_FOUND'
    );

    termModel.findOne = async () => null;
    await assert.rejects(
      () => service.updateTerm(TERM_A, { label: 'Already missing' }, UNIV_A),
      (err) => err.statusCode === 404 && err.code === 'TERM_NOT_FOUND'
    );
  });

  it('maps invalid dates, Mongoose CastError, and transaction/database failures to controlled errors', async () => {
    const invalidDateModel = createMemoryModel();
    const invalidDateService = createAcademicService({ Term: invalidDateModel });
    await assert.rejects(
      () =>
        invalidDateService.createTerm(
          {
            label: 'Invalid Date',
            startDate: new Date('invalid'),
            endDate: new Date('2026-06-01'),
            isCurrent: true,
          },
          UNIV_A
        ),
      (err) =>
        err.statusCode === 400 &&
        err.code === 'INVALID_DATE_RANGE' &&
        invalidDateModel.sessions.length === 0
    );

    const castModel = createMemoryModel();
    castModel.store.push({
      _id: TERM_A,
      universityId: UNIV_A,
      label: 'Sem',
      startDate: new Date('2026-01-01'),
      endDate: new Date('2026-06-01'),
      isCurrent: true,
      __v: 0,
    });
    castModel.findOneAndUpdate = async () => {
      throw new mongoose.Error.CastError('Date', 'not-a-date', 'startDate');
    };
    const castService = createAcademicService({ Term: castModel });
    await assert.rejects(
      () => castService.updateTerm(TERM_A, { startDate: '2026-03-01' }, UNIV_A),
      (err) =>
        err.statusCode === 400 &&
        err.code === 'INVALID_DATE_RANGE' &&
        !/not-a-date/.test(err.message)
    );

    const topologyModel = createMemoryModel();
    const topologyError = new Error(
      'Transaction numbers are only allowed on a replica set member or mongod'
    );
    topologyError.name = 'MongoServerError';
    topologyError.code = 20;
    topologyModel.startSession = async () => {
      throw topologyError;
    };
    const topologyService = createAcademicService({ Term: topologyModel });
    await assert.rejects(
      () =>
        topologyService.createTerm(
          {
            label: 'Topology',
            startDate: new Date('2026-09-01'),
            endDate: new Date('2027-01-15'),
            isCurrent: true,
          },
          UNIV_A
        ),
      (err) =>
        err.statusCode === 503 &&
        err.code === 'TRANSACTIONS_UNAVAILABLE' &&
        !/replica set|mongod|Transaction numbers/i.test(err.message)
    );

    const transientModel = createMemoryModel();
    transientModel.store.push({
      _id: TERM_A,
      universityId: UNIV_A,
      label: 'Current',
      startDate: new Date('2026-01-01'),
      endDate: new Date('2026-06-01'),
      isCurrent: true,
      __v: 0,
    });
    const transientError = new Error('WriteConflict: internal lock details');
    transientError.name = 'MongoServerError';
    transientError.errorLabels = ['TransientTransactionError'];
    transientModel.updateMany = async (_filter, _update, options = {}) => {
      transientModel.operations.push({ op: 'updateMany', session: options.session || null });
      throw transientError;
    };
    const transientService = createAcademicService({ Term: transientModel });
    await assert.rejects(
      () =>
        transientService.createTerm(
          {
            label: 'Transient',
            startDate: new Date('2026-09-01'),
            endDate: new Date('2027-01-15'),
            isCurrent: true,
          },
          UNIV_A
        ),
      (err) =>
        err.statusCode === 409 &&
        err.code === 'TRANSACTION_CONFLICT' &&
        !/WriteConflict|internal/i.test(err.message)
    );
    assert.equal(transientModel.store.find((term) => term._id === TERM_A).isCurrent, true);
    assert.equal(transientModel.sessions[0].aborted, true);
    assert.equal(transientModel.sessions[0].ended, true);

    const databaseModel = createMemoryModel();
    const databaseError = new Error(
      'mongodb://user:secret@cluster.example.net/database connection failed'
    );
    databaseError.name = 'MongoServerError';
    databaseError.code = 999;
    databaseModel.create = async () => {
      throw databaseError;
    };
    const databaseService = createAcademicService({ Term: databaseModel });
    await assert.rejects(
      () =>
        databaseService.createTerm(
          {
            label: 'Database failure',
            startDate: new Date('2026-09-01'),
            endDate: new Date('2027-01-15'),
            isCurrent: false,
          },
          UNIV_A
        ),
      (err) =>
        err.statusCode === 503 &&
        err.code === 'TERM_CREATE_OUTCOME_UNKNOWN' &&
        /reconcil/i.test(err.message) &&
        !/please retry|mongodb|secret|cluster/i.test(err.message)
    );

    const duplicateModel = createMemoryModel();
    const duplicateError = new Error('E11000 duplicate key');
    duplicateError.code = 11000;
    duplicateModel.create = async () => {
      throw duplicateError;
    };
    const duplicateService = createAcademicService({ Term: duplicateModel });
    await assert.rejects(
      () =>
        duplicateService.createTerm(
          {
            label: 'Duplicate',
            startDate: new Date('2026-09-01'),
            endDate: new Date('2027-01-15'),
            isCurrent: false,
          },
          UNIV_A
        ),
      (err) => err.statusCode === 409 && err.code === 'CURRENT_TERM_CONFLICT'
    );
  });

  it('memory model test double rejects single-document create options usage with an explicit guard', async () => {
    const termModel = createMemoryModel();
    // This guard belongs only to the in-memory test double; it does not assert
    // Mongoose create() behavior.
    await assert.rejects(
      () =>
        termModel.create(
          {
            universityId: UNIV_A,
            label: 'Bad usage',
            startDate: new Date('2026-01-01'),
            endDate: new Date('2026-06-01'),
          },
          { session: { id: 'fake' } }
        ),
      (err) => err.name === 'InvalidCreateUsageError' && /array/i.test(err.message)
    );
    assert.equal(termModel.store.length, 0);
  });

  it('inserts through the real Mongoose Model.create array contract with the session option', async () => {
    const inserts = [];
    const session = new FakeSession('real-model-session');
    await withCollectionStubs(
      {
        insertOne: async (doc, options = {}) => {
          inserts.push({ doc, options });
          return { acknowledged: true, insertedId: doc._id };
        },
      },
      async () => {
        const [created] = await Term.create(
          [
            {
              universityId: UNIV_A,
              label: 'Real Model',
              startDate: new Date('2026-01-01'),
              endDate: new Date('2026-06-01'),
              isCurrent: true,
            },
          ],
          { session }
        );
        assert.equal(created.label, 'Real Model');
      }
    );
    assert.equal(inserts.length, 1);
    assert.equal(inserts[0].options.session, session);
    assert.equal(inserts[0].doc.label, 'Real Model');
  });

  it('validates partial findOneAndUpdate ranges through real Mongoose middleware and propagates the session', async () => {
    const calls = [];
    const session = new FakeSession('middleware-session');
    const existing = {
      _id: TERM_A,
      universityId: UNIV_A,
      label: 'Sem',
      startDate: new Date('2026-01-01'),
      endDate: new Date('2026-06-01'),
      isCurrent: true,
      __v: 0,
    };
    const filter = { _id: TERM_A, universityId: UNIV_A, __v: 0 };

    await withCollectionStubs(
      {
        findOne: async (query, options = {}) => {
          calls.push({ op: 'findOne', query, options });
          return existing;
        },
        findOneAndUpdate: async (query, update, options = {}) => {
          calls.push({ op: 'findOneAndUpdate', query, update, options });
          return null;
        },
      },
      async () => {
        await assert.rejects(
          () =>
            Term.findOneAndUpdate(
              filter,
              { $set: { startDate: new Date('2026-07-01') } },
              { new: true, runValidators: true, session }
            ),
          (err) => err.name === 'ValidationError' && Boolean(err.errors.startDate)
        );
        assert.equal(calls.filter((call) => call.op === 'findOneAndUpdate').length, 0);
        assert.equal(calls[0].op, 'findOne');
        assert.equal(calls[0].options.session, session);

        calls.length = 0;
        await Term.findOneAndUpdate(
          filter,
          { $set: { startDate: new Date('2026-03-01') } },
          { new: true, runValidators: true, session }
        );
        const findCall = calls.find((call) => call.op === 'findOne');
        const updateCall = calls.find((call) => call.op === 'findOneAndUpdate');
        assert.ok(findCall);
        assert.ok(updateCall);
        assert.equal(findCall.options.session, session);
        assert.equal(updateCall.options.session, session);
        assert.equal(
          new Date(updateCall.update.$set.startDate).toISOString(),
          '2026-03-01T00:00:00.000Z'
        );
      }
    );
  });

  it('pins stored counterpart term dates in partial findOneAndUpdate queries', async () => {
    const observedStart = new Date('2026-01-01');
    const observedEnd = new Date('2026-06-01');
    const existing = {
      _id: TERM_A,
      universityId: UNIV_A,
      label: 'Sem',
      startDate: observedStart,
      endDate: observedEnd,
      isCurrent: true,
      __v: 0,
    };
    const updates = [];
    const filter = { _id: TERM_A, universityId: UNIV_A, __v: 0 };

    await withCollectionStubs(
      {
        findOne: async () => existing,
        findOneAndUpdate: async (query, update) => {
          updates.push({ query, update });
          return null;
        },
      },
      async () => {
        await Term.findOneAndUpdate(
          filter,
          { $set: { startDate: new Date('2026-03-01') } },
          { runValidators: true }
        );
        await Term.findOneAndUpdate(
          filter,
          { $set: { endDate: new Date('2026-08-01') } },
          { runValidators: true }
        );
        await Term.findOneAndUpdate(
          filter,
          {
            $set: {
              startDate: new Date('2026-03-01'),
              endDate: new Date('2026-08-01'),
            },
          },
          { runValidators: true }
        );
      }
    );

    assert.equal(updates.length, 3);
    assert.equal(updates[0].query.$and.length, 1);
    assert.equal(updates[0].query.$and[0].endDate.toISOString(), observedEnd.toISOString());
    assert.equal(updates[1].query.$and.length, 1);
    assert.equal(
      updates[1].query.$and[0].startDate.toISOString(),
      observedStart.toISOString()
    );
    assert.equal(updates[2].query.$and, undefined);
  });

  it('rejects invalid date values and unsupported date update shapes in real Mongoose term middleware', async () => {
    const calls = [];
    const filter = { _id: TERM_A, universityId: UNIV_A, __v: 0 };
    await withCollectionStubs(
      {
        findOne: async () => {
          calls.push({ op: 'findOne' });
          return null;
        },
        findOneAndUpdate: async () => {
          calls.push({ op: 'findOneAndUpdate' });
          return null;
        },
        updateOne: async () => {
          calls.push({ op: 'updateOne' });
          return { acknowledged: true };
        },
        updateMany: async () => {
          calls.push({ op: 'updateMany' });
          return { acknowledged: true, matchedCount: 0, modifiedCount: 0 };
        },
      },
      async () => {
        await assert.rejects(
          () =>
            Term.findOneAndUpdate(
              filter,
              { $set: { startDate: new Date('invalid') } },
              { runValidators: true }
            ),
          (err) => err.name === 'ValidationError' && Boolean(err.errors.startDate)
        );

        await assert.rejects(
          () =>
            Term.findOneAndUpdate(
              filter,
              [{ $set: { startDate: new Date('2026-01-01') } }],
              { runValidators: true }
            ),
          (err) => err.name === 'ValidationError'
        );

        await assert.rejects(
          () =>
            Term.findOneAndUpdate(
              filter,
              { $unset: { endDate: 1 } },
              { runValidators: true }
            ),
          (err) => err.name === 'ValidationError'
        );

        await assert.rejects(
          () =>
            Term.updateOne(
              filter,
              { $set: { startDate: new Date('2026-03-01') } },
              { runValidators: true }
            ),
          (err) => err.name === 'ValidationError'
        );

        await assert.rejects(
          () =>
            Term.updateMany(
              { universityId: UNIV_A },
              { $unset: { endDate: 1 } },
              { runValidators: true }
            ),
          (err) => err.name === 'ValidationError'
        );
      }
    );
    assert.equal(calls.length, 0);
  });

  it('allows non-date term demotion updateMany through the real Mongoose middleware with a session', async () => {
    const calls = [];
    const session = new FakeSession('demotion-session');
    await withCollectionStubs(
      {
        updateMany: async (filter, update, options = {}) => {
          calls.push({ filter, update, options });
          return { acknowledged: true, matchedCount: 1, modifiedCount: 1 };
        },
      },
      async () => {
        await Term.updateMany(
          { universityId: UNIV_A, isCurrent: true },
          { $set: { isCurrent: false }, $inc: { __v: 1 } },
          { session }
        );
      }
    );
    assert.equal(calls.length, 1);
    assert.equal(calls[0].options.session, session);
    assert.equal(calls[0].update.$set.isCurrent, false);
    assert.equal(calls[0].update.$set.updatedAt instanceof Date, true);
    assert.equal(calls[0].update.$setOnInsert.createdAt instanceof Date, true);
    assert.equal(calls[0].update.$inc.__v, 1);
  });

  it('preserves AppError instances raised while writing terms', async () => {
    const termModel = createMemoryModel();
    const appError = new AppError('Explicit term failure', 422, 'TERM_DOMAIN_ERROR');
    termModel.create = async () => {
      throw appError;
    };
    const service = createAcademicService({ Term: termModel });

    await assert.rejects(
      () =>
        service.createTerm(
          {
            label: 'AppError term',
            startDate: new Date('2026-01-01'),
            endDate: new Date('2026-06-01'),
            isCurrent: false,
          },
          UNIV_A
        ),
      (err) =>
        err === appError &&
        err.statusCode === 422 &&
        err.code === 'TERM_DOMAIN_ERROR' &&
        err.message === 'Explicit term failure'
    );
  });

  it('detects transient transaction labels via hasErrorLabel and errorLabels without leaking details', async () => {
    const methodError = new Error(
      'Transaction failed: mongodb://user:secret@cluster.example.net/database'
    );
    methodError.name = 'MongoServerError';
    methodError.code = 251;
    methodError.hasErrorLabel = (label) => label === 'TransientTransactionError';

    const methodResult = await captureCurrentTermCreateError(methodError);
    assert.equal(methodResult.err.statusCode, 409);
    assert.equal(methodResult.err.code, 'TRANSACTION_CONFLICT');
    assert.doesNotMatch(methodResult.err.message, /mongodb|secret|cluster/i);
    assert.equal(methodResult.termModel.sessions[0].aborted, true);
    assert.equal(methodResult.termModel.sessions[0].ended, true);
    assert.equal(
      methodResult.termModel.store.find((term) => term._id === TERM_A).isCurrent,
      true
    );

    const arrayError = new Error('Transaction failed: internal driver detail');
    arrayError.name = 'MongoServerError';
    arrayError.errorLabels = ['TransientTransactionError'];

    const arrayResult = await captureCurrentTermCreateError(arrayError);
    assert.equal(arrayResult.err.statusCode, 409);
    assert.equal(arrayResult.err.code, 'TRANSACTION_CONFLICT');
    assert.doesNotMatch(arrayResult.err.message, /internal driver/i);
    assert.equal(arrayResult.termModel.sessions[0].aborted, true);
    assert.equal(arrayResult.termModel.sessions[0].ended, true);
    assert.equal(
      arrayResult.termModel.store.find((term) => term._id === TERM_A).isCurrent,
      true
    );
  });

  it('maps UnknownTransactionCommitResult to an ambiguous commit error without retry guidance', async () => {
    const methodError = new Error(
      'Transaction commit failed: mongodb://user:secret@cluster.example.net/database'
    );
    methodError.name = 'MongoServerError';
    methodError.hasErrorLabel = (label) => label === 'UnknownTransactionCommitResult';

    const methodResult = await captureCurrentTermCreateError(methodError);
    assert.equal(methodResult.err.statusCode, 503);
    assert.equal(methodResult.err.code, 'TRANSACTION_COMMIT_UNKNOWN');
    assert.match(methodResult.err.message, /reconcil/i);
    assert.doesNotMatch(
      methodResult.err.message,
      /please retry|mongodb|secret|cluster/i
    );
    assert.equal(methodResult.termModel.sessions[0].aborted, true);
    assert.equal(
      methodResult.termModel.store.find((term) => term._id === TERM_A).isCurrent,
      true
    );

    const labelArrayError = new Error('Commit result unknown: internal driver detail');
    labelArrayError.name = 'MongoServerError';
    labelArrayError.errorLabels = [
      'TransientTransactionError',
      'UnknownTransactionCommitResult',
    ];
    const arrayResult = await captureCurrentTermCreateError(labelArrayError);
    assert.equal(arrayResult.err.statusCode, 503);
    assert.equal(arrayResult.err.code, 'TRANSACTION_COMMIT_UNKNOWN');
    assert.match(arrayResult.err.message, /reconcil/i);
    assert.doesNotMatch(arrayResult.err.message, /please retry|internal driver/i);
  });

  it('maps write conflicts to TRANSACTION_CONFLICT rather than stale term version errors', async () => {
    const codeError = new Error('WriteConflict: internal lock details');
    codeError.name = 'MongoServerError';
    codeError.code = 112;

    const codeNameError = new Error('WriteConflict: hidden lock details');
    codeNameError.name = 'MongoServerError';
    codeNameError.codeName = 'WriteConflict';

    for (const error of [codeError, codeNameError]) {
      const { err } = await captureCurrentTermCreateError(error);
      assert.equal(err.statusCode, 409);
      assert.equal(err.code, 'TRANSACTION_CONFLICT');
      assert.notEqual(err.code, 'TERM_CONCURRENT_UPDATE');
      assert.doesNotMatch(err.message, /WriteConflict|internal|hidden/i);
    }
  });

  it('distinguishes unsupported transaction topology errors from unrelated code 20 errors', async () => {
    const topologyError = new Error(
      'Transaction numbers are only allowed on a replica set member or mongod'
    );
    topologyError.name = 'MongoServerError';
    topologyError.code = 20;
    topologyError.codeName = 'IllegalOperation';

    const topologyResult = await captureCurrentTermCreateError(topologyError, {
      atStartSession: true,
    });
    assert.equal(topologyResult.err.statusCode, 503);
    assert.equal(topologyResult.err.code, 'TRANSACTIONS_UNAVAILABLE');
    assert.doesNotMatch(topologyResult.err.message, /replica set|mongod|Transaction numbers/i);

    const codeNameError = new Error('Server capability mismatch');
    codeNameError.name = 'MongoServerError';
    codeNameError.codeName = 'TransactionNotSupported';

    const codeNameResult = await captureCurrentTermCreateError(codeNameError, {
      atStartSession: true,
    });
    assert.equal(codeNameResult.err.statusCode, 503);
    assert.equal(codeNameResult.err.code, 'TRANSACTIONS_UNAVAILABLE');

    const unrelatedError = new Error(
      'Cannot run command: mongodb://user:secret@cluster.example.net/database'
    );
    unrelatedError.name = 'MongoServerError';
    unrelatedError.code = 20;
    unrelatedError.codeName = 'IllegalOperation';

    const unrelatedResult = await captureCurrentTermCreateError(unrelatedError, {
      atStartSession: true,
    });
    assert.equal(unrelatedResult.err.statusCode, 503);
    assert.equal(unrelatedResult.err.code, 'DATABASE_UNAVAILABLE');
    assert.notEqual(unrelatedResult.err.code, 'TRANSACTIONS_UNAVAILABLE');
    assert.doesNotMatch(unrelatedResult.err.message, /mongodb|secret|cluster|Cannot run/i);
    assert.equal(
      unrelatedResult.termModel.store.find((term) => term._id === TERM_A).isCurrent,
      true
    );
  });

  it('allows valid plain and $set/$inc date updates through real Mongoose middleware with a session', async () => {
    const calls = [];
    const session = new FakeSession('valid-update-session');
    const existing = {
      _id: TERM_A,
      universityId: UNIV_A,
      label: 'Sem',
      startDate: new Date('2026-01-01'),
      endDate: new Date('2026-06-01'),
      isCurrent: true,
      __v: 0,
    };
    const filter = { _id: TERM_A, universityId: UNIV_A, __v: 0 };

    await withCollectionStubs(
      {
        findOne: async (query, options = {}) => {
          calls.push({ op: 'findOne', query, options });
          return existing;
        },
        findOneAndUpdate: async (query, update, options = {}) => {
          calls.push({ op: 'findOneAndUpdate', query, update, options });
          return null;
        },
      },
      async () => {
        await Term.findOneAndUpdate(
          filter,
          { startDate: new Date('2026-03-01') },
          { new: true, runValidators: true, session }
        );

        const plainRead = calls.find((call) => call.op === 'findOne');
        const plainUpdate = calls.find((call) => call.op === 'findOneAndUpdate');
        assert.ok(plainRead);
        assert.ok(plainUpdate);
        assert.equal(plainRead.options.session, session);
        assert.equal(plainUpdate.options.session, session);
        assert.equal(
          new Date(plainUpdate.update.$set.startDate).toISOString(),
          '2026-03-01T00:00:00.000Z'
        );

        calls.length = 0;
        await Term.findOneAndUpdate(
          filter,
          { $set: { endDate: new Date('2026-08-01') }, $inc: { __v: 1 } },
          { new: true, runValidators: true, session }
        );

        const operatorRead = calls.find((call) => call.op === 'findOne');
        const operatorUpdate = calls.find((call) => call.op === 'findOneAndUpdate');
        assert.ok(operatorRead);
        assert.ok(operatorUpdate);
        assert.equal(operatorRead.options.session, session);
        assert.equal(operatorUpdate.options.session, session);
        assert.equal(
          new Date(operatorUpdate.update.$set.endDate).toISOString(),
          '2026-08-01T00:00:00.000Z'
        );
        assert.equal(operatorUpdate.update.$inc.__v, 1);
      }
    );
  });

  it('rejects unsupported update shapes, upserts, metadata date changes and replacements in real middleware', async () => {
    const calls = [];
    const existing = {
      _id: TERM_A,
      universityId: UNIV_A,
      label: 'Sem',
      startDate: new Date('2026-01-01'),
      endDate: new Date('2026-06-01'),
      isCurrent: true,
      __v: 0,
    };
    const filter = { _id: TERM_A, universityId: UNIV_A, __v: 0 };
    const replacement = {
      universityId: UNIV_A,
      label: 'Replacement',
      startDate: new Date('2026-01-01'),
      endDate: new Date('2026-06-01'),
      isCurrent: false,
    };

    await withCollectionStubs(
      {
        findOne: async () => {
          calls.push({ op: 'findOne' });
          return existing;
        },
        findOneAndUpdate: async () => {
          calls.push({ op: 'findOneAndUpdate' });
          return null;
        },
        updateOne: async () => {
          calls.push({ op: 'updateOne' });
          return { acknowledged: true };
        },
        updateMany: async () => {
          calls.push({ op: 'updateMany' });
          return { acknowledged: true, matchedCount: 0, modifiedCount: 0 };
        },
        replaceOne: async () => {
          calls.push({ op: 'replaceOne' });
          return { acknowledged: true };
        },
        findOneAndReplace: async () => {
          calls.push({ op: 'findOneAndReplace' });
          return null;
        },
        bulkWrite: async () => {
          calls.push({ op: 'bulkWrite' });
          return { acknowledged: true };
        },
      },
      async () => {
        const invalidFindUpdates = [
          {},
          { $set: null },
          { $set: undefined },
          { $set: {} },
          { $unset: { endDate: 1 } },
          { $rename: { startDate: 'endDate' } },
          { $inc: { startDate: 1 } },
          { $inc: {} },
          { $inc: null },
          { $min: { startDate: new Date('2026-01-01') } },
          { $foo: { startDate: new Date('2026-01-01') } },
          { $setOnInsert: { startDate: new Date('2026-01-01') } },
          { $setOnInsert: { createdAt: new Date('2026-01-01') } },
          { $setOnInsert: [] },
          { label: 'Mixed', $set: { label: 'Mixed 2' } },
          { $set: [] },
          { $inc: [] },
          { $set: { 'startDate.day': 1 } },
          { $inc: { __v: 'one' } },
          [{ $set: { startDate: new Date('2026-01-01') } }],
        ];

        for (const update of invalidFindUpdates) {
          await assert.rejects(
            () => Term.findOneAndUpdate(filter, update, { runValidators: true }),
            (err) => err.name === 'ValidationError'
          );
        }

        await assert.rejects(
          () =>
            Term.findOneAndUpdate(
              filter,
              { $set: { label: 'Upsert' } },
              { runValidators: true, upsert: true }
            ),
          (err) => err.name === 'ValidationError'
        );

        const invalidMetadataUpdates = [
          {},
          { $set: null },
          { $set: {} },
          { $set: { startDate: new Date('2026-03-01') } },
          { startDate: new Date('2026-03-01') },
          { $unset: { endDate: 1 } },
          { $rename: { startDate: 'endDate' } },
          { $inc: { startDate: 1 } },
          { $inc: {} },
          { $foo: { isCurrent: false } },
          { $setOnInsert: { isCurrent: false } },
          { $setOnInsert: { createdAt: new Date('2026-01-01') } },
          { label: 'Mixed', $set: { label: 'Mixed 2' } },
          { $set: { isCurrent: false }, $inc: { __v: 'one' } },
          [{ $set: { startDate: new Date('2026-01-01') } }],
        ];

        for (const update of invalidMetadataUpdates) {
          await assert.rejects(
            () =>
              Term.updateOne(filter, update, {
                runValidators: true,
              }),
            (err) => err.name === 'ValidationError'
          );
          await assert.rejects(
            () =>
              Term.updateMany({ universityId: UNIV_A }, update, {
                runValidators: true,
              }),
            (err) => err.name === 'ValidationError'
          );
        }

        await assert.rejects(
          () =>
            Term.updateOne(
              filter,
              { $set: { isCurrent: false } },
              { runValidators: true, upsert: true }
            ),
          (err) => err.name === 'ValidationError'
        );
        await assert.rejects(
          () =>
            Term.updateMany(
              { universityId: UNIV_A },
              { $set: { isCurrent: false } },
              { runValidators: true, upsert: true }
            ),
          (err) => err.name === 'ValidationError'
        );

        await assert.rejects(
          () => Term.replaceOne(filter, replacement, { runValidators: true }),
          (err) => err.name === 'ValidationError' && /not supported/i.test(err.message)
        );
        await assert.rejects(
          () =>
            Term.findOneAndReplace(filter, replacement, {
              new: true,
              runValidators: true,
            }),
          (err) => err.name === 'ValidationError' && /not supported/i.test(err.message)
        );
        await assert.rejects(
          () =>
            Term.bulkWrite([
              {
                updateOne: {
                  filter,
                  update: { $set: { startDate: new Date('2026-03-01') } },
                },
              },
            ]),
          (err) => err.name === 'ValidationError' && /not supported/i.test(err.message)
        );
        await assert.rejects(
          () =>
            Term.bulkWrite([
              {
                replaceOne: {
                  filter,
                  replacement,
                },
              },
            ]),
          (err) => err.name === 'ValidationError' && /not supported/i.test(err.message)
        );
      }
    );
    assert.equal(calls.length, 0);
  });

  it('allows legitimate non-date metadata updateOne updates with __v increment and session', async () => {
    const calls = [];
    const session = new FakeSession('metadata-update-session');
    const filter = { _id: TERM_A, universityId: UNIV_A, __v: 0 };

    await withCollectionStubs(
      {
        updateOne: async (query, update, options = {}) => {
          calls.push({ query, update, options });
          return { acknowledged: true, matchedCount: 1, modifiedCount: 1 };
        },
      },
      async () => {
        await Term.updateOne(
          filter,
          { $set: { label: 'Renamed', isCurrent: false }, $inc: { __v: 1 } },
          { session }
        );
      }
    );
    assert.equal(calls.length, 1);
    assert.equal(calls[0].options.session, session);
    assert.equal(calls[0].update.$set.label, 'Renamed');
    assert.equal(calls[0].update.$set.isCurrent, false);
    assert.equal(calls[0].update.$inc.__v, 1);
  });

  it('strictly rejects unsupported fields on department and course PATCH schemas', () => {
    const validDepartment = academicValidation.updateDepartment.safeParse({
      params: { id: DEPT_A },
      body: { name: 'Software Engineering', description: 'Updated department' },
    });
    assert.equal(validDepartment.success, true);

    for (const body of [
      { name: 'Software Engineering', universityId: UNIV_B },
      { description: 'Updated department', normalizedName: 'software engineering' },
      { name: 'Software Engineering', unknown: 'field' },
      { universityId: UNIV_B },
      {},
    ]) {
      const parsed = academicValidation.updateDepartment.safeParse({
        params: { id: DEPT_A },
        body,
      });
      assert.equal(parsed.success, false, `Department PATCH should reject ${JSON.stringify(body)}`);
    }

    const validCourse = academicValidation.updateCourse.safeParse({
      params: { id: COURSE_A },
      body: { code: 'SEng3041', name: 'Software Architecture', outline: 'Updated outline' },
    });
    assert.equal(validCourse.success, true);

    for (const body of [
      { name: 'Software Architecture', universityId: UNIV_B },
      { code: 'SEng3041', normalizedName: 'software architecture' },
      { outline: 'Updated outline', unknown: 'field' },
      { universityId: UNIV_B },
      {},
    ]) {
      const parsed = academicValidation.updateCourse.safeParse({
        params: { id: COURSE_A },
        body,
      });
      assert.equal(parsed.success, false, `Course PATCH should reject ${JSON.stringify(body)}`);
    }
  });

  it('accepts only full ISO 8601 UTC term timestamps and transforms them to Date', () => {
    const validStart = '2026-09-01T00:00:00.000Z';
    const validEnd = '2027-01-15T12:30:45.678Z';

    const parsedCreate = academicValidation.createTerm.safeParse({
      body: {
        label: 'Semester 1',
        startDate: validStart,
        endDate: validEnd,
      },
    });
    assert.equal(parsedCreate.success, true);
    assert.equal(parsedCreate.data.body.startDate instanceof Date, true);
    assert.equal(parsedCreate.data.body.endDate instanceof Date, true);
    assert.equal(parsedCreate.data.body.startDate.toISOString(), validStart);
    assert.equal(parsedCreate.data.body.endDate.toISOString(), validEnd);

    const parsedWithoutMilliseconds = academicValidation.createTerm.safeParse({
      body: {
        label: 'Semester 2',
        startDate: '2026-09-01T00:00:00Z',
        endDate: '2027-01-15T00:00:00Z',
      },
    });
    assert.equal(parsedWithoutMilliseconds.success, true);
    assert.equal(
      parsedWithoutMilliseconds.data.body.startDate.toISOString(),
      '2026-09-01T00:00:00.000Z'
    );

    const invalidDateValues = [
      null,
      true,
      false,
      0,
      1,
      -1,
      1710000000000,
      '',
      'not-a-date',
      '2026-09-01',
      '2026-09-01T00:00:00',
      '2026-09-01T00:00:00+00:00',
      '2026-09-01T03:00:00+03:00',
    ];

    for (const field of ['startDate', 'endDate']) {
      for (const value of invalidDateValues) {
        const createBody = {
          label: 'Invalid Term',
          startDate: field === 'startDate' ? value : validStart,
          endDate: field === 'endDate' ? value : validEnd,
        };
        const createParsed = academicValidation.createTerm.safeParse({ body: createBody });
        assert.equal(
          createParsed.success,
          false,
          `createTerm should reject ${field}=${String(value)}`
        );

        const updateParsed = academicValidation.updateTerm.safeParse({
          params: { id: TERM_A },
          body: { [field]: value },
        });
        assert.equal(
          updateParsed.success,
          false,
          `updateTerm should reject ${field}=${String(value)}`
        );
      }
    }

    const validPartialStart = academicValidation.updateTerm.safeParse({
      params: { id: TERM_A },
      body: { startDate: validStart },
    });
    assert.equal(validPartialStart.success, true);
    assert.equal(validPartialStart.data.body.startDate instanceof Date, true);
    assert.equal(validPartialStart.data.body.startDate.toISOString(), validStart);

    const validPartialEnd = academicValidation.updateTerm.safeParse({
      params: { id: TERM_A },
      body: { endDate: validEnd },
    });
    assert.equal(validPartialEnd.success, true);
    assert.equal(validPartialEnd.data.body.endDate.toISOString(), validEnd);

    const labelOnly = academicValidation.updateTerm.safeParse({
      params: { id: TERM_A },
      body: { label: 'Renamed term' },
    });
    assert.equal(labelOnly.success, true);

    const invalidRange = academicValidation.createTerm.safeParse({
      body: {
        label: 'Invalid Range',
        startDate: '2027-01-01T00:00:00.000Z',
        endDate: '2026-09-01T00:00:00.000Z',
      },
    });
    assert.equal(invalidRange.success, false);
    assert.match(invalidRange.error.issues[0].message, /earlier than endDate/);

    const validRange = academicValidation.createTerm.safeParse({
      body: {
        label: 'Valid Range',
        startDate: validStart,
        endDate: validEnd,
      },
    });
    assert.equal(validRange.success, true);
    assert.equal(validRange.data.body.startDate < validRange.data.body.endDate, true);
  });

  it('rejects client-supplied universityId on Academic PATCH routes before scope stripping', async () => {
    const app = createTestApp();

    await withHttpServer(app, async (baseUrl) => {
      const rejectedCases = [
        [`/api/v1/universities/${UNIV_A}`, { name: 'Updated', universityId: UNIV_B }],
        [`/api/v1/curriculum/${UNIV_A}`, { academicYear: 4, universityId: UNIV_B }],
        [`/api/v1/departments/${DEPT_A}`, { name: 'Updated', universityId: UNIV_B }],
        [`/api/v1/courses/${COURSE_A}`, { name: 'Updated', universityId: UNIV_B }],
      ];

      for (const [path, body] of rejectedCases) {
        const response = await requestJson(baseUrl, path, {
          method: 'PATCH',
          body,
          authenticated: true,
        });
        assert.equal(response.status, 400, `${path} should reject universityId`);
        assert.equal(response.json.success, false);
        assert.equal(response.json.error.code, 'VALIDATION_ERROR');
      }

      const queryResponse = await requestJson(
        baseUrl,
        `/api/v1/universities/${UNIV_A}?universityId=${UNIV_B}`,
        {
          method: 'PATCH',
          body: { name: 'Updated' },
          authenticated: true,
        }
      );
      assert.equal(queryResponse.status, 400);
      assert.equal(queryResponse.json.error.code, 'VALIDATION_ERROR');

      const acceptedCases = [
        [`/api/v1/universities/${UNIV_A}`, { name: 'Updated University' }],
        [`/api/v1/curriculum/${UNIV_A}`, { academicYear: 4, semester: 2 }],
        [`/api/v1/departments/${DEPT_A}`, { name: 'Updated Department' }],
        [`/api/v1/courses/${COURSE_A}`, { name: 'Updated Course' }],
      ];

      for (const [path, body] of acceptedCases) {
        const response = await requestJson(baseUrl, path, {
          method: 'PATCH',
          body,
          authenticated: true,
        });
        assert.equal(response.status, 200, `${path} should accept supported fields`);
        assert.equal(response.json.success, true);
        assert.equal(response.json.data.universityId, UNIV_A);
        assert.deepEqual(response.json.data.body, body);
      }

      for (const body of [{ name: 'Updated' }, { name: 'Updated', universityId: UNIV_B }]) {
        const response = await requestJson(baseUrl, `/api/v1/universities/${UNIV_A}`, {
          method: 'PATCH',
          body,
        });
        assert.equal(response.status, 401);
        assert.equal(response.json.error.code, 'UNAUTHENTICATED');
      }
    });
  });

  it('preserves shared scope stripping semantics for non-Academic strict routers', async () => {
    const app = express();
    app.use(express.json());
    app.use((req, _res, next) => {
      if (req.get('x-test-auth') === 'admin') {
        req.user = TEST_USER;
      }
      next();
    });

    const router = express.Router();
    router.use(authMiddleware, universityScopeMiddleware);
    router.patch(
      '/requests/:id',
      validate(
        z.object({
          params: z.object({ id: z.string().regex(/^[a-fA-F0-9]{24}$/) }),
          body: z.object({ title: z.string().trim().min(1) }).strict(),
        })
      ),
      (req, res) => {
        res.status(200).json({
          success: true,
          data: {
            title: req.validated.body.title,
            universityId: req.universityId,
            rawBody: req.body,
            query: req.query,
          },
        });
      }
    );
    app.use('/api/v1', router);
    app.use((err, _req, res, _next) => {
      res.status(err.statusCode || 500).json({
        success: false,
        error: {
          code: err.code || 'INTERNAL_ERROR',
          message: err.message,
        },
      });
    });

    await withHttpServer(app, async (baseUrl) => {
      const response = await requestJson(
        baseUrl,
        `/api/v1/requests/${DEPT_A}?universityId=${UNIV_B}`,
        {
          method: 'PATCH',
          body: { title: 'Allowed', universityId: UNIV_B },
          authenticated: true,
        }
      );

      assert.equal(response.status, 200);
      assert.equal(response.json.data.title, 'Allowed');
      assert.equal(response.json.data.universityId, UNIV_A);
      assert.deepEqual(response.json.data.rawBody, { title: 'Allowed' });
      assert.deepEqual(response.json.data.query, {});
    });
  });

  it('compares canonical university IDs case-insensitively in getUniversityById and updateUniversity', async () => {
    const univModel = createMemoryModel([['emailDomain']]);
    const created = await univModel.create({
      _id: UNIV_A,
      name: 'Adama Science & Technology University',
      emailDomain: 'astu.edu.et',
      requestExpiryDays: 30,
      isActive: true,
    });
    const service = createAcademicService({ University: univModel });
    const uppercaseId = created._id.toUpperCase();

    const fetched = await service.getUniversityById(uppercaseId, UNIV_A);
    assert.equal(fetched._id, UNIV_A);

    const updated = await service.updateUniversity(uppercaseId, { name: 'ASTU Updated' }, UNIV_A);
    assert.equal(updated.name, 'ASTU Updated');

    await assert.rejects(
      () => service.getUniversityById(UNIV_B.toUpperCase(), UNIV_A),
      (err) => err.statusCode === 404 && err.code === 'UNIVERSITY_NOT_FOUND'
    );
    await assert.rejects(
      () => service.updateUniversity(UNIV_B.toUpperCase(), { name: 'Nope' }, UNIV_A),
      (err) => err.statusCode === 404 && err.code === 'UNIVERSITY_NOT_FOUND'
    );
  });

  it('propagates sort option to Term validation read and injects __v increment on direct model writes', async () => {
    const calls = [];
    const existing = {
      _id: TERM_A,
      universityId: UNIV_A,
      label: 'Spring 2026',
      startDate: new Date('2026-01-01'),
      endDate: new Date('2026-06-01'),
      isCurrent: false,
      __v: 0,
    };

    await withCollectionStubs(
      {
        findOne: async (_filter, options = {}) => {
          calls.push({ op: 'findOne', options });
          return existing;
        },
        findOneAndUpdate: async (query, update, options = {}) => {
          calls.push({ op: 'findOneAndUpdate', query, update, options });
          return { ...existing, ...update.$set, __v: 1 };
        },
        updateOne: async (query, update, options = {}) => {
          calls.push({ op: 'updateOne', query, update, options });
          return { acknowledged: true, matchedCount: 1, modifiedCount: 1 };
        },
      },
      async () => {
        await Term.findOneAndUpdate(
          { universityId: UNIV_A },
          { $set: { startDate: new Date('2026-02-01') } },
          { sort: { createdAt: -1 }, runValidators: true }
        );

        await Term.updateOne(
          { _id: TERM_A, universityId: UNIV_A },
          { $set: { label: 'Spring 2026 Renamed' } }
        );
      }
    );

    const validationRead = calls.find((call) => call.op === 'findOne');
    assert.ok(validationRead);
    assert.deepEqual(validationRead.options.sort, { createdAt: -1 });

    const findUpdate = calls.find((call) => call.op === 'findOneAndUpdate');
    assert.ok(findUpdate);
    assert.equal(findUpdate.update.$inc.__v, 1);

    const metadataUpdate = calls.find((call) => call.op === 'updateOne');
    assert.ok(metadataUpdate);
    assert.equal(metadataUpdate.update.$set.label, 'Spring 2026 Renamed');
    assert.equal(metadataUpdate.update.$inc.__v, 1);
  });

  it('gates current-term writes on the partial unique index being active without blocking non-current writes', async () => {
    let indexCheckCalls = 0;
    let activeIndexes = [{ key: { _id: 1 } }];
    const termModel = createMemoryModel([['universityId', 'label']]);
    await termModel.create({
      _id: TERM_A,
      universityId: UNIV_A,
      label: 'Existing Term',
      startDate: new Date('2026-01-01'),
      endDate: new Date('2026-05-01'),
      isCurrent: false,
    });
    termModel.collection = {
      async indexes() {
        indexCheckCalls += 1;
        return activeIndexes;
      },
    };
    const service = createAcademicService({ Term: termModel });

    // Non-current writes succeed even when the current-term partial index is not active.
    const nonCurrent = await service.createTerm(
      {
        label: 'Future Term',
        startDate: new Date('2026-09-01'),
        endDate: new Date('2027-01-01'),
        isCurrent: false,
      },
      UNIV_A
    );
    assert.equal(nonCurrent.isCurrent, false);
    assert.equal(indexCheckCalls, 0);

    // Current-term create/update reject with 503 before starting a session when the index is missing.
    await assert.rejects(
      () =>
        service.createTerm(
          {
            label: 'Current Term',
            startDate: new Date('2027-02-01'),
            endDate: new Date('2027-06-01'),
            isCurrent: true,
          },
          UNIV_A
        ),
      (err) => err.statusCode === 503 && err.code === 'CURRENT_TERM_INDEX_NOT_READY'
    );
    await assert.rejects(
      () => service.updateTerm(TERM_A, { isCurrent: true }, UNIV_A),
      (err) => err.statusCode === 503 && err.code === 'CURRENT_TERM_INDEX_NOT_READY'
    );
    assert.equal(termModel.sessions.length, 0);
    assert.equal(indexCheckCalls, 2);

    // Once the partial unique index is active, current-term writes proceed and cache verification.
    activeIndexes = [
      { key: { _id: 1 } },
      {
        key: { universityId: 1, isCurrent: 1 },
        unique: true,
        partialFilterExpression: { isCurrent: true },
      },
    ];
    const promoted = await service.updateTerm(TERM_A, { isCurrent: true }, UNIV_A);
    assert.equal(promoted.isCurrent, true);
    assert.equal(termModel.sessions.length, 1);
    assert.equal(indexCheckCalls, 3);

    const createdCurrent = await service.createTerm(
      {
        label: 'Next Current',
        startDate: new Date('2027-07-01'),
        endDate: new Date('2027-11-01'),
        isCurrent: true,
      },
      UNIV_A
    );
    assert.equal(createdCurrent.isCurrent, true);
    assert.equal(indexCheckCalls, 3);
  });

  it('serializes current-term writes behind Term.init and does not cache a failed index build', async () => {
    const validIndex = {
      key: { universityId: 1, isCurrent: 1 },
      unique: true,
      partialFilterExpression: { isCurrent: true },
    };

    let releaseInit;
    let initCalls = 0;
    let indexCheckCalls = 0;
    const pendingModel = createMemoryModel();
    pendingModel.collection = {
      async indexes() {
        indexCheckCalls += 1;
        return [validIndex];
      },
    };
    pendingModel.init = async () => {
      initCalls += 1;
      if (initCalls === 1) {
        await new Promise((resolve) => {
          releaseInit = resolve;
        });
      }
    };
    const pendingService = createAcademicService({ Term: pendingModel });

    let settled = false;
    const pendingCreate = pendingService
      .createTerm(
        {
          label: 'Pending Index Term',
          startDate: new Date('2027-02-01'),
          endDate: new Date('2027-06-01'),
          isCurrent: true,
        },
        UNIV_A
      )
      .finally(() => {
        settled = true;
      });

    for (let i = 0; i < 20 && !releaseInit; i += 1) {
      await Promise.resolve();
    }
    assert.ok(releaseInit, 'expected Term.init to have been called');
    assert.equal(settled, false);
    assert.equal(initCalls, 1);
    assert.equal(indexCheckCalls, 0);
    assert.equal(pendingModel.sessions.length, 0);

    releaseInit();
    const created = await pendingCreate;
    assert.equal(created.isCurrent, true);
    assert.equal(indexCheckCalls, 1);
    assert.equal(pendingModel.sessions.length, 1);

    await pendingService.createTerm(
      {
        label: 'Cached Index Term',
        startDate: new Date('2027-07-01'),
        endDate: new Date('2027-11-01'),
        isCurrent: true,
      },
      UNIV_A
    );
    assert.equal(initCalls, 1);
    assert.equal(indexCheckCalls, 1);

    let failedInitCalls = 0;
    let failedIndexCheckCalls = 0;
    const failingModel = createMemoryModel();
    failingModel.collection = {
      async indexes() {
        failedIndexCheckCalls += 1;
        return [validIndex];
      },
    };
    failingModel.init = async () => {
      failedInitCalls += 1;
      if (failedInitCalls === 1) {
        throw new Error('raw build failure secret');
      }
    };
    const failingService = createAcademicService({ Term: failingModel });

    await assert.rejects(
      () =>
        failingService.createTerm(
          {
            label: 'Failed Index Term',
            startDate: new Date('2027-02-01'),
            endDate: new Date('2027-06-01'),
            isCurrent: true,
          },
          UNIV_A
        ),
      (err) =>
        err.statusCode === 503 &&
        err.code === 'CURRENT_TERM_INDEX_NOT_READY' &&
        !/secret/i.test(err.message)
    );
    assert.equal(failedInitCalls, 1);
    assert.equal(failedIndexCheckCalls, 0);
    assert.equal(failingModel.sessions.length, 0);

    const recovered = await failingService.createTerm(
      {
        label: 'Recovered Index Term',
        startDate: new Date('2027-02-01'),
        endDate: new Date('2027-06-01'),
        isCurrent: true,
      },
      UNIV_A
    );
    assert.equal(recovered.isCurrent, true);
    assert.equal(failedInitCalls, 2);
    assert.equal(failedIndexCheckCalls, 1);
  });

  it('rejects current-term indexes that enforce narrower uniqueness than universityId + isCurrent', async () => {
    const narrowerIndexes = [
      {
        key: { universityId: 1, isCurrent: 1, label: 1 },
        unique: true,
        partialFilterExpression: { isCurrent: true },
      },
      {
        key: { universityId: 1, isCurrent: 1 },
        unique: true,
        partialFilterExpression: { isCurrent: true, label: 'Fall' },
      },
    ];

    for (const index of narrowerIndexes) {
      const termModel = createMemoryModel();
      termModel.collection = {
        async indexes() {
          return [{ key: { _id: 1 } }, index];
        },
      };
      const service = createAcademicService({ Term: termModel });

      await assert.rejects(
        () =>
          service.createTerm(
            {
              label: 'Current Term',
              startDate: new Date('2027-02-01'),
              endDate: new Date('2027-06-01'),
              isCurrent: true,
            },
            UNIV_A
          ),
        (err) => err.statusCode === 503 && err.code === 'CURRENT_TERM_INDEX_NOT_READY'
      );
      assert.equal(termModel.sessions.length, 0);
    }
  });
});
