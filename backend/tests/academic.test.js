import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { University } from '../src/modules/academic/university.model.js';
import { Department } from '../src/modules/academic/department.model.js';
import { Course } from '../src/modules/academic/course.model.js';
import { Curriculum } from '../src/modules/academic/curriculum.model.js';
import { Term } from '../src/modules/academic/term.model.js';
import { academicValidation } from '../src/modules/academic/academic.validation.js';
import { createAcademicService } from '../src/modules/academic/academic.service.js';
import { rejectDeferredUniversityCreation } from '../src/modules/academic/academic.routes.js';
import { universityScopeMiddleware } from '../src/shared/middleware/universityScope.middleware.js';
import { requireRole } from '../src/shared/middleware/role.middleware.js';
import { ROLES } from '../src/shared/constants/roles.js';

const UNIV_A = '675f00000000000000000001';
const UNIV_B = '675f00000000000000000002';
const DEPT_A = '675f00000000000000000011';
const COURSE_A = '675f00000000000000000021';

function createMemoryModel(uniqueFields = []) {
  const store = [];
  let seq = 1;

  function matches(doc, filter = {}) {
    return Object.entries(filter).every(([key, val]) => {
      if (key === '$or') {
        return val.some((sub) => matches(doc, sub));
      }
      if (val && typeof val === 'object' && !Array.isArray(val)) {
        if ('$ne' in val) return doc[key] !== val.$ne;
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

  return {
    store,
    async create(data) {
      for (const keys of uniqueFields) {
        const conflict = store.find((existing) =>
          keys.every((k) => String(existing[k]) === String(data[k]))
        );
        if (conflict) {
          throw makeDuplicateError();
        }
      }
      const doc = {
        _id: `675f0000000000000000${String(seq++).padStart(4, '0')}`,
        ...data,
      };
      store.push(doc);
      return doc;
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
    async findOne(filter = {}) {
      return store.find((d) => matches(d, filter)) || null;
    },
    async findOneAndUpdate(filter, update) {
      const doc = store.find((d) => matches(d, filter));
      if (!doc) return null;
      Object.assign(doc, update);
      return doc;
    },
    async findOneAndDelete(filter) {
      const idx = store.findIndex((d) => matches(d, filter));
      if (idx === -1) return null;
      const [removed] = store.splice(idx, 1);
      return removed;
    },
    async updateMany(filter, update) {
      const setObj = update.$set || update;
      let modifiedCount = 0;
      for (const doc of store) {
        if (matches(doc, filter)) {
          Object.assign(doc, setObj);
          modifiedCount += 1;
        }
      }
      return { modifiedCount };
    },
  };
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
});
