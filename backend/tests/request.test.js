import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';

import realApp from '../src/app.js';
import {
  Request,
  REQUEST_STATUSES,
  WANTED_RESOURCE_TYPES,
} from '../src/modules/request/request.model.js';
import { RequestVote } from '../src/modules/request/requestVote.model.js';
import { requestValidation } from '../src/modules/request/request.validation.js';
import { createRequestService } from '../src/modules/request/request.service.js';
import { createLibraryAdapter } from '../src/modules/request/library.adapter.js';
import { createRequestController } from '../src/modules/request/request.controller.js';
import { createRequestRouter } from '../src/modules/request/request.routes.js';
import { requestIdMiddleware } from '../src/shared/middleware/requestId.middleware.js';
import { errorHandler } from '../src/shared/errors/errorHandler.js';
import { AppError } from '../src/shared/errors/AppError.js';

const UNIV_A = '675f00000000000000000001';
const UNIV_B = '675f00000000000000000002';
const COURSE_A = '675f00000000000000000021';
const USER_1 = '675f00000000000000000101';
const USER_2 = '675f00000000000000000102';
const RESOURCE_1 = '675f00000000000000000201';
const REQUEST_1 = '675f00000000000000000301';
const EXPIRES_AT = new Date('2027-03-15T00:00:00.000Z');

function validRequestInput(overrides = {}) {
  return {
    universityId: UNIV_A,
    courseId: COURSE_A,
    requesterId: USER_1,
    title: '  2024 Final Exam  ',
    wantedType: 'exam',
    expiresAt: EXPIRES_AT,
    ...overrides,
  };
}

describe('Module 5 — Request Center Foundation (Unit Tests)', () => {
  it('defines canonical v2.1 Request collection, fields, enums, and defaults', () => {
    assert.equal(Request.collection.collectionName, 'requests');
    assert.deepEqual(REQUEST_STATUSES, ['open', 'fulfilled', 'closed']);
    assert.deepEqual(WANTED_RESOURCE_TYPES, ['notes', 'slides', 'book', 'video_link', 'exam']);

    for (const field of [
      'universityId',
      'courseId',
      'requesterId',
      'title',
      'description',
      'wantedType',
      'status',
      'voteCount',
      'fulfilledResourceId',
      'expiresAt',
      'isRemoved',
      'removedBy',
      'removalReason',
      'removedAt',
      'createdAt',
      'updatedAt',
    ]) {
      assert.ok(Request.schema.path(field), `Expected Request schema path ${field}`);
    }

    for (const field of [
      'universityId',
      'courseId',
      'requesterId',
      'title',
      'wantedType',
      'expiresAt',
    ]) {
      assert.equal(
        Request.schema.path(field).options.required,
        true,
        `Expected ${field} to be required`
      );
    }

    assert.equal(Request.schema.path('universityId').options.immutable, true);
    assert.equal(Request.schema.path('requesterId').options.immutable, true);
    assert.equal(Request.schema.path('wantedType').options.enum.length, 5);
    assert.deepEqual(Request.schema.path('status').options.enum, ['open', 'fulfilled', 'closed']);
    assert.equal(Request.schema.path('status').options.default, 'open');
    assert.equal(Request.schema.path('voteCount').options.default, 0);
    assert.equal(Request.schema.path('voteCount').options.min, 0);
    assert.equal(Request.schema.path('description').options.default, '');
    assert.equal(Request.schema.path('fulfilledResourceId').options.default, null);
    assert.equal(Request.schema.path('isRemoved').options.default, false);
    assert.equal(Request.schema.path('removedBy').options.default, null);
    assert.equal(Request.schema.path('removalReason').options.default, null);
    assert.equal(Request.schema.path('removedAt').options.default, null);

    const doc = new Request(validRequestInput());
    assert.equal(doc.validateSync(), undefined);
    assert.equal(doc.title, '2024 Final Exam');
    assert.equal(doc.description, '');
    assert.equal(doc.status, 'open');
    assert.equal(doc.voteCount, 0);
    assert.equal(doc.fulfilledResourceId, null);
    assert.equal(doc.isRemoved, false);
    assert.equal(doc.removedBy, null);
    assert.equal(doc.removalReason, null);
    assert.equal(doc.removedAt, null);
  });

  it('enforces Request required fields, enum values, and non-negative voteCount', () => {
    const missing = new Request({});
    const missingError = missing.validateSync();
    assert.ok(missingError);
    for (const field of [
      'universityId',
      'courseId',
      'requesterId',
      'title',
      'wantedType',
      'expiresAt',
    ]) {
      assert.ok(missingError.errors[field], `Expected validation error for missing ${field}`);
    }

    for (const wantedType of WANTED_RESOURCE_TYPES) {
      const doc = new Request(validRequestInput({ wantedType }));
      assert.equal(doc.validateSync(), undefined, `Expected wantedType ${wantedType} to be valid`);
    }

    for (const status of REQUEST_STATUSES) {
      const doc = new Request(validRequestInput({ status }));
      assert.equal(doc.validateSync(), undefined, `Expected status ${status} to be valid`);
    }

    const invalidEnums = new Request(validRequestInput({ wantedType: 'video', status: 'pending' }));
    const enumError = invalidEnums.validateSync();
    assert.ok(enumError.errors.wantedType);
    assert.ok(enumError.errors.status);

    const negativeVotes = new Request(validRequestInput({ voteCount: -1 }));
    assert.ok(negativeVotes.validateSync().errors.voteCount);

    const fractionalVotes = new Request(validRequestInput({ voteCount: 1.5 }));
    assert.ok(fractionalVotes.validateSync().errors.voteCount);
  });

  it('defines the required Request indexes and no TTL index', () => {
    const indexes = Request.schema.indexes();
    assert.equal(indexes.length, 4);

    assert.ok(
      indexes.some(
        ([fields]) => fields.universityId === 1 && fields.status === 1 && fields.voteCount === -1
      )
    );
    assert.ok(
      indexes.some(
        ([fields]) =>
          fields.universityId === 1 &&
          fields.isRemoved === 1 &&
          fields.voteCount === -1 &&
          fields._id === 1
      )
    );
    assert.ok(
      indexes.some(
        ([fields]) =>
          fields.universityId === 1 &&
          fields.isRemoved === 1 &&
          fields.createdAt === -1 &&
          fields._id === 1
      )
    );
    assert.ok(indexes.some(([fields]) => fields.status === 1 && fields.expiresAt === 1));

    for (const [, options] of indexes) {
      assert.equal(options?.expireAfterSeconds, undefined);
      assert.equal(options?.expires, undefined);
    }
    assert.equal(Request.schema.path('expiresAt').options.expires, undefined);
  });

  it('defines canonical RequestVote collection, fields, timestamps, and unique compound index', () => {
    assert.equal(RequestVote.collection.collectionName, 'requestvotes');
    assert.ok(RequestVote.schema.path('requestId'));
    assert.ok(RequestVote.schema.path('userId'));
    assert.ok(RequestVote.schema.path('createdAt'));
    assert.equal(RequestVote.schema.path('updatedAt'), undefined);
    assert.equal(RequestVote.schema.path('requestId').options.required, true);
    assert.equal(RequestVote.schema.path('userId').options.required, true);
    assert.equal(RequestVote.schema.path('requestId').options.immutable, true);
    assert.equal(RequestVote.schema.path('userId').options.immutable, true);
    assert.equal(RequestVote.schema.options.timestamps.updatedAt, false);

    const indexes = RequestVote.schema.indexes();
    assert.equal(indexes.length, 1);
    assert.ok(
      indexes.some(
        ([fields, options]) =>
          fields.requestId === 1 &&
          fields.userId === 1 &&
          options?.unique === true &&
          options?.expireAfterSeconds === undefined
      )
    );

    const vote = new RequestVote({ requestId: REQUEST_1, userId: USER_1 });
    assert.equal(vote.validateSync(), undefined);

    const missing = new RequestVote({});
    const missingError = missing.validateSync();
    assert.ok(missingError.errors.requestId);
    assert.ok(missingError.errors.userId);
  });

  it('validates request ID params and list query filters with defaults and strict unknown fields', () => {
    assert.equal(requestValidation.idParam.safeParse({ params: { id: REQUEST_1 } }).success, true);
    for (const params of [
      { id: 'invalid' },
      { id: '675f' },
      { id: '675f0000000000000000000z' },
      { id: null },
      { id: REQUEST_1, extra: 'field' },
    ]) {
      assert.equal(
        requestValidation.idParam.safeParse({ params }).success,
        false,
        `Expected invalid id params ${JSON.stringify(params)} to be rejected`
      );
    }

    const defaults = requestValidation.listRequests.safeParse({ query: {} });
    assert.equal(defaults.success, true);
    assert.deepEqual(defaults.data.query, {
      page: 1,
      limit: 10,
      sortBy: 'voteCount',
      order: 'desc',
    });

    const filtered = requestValidation.listRequests.safeParse({
      query: {
        page: '2',
        limit: '25',
        courseId: COURSE_A,
        status: 'open',
        wantedType: 'exam',
        sortBy: 'createdAt',
        order: 'asc',
      },
    });
    assert.equal(filtered.success, true);
    assert.equal(filtered.data.query.page, 2);
    assert.equal(filtered.data.query.limit, 25);
    assert.equal(filtered.data.query.courseId, COURSE_A);
    assert.equal(filtered.data.query.status, 'open');
    assert.equal(filtered.data.query.wantedType, 'exam');
    assert.equal(filtered.data.query.sortBy, 'createdAt');
    assert.equal(filtered.data.query.order, 'asc');

    assert.equal(requestValidation.listRequests.safeParse({ query: { page: 1000 } }).success, true);

    for (const query of [
      { page: 0 },
      { page: 'abc' },
      { page: 1001 },
      { page: 1e308 },
      { page: '1e308' },
      { page: Number.MAX_SAFE_INTEGER, limit: 10 },
      { limit: 0 },
      { limit: 101 },
      { courseId: 'not-an-object-id' },
      { status: 'pending' },
      { wantedType: 'video' },
      { sortBy: 'title' },
      { order: 'up' },
      { universityId: UNIV_B },
      { unknown: 'filter' },
    ]) {
      assert.equal(
        requestValidation.listRequests.safeParse({ query }).success,
        false,
        `Expected invalid list query ${JSON.stringify(query)} to be rejected`
      );
    }
  });

  it('validates similarity query parameters', () => {
    const minimal = requestValidation.checkSimilar.safeParse({ query: { q: '  final exam  ' } });
    assert.equal(minimal.success, true);
    assert.equal(minimal.data.query.q, 'final exam');

    const filtered = requestValidation.checkSimilar.safeParse({
      query: { q: 'notes', courseId: COURSE_A, wantedType: 'notes' },
    });
    assert.equal(filtered.success, true);
    assert.equal(filtered.data.query.courseId, COURSE_A);
    assert.equal(filtered.data.query.wantedType, 'notes');

    assert.equal(
      requestValidation.checkSimilar.safeParse({ query: { q: 'a'.repeat(200) } }).success,
      true
    );

    for (const query of [
      {},
      { q: '' },
      { q: '   ' },
      { q: 'a'.repeat(201) },
      { q: 'notes', courseId: 'invalid' },
      { q: 'notes', wantedType: 'video' },
      { q: 'notes', universityId: UNIV_B },
      { q: 'notes', unknown: 'field' },
    ]) {
      assert.equal(
        requestValidation.checkSimilar.safeParse({ query }).success,
        false,
        `Expected invalid similar query ${JSON.stringify(query)} to be rejected`
      );
    }
  });

  it('validates request creation and rejects client control of server-derived fields', () => {
    const minimal = requestValidation.createRequest.safeParse({
      body: { courseId: COURSE_A, title: '  2024 Final Exam  ', wantedType: 'exam' },
    });
    assert.equal(minimal.success, true);
    assert.deepEqual(minimal.data.body, {
      courseId: COURSE_A,
      title: '2024 Final Exam',
      description: '',
      wantedType: 'exam',
    });

    const full = requestValidation.createRequest.safeParse({
      body: {
        courseId: COURSE_A,
        title: 'Need solutions',
        description: '  Please share  ',
        wantedType: 'notes',
      },
    });
    assert.equal(full.success, true);
    assert.equal(full.data.body.description, 'Please share');

    for (const body of [
      {},
      { courseId: COURSE_A, title: 'Missing type' },
      { courseId: COURSE_A, wantedType: 'notes' },
      { title: 'Missing course', wantedType: 'notes' },
      { courseId: 'invalid', title: 'Bad course', wantedType: 'notes' },
      { courseId: COURSE_A, title: '   ', wantedType: 'notes' },
      { courseId: COURSE_A, title: 'Bad type', wantedType: 'video' },
    ]) {
      assert.equal(
        requestValidation.createRequest.safeParse({ body }).success,
        false,
        `Expected invalid create body ${JSON.stringify(body)} to be rejected`
      );
    }

    const forbiddenFields = {
      universityId: UNIV_B,
      requesterId: USER_2,
      status: 'fulfilled',
      voteCount: 99,
      expiresAt: '2027-03-15T00:00:00.000Z',
      fulfilledResourceId: RESOURCE_1,
      isRemoved: true,
      unknown: 'field',
    };
    for (const [field, value] of Object.entries(forbiddenFields)) {
      const body = {
        courseId: COURSE_A,
        title: 'Valid title',
        wantedType: 'notes',
        [field]: value,
      };
      assert.equal(
        requestValidation.createRequest.safeParse({ body }).success,
        false,
        `Expected create body to reject forbidden field ${field}`
      );
    }
  });

  it('validates request updates allowing only title and description while open', () => {
    for (const body of [
      { title: 'Updated title' },
      { description: 'Updated description' },
      { title: 'Updated title', description: 'Updated description' },
    ]) {
      assert.equal(
        requestValidation.updateRequest.safeParse({ params: { id: REQUEST_1 }, body }).success,
        true,
        `Expected valid update body ${JSON.stringify(body)} to pass`
      );
    }

    const trimmed = requestValidation.updateRequest.safeParse({
      params: { id: REQUEST_1 },
      body: { title: '  Updated title  ', description: '  Updated description  ' },
    });
    assert.equal(trimmed.success, true);
    assert.deepEqual(trimmed.data.body, {
      title: 'Updated title',
      description: 'Updated description',
    });

    for (const input of [
      { params: { id: 'invalid' }, body: { title: 'Updated' } },
      { params: { id: REQUEST_1 }, body: {} },
      { params: { id: REQUEST_1 }, body: { title: '' } },
      { params: { id: REQUEST_1 }, body: { title: '   ' } },
      { params: { id: REQUEST_1 }, body: { title: 123 } },
      { params: { id: REQUEST_1 }, body: { title: null } },
      { params: { id: REQUEST_1 }, body: { description: 123 } },
      { params: { id: REQUEST_1 }, body: { description: null } },
      { params: { id: REQUEST_1 }, body: { status: 'closed' } },
      { params: { id: REQUEST_1 }, body: { title: 'Valid', status: 'fulfilled' } },
      { params: { id: REQUEST_1 }, body: { wantedType: 'notes' } },
      { params: { id: REQUEST_1 }, body: { courseId: COURSE_A } },
      { params: { id: REQUEST_1 }, body: { universityId: UNIV_B } },
      { params: { id: REQUEST_1 }, body: { requesterId: USER_2 } },
      { params: { id: REQUEST_1 }, body: { voteCount: 1 } },
      { params: { id: REQUEST_1 }, body: { expiresAt: '2027-03-15T00:00:00.000Z' } },
      { params: { id: REQUEST_1 }, body: { unknown: 'field' } },
      { params: { id: REQUEST_1, extra: 'field' }, body: { title: 'Valid' } },
    ]) {
      assert.equal(
        requestValidation.updateRequest.safeParse(input).success,
        false,
        `Expected invalid update input ${JSON.stringify(input)} to be rejected`
      );
    }
  });

  it('validates fulfillment identifiers and rejects unsupported fields', () => {
    const valid = requestValidation.fulfillRequest.safeParse({
      params: { id: REQUEST_1 },
      body: { resourceId: RESOURCE_1 },
    });
    assert.equal(valid.success, true);

    for (const input of [
      { params: { id: 'invalid' }, body: { resourceId: RESOURCE_1 } },
      { params: { id: REQUEST_1 }, body: {} },
      { params: { id: REQUEST_1 }, body: { resourceId: 'invalid' } },
      { params: { id: REQUEST_1 }, body: { resourceId: RESOURCE_1, status: 'fulfilled' } },
      { params: { id: REQUEST_1 }, body: { resourceId: RESOURCE_1, unknown: 'field' } },
      { params: { id: REQUEST_1, extra: 'field' }, body: { resourceId: RESOURCE_1 } },
    ]) {
      assert.equal(
        requestValidation.fulfillRequest.safeParse(input).success,
        false,
        `Expected invalid fulfill input ${JSON.stringify(input)} to be rejected`
      );
    }
  });
});

function cloneRecord(value) {
  if (value === null || value === undefined || typeof value !== 'object') {
    return value;
  }
  if (value instanceof Date) {
    return new Date(value.getTime());
  }
  if (value instanceof RegExp) {
    return new RegExp(value.source, value.flags);
  }
  if (Array.isArray(value)) {
    return value.map(cloneRecord);
  }
  const copy = {};
  for (const [k, v] of Object.entries(value)) {
    copy[k] = cloneRecord(v);
  }
  return copy;
}

function matchesMemoryFilter(doc, filter = {}) {
  return Object.entries(filter).every(([key, val]) => {
    if (key === '$or' && Array.isArray(val)) {
      return val.some((sub) => matchesMemoryFilter(doc, sub));
    }
    if (val instanceof RegExp) {
      return val.test(String(doc[key] ?? ''));
    }
    if (val && typeof val === 'object' && !Array.isArray(val) && !(val instanceof Date)) {
      if ('$in' in val && Array.isArray(val.$in)) {
        return val.$in.some((item) => String(doc[key]) === String(item));
      }
      if ('$gte' in val) {
        return typeof doc[key] === 'number' && doc[key] >= val.$gte;
      }
      if ('$lte' in val) {
        if (val.$lte instanceof Date) {
          return doc[key] instanceof Date && doc[key].getTime() <= val.$lte.getTime();
        }
        return typeof doc[key] === 'number' && doc[key] <= val.$lte;
      }
      if ('$ne' in val) {
        return String(doc[key]) !== String(val.$ne);
      }
    }
    return String(doc[key]) === String(val);
  });
}

function applyMemoryUpdate(doc, update = {}) {
  if (update.$set) {
    for (const [field, value] of Object.entries(update.$set)) {
      doc[field] = value;
    }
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

function createMemoryModel(initialDocs = [], { uniqueFields = [], peerStores = [] } = {}) {
  const store = initialDocs.map(cloneRecord);
  const operations = [];
  const sessions = [];
  let seq = 1;

  function makeDuplicateError() {
    const err = new Error('E11000 duplicate key error');
    err.code = 11000;
    return err;
  }

  return {
    store,
    operations,
    sessions,
    collection: {
      async indexes() {
        return uniqueFields.map((fields) => ({
          key: Object.fromEntries(fields.map((field) => [field, 1])),
          unique: true,
        }));
      },
    },
    async create(input, options = {}) {
      const isArray = Array.isArray(input);
      const docs = isArray ? input : [input];
      const created = [];
      for (const item of docs) {
        operations.push({ op: 'create', item: cloneRecord(item), session: options?.session || null });
        for (const keys of uniqueFields) {
          const conflict = store.find((existing) =>
            keys.every((k) => String(existing[k]) === String(item[k]))
          );
          if (conflict) {
            throw makeDuplicateError();
          }
        }
        const doc = {
          _id: item._id || `675f0000000000000000${String(seq++).padStart(4, '0')}`,
          createdAt: item.createdAt || new Date('2026-12-20T00:00:00.000Z'),
          ...cloneRecord(item),
        };
        store.push(doc);
        created.push(doc);
      }
      return isArray ? created : created[0];
    },
    find(filter = {}) {
      operations.push({ op: 'find', filter: cloneRecord(filter) });
      const matched = store.filter((d) => matchesMemoryFilter(d, filter));
      let sortSpec = null;
      let skipCount = 0;
      let limitCount = null;
      const runQuery = () => {
        const sorted = [...matched];
        if (sortSpec) {
          const entries = Object.entries(sortSpec);
          sorted.sort((a, b) => {
            for (const [field, dir] of entries) {
              const av = a[field] instanceof Date ? a[field].getTime() : a[field];
              const bv = b[field] instanceof Date ? b[field].getTime() : b[field];
              if (av !== bv) {
                return av > bv ? dir : -dir;
              }
            }
            return 0;
          });
        }
        const end = limitCount === null ? sorted.length : skipCount + limitCount;
        return sorted.slice(skipCount, end).map(cloneRecord);
      };
      return {
        sort(spec) {
          sortSpec = spec;
          operations.push({ op: 'sort', sort: cloneRecord(spec) });
          return this;
        },
        skip(n) {
          skipCount = n;
          operations.push({ op: 'skip', skip: n });
          return this;
        },
        limit(n) {
          limitCount = n;
          operations.push({ op: 'limit', limit: n });
          return this;
        },
        maxTimeMS(ms) {
          operations.push({ op: 'maxTimeMS', maxTimeMS: ms });
          return this;
        },
        then(onFulfilled, onRejected) {
          return Promise.resolve(runQuery()).then(onFulfilled, onRejected);
        },
      };
    },
    countDocuments(filter = {}) {
      operations.push({ op: 'countDocuments', filter: cloneRecord(filter) });
      return {
        maxTimeMS(ms) {
          operations.push({ op: 'maxTimeMS', maxTimeMS: ms });
          return this;
        },
        then(onFulfilled, onRejected) {
          return Promise.resolve(store.filter((d) => matchesMemoryFilter(d, filter)).length).then(
            onFulfilled,
            onRejected
          );
        },
      };
    },
    async findOne(filter = {}, _projection, options = {}) {
      operations.push({
        op: 'findOne',
        filter: cloneRecord(filter),
        session: options?.session || null,
      });
      const found = store.find((d) => matchesMemoryFilter(d, filter));
      return found ? cloneRecord(found) : null;
    },
    async findOneAndUpdate(filter, update, options = {}) {
      operations.push({
        op: 'findOneAndUpdate',
        filter: cloneRecord(filter),
        update: cloneRecord(update),
        session: options?.session || null,
      });
      const doc = store.find((d) => matchesMemoryFilter(d, filter));
      if (!doc) {
        return null;
      }
      applyMemoryUpdate(doc, update);
      return cloneRecord(doc);
    },
    async findOneAndDelete(filter, options = {}) {
      operations.push({
        op: 'findOneAndDelete',
        filter: cloneRecord(filter),
        session: options?.session || null,
      });
      const idx = store.findIndex((d) => matchesMemoryFilter(d, filter));
      if (idx === -1) {
        return null;
      }
      const [removed] = store.splice(idx, 1);
      return cloneRecord(removed);
    },
    async updateMany(filter = {}, update = {}, options = {}) {
      operations.push({
        op: 'updateMany',
        filter: cloneRecord(filter),
        update: cloneRecord(update),
        session: options?.session || null,
      });
      let matchedCount = 0;
      let modifiedCount = 0;
      for (const doc of store) {
        if (matchesMemoryFilter(doc, filter)) {
          matchedCount += 1;
          const before = JSON.stringify(doc);
          applyMemoryUpdate(doc, update);
          if (JSON.stringify(doc) !== before) {
            modifiedCount += 1;
          }
        }
      }
      return { acknowledged: true, matchedCount, modifiedCount };
    },
    async startSession() {
      const ownSnapshot = store.map(cloneRecord);
      const peerSnapshots = peerStores.map((peer) => peer.map(cloneRecord));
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
            store.push(...ownSnapshot.map(cloneRecord));
            peerStores.forEach((peer, index) => {
              peer.length = 0;
              peer.push(...peerSnapshots[index].map(cloneRecord));
            });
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

function createServiceHarness({
  requests = [],
  votes = [],
  courses = [{ _id: COURSE_A, universityId: UNIV_A, code: 'SEng3041' }],
  universities = [{ _id: UNIV_A, name: 'Jimma University', requestExpiryDays: 90 }],
  findApprovedResources,
  findResourceById,
  notifyFulfilled,
} = {}) {
  const RequestVoteModel = createMemoryModel(votes, { uniqueFields: [['requestId', 'userId']] });
  const RequestModel = createMemoryModel(requests, { peerStores: [RequestVoteModel.store] });
  const CourseModel = createMemoryModel(courses);
  const UniversityModel = createMemoryModel(universities);

  const service = createRequestService({
    Request: RequestModel,
    RequestVote: RequestVoteModel,
    Course: CourseModel,
    University: UniversityModel,
    findApprovedResources,
    findResourceById,
    notifyFulfilled,
  });

  return { service, RequestModel, RequestVoteModel, CourseModel, UniversityModel };
}

describe('Module 5 — Request Center Service (Unit Tests)', () => {
  describe('Group A — Request Creation', () => {
    it('creates a request using trusted userId/universityId and configured requestExpiryDays', async () => {
      const { service, RequestModel } = createServiceHarness({
        universities: [{ _id: UNIV_A, name: 'Jimma University', requestExpiryDays: 30 }],
      });

      const before = Date.now();
      const created = await service.createRequest(
        {
          courseId: COURSE_A,
          title: '2024 Final Exam',
          description: 'Past exam with solutions',
          wantedType: 'exam',
        },
        { userId: USER_1, universityId: UNIV_A }
      );
      const after = Date.now();

      assert.equal(String(created.universityId), UNIV_A);
      assert.equal(String(created.requesterId), USER_1);
      assert.equal(String(created.courseId), COURSE_A);
      assert.equal(created.title, '2024 Final Exam');
      assert.equal(created.description, 'Past exam with solutions');
      assert.equal(created.wantedType, 'exam');
      assert.equal(created.status, 'open');
      assert.equal(created.voteCount, 0);
      assert.equal(created.isRemoved, false);
      assert.equal(created.fulfilledResourceId, null);

      const expectedMin = before + 30 * 24 * 60 * 60 * 1000;
      const expectedMax = after + 30 * 24 * 60 * 60 * 1000;
      assert.ok(created.expiresAt.getTime() >= expectedMin && created.expiresAt.getTime() <= expectedMax);
      assert.equal(RequestModel.store.length, 1);
    });

    it('rejects a course missing or belonging to another university with 404 COURSE_NOT_FOUND', async () => {
      const { service } = createServiceHarness({
        courses: [{ _id: COURSE_A, universityId: UNIV_B, code: 'SEng3041' }],
      });

      await assert.rejects(
        () =>
          service.createRequest(
            { courseId: COURSE_A, title: 'Exam', wantedType: 'exam' },
            { userId: USER_1, universityId: UNIV_A }
          ),
        (err) => err.statusCode === 404 && err.code === 'COURSE_NOT_FOUND'
      );
    });

    it('rejects a missing university with 404 UNIVERSITY_NOT_FOUND instead of falling back to 90 days', async () => {
      const { service } = createServiceHarness({ universities: [] });

      await assert.rejects(
        () =>
          service.createRequest(
            { courseId: COURSE_A, title: 'Exam', wantedType: 'exam' },
            { userId: USER_1, universityId: UNIV_A }
          ),
        (err) => err.statusCode === 404 && err.code === 'UNIVERSITY_NOT_FOUND'
      );
    });

    it('falls back to 90 days when requestExpiryDays is undefined, null, zero, negative, fractional, or non-numeric', async () => {
      const dayMs = 24 * 60 * 60 * 1000;
      for (const badExpiry of [undefined, null, 0, -5, 1.5, '30']) {
        const { service } = createServiceHarness({
          universities: [{ _id: UNIV_A, name: 'JU', requestExpiryDays: badExpiry }],
        });

        const before = Date.now();
        const created = await service.createRequest(
          { courseId: COURSE_A, title: 'Notes', wantedType: 'notes' },
          { userId: USER_1, universityId: UNIV_A }
        );
        const after = Date.now();

        assert.ok(
          created.expiresAt.getTime() >= before + 90 * dayMs &&
            created.expiresAt.getTime() <= after + 90 * dayMs,
          `Expected 90-day fallback for requestExpiryDays=${String(badExpiry)}`
        );
      }
    });

    it('falls back to 90 days when requestExpiryDays overflows Date (e.g., 100000001)', async () => {
      const dayMs = 24 * 60 * 60 * 1000;
      const { service } = createServiceHarness({
        universities: [{ _id: UNIV_A, name: 'JU', requestExpiryDays: 100000001 }],
      });

      const before = Date.now();
      const created = await service.createRequest(
        { courseId: COURSE_A, title: 'Overflow Expiry', wantedType: 'notes' },
        { userId: USER_1, universityId: UNIV_A }
      );
      const after = Date.now();

      assert.ok(created.expiresAt instanceof Date);
      assert.equal(Number.isNaN(created.expiresAt.getTime()), false);
      assert.ok(
        created.expiresAt.getTime() >= before + 90 * dayMs &&
          created.expiresAt.getTime() <= after + 90 * dayMs
      );
    });

    it('ignores client-supplied server-controlled fields and enforces trusted userContext', async () => {
      const { service } = createServiceHarness();

      const created = await service.createRequest(
        {
          courseId: COURSE_A,
          title: 'Slides',
          wantedType: 'slides',
          requesterId: USER_2,
          universityId: UNIV_B,
          status: 'fulfilled',
          voteCount: 99,
          expiresAt: new Date('2020-01-01T00:00:00.000Z'),
          isRemoved: true,
          fulfilledResourceId: RESOURCE_1,
        },
        { userId: USER_1, universityId: UNIV_A }
      );

      assert.equal(String(created.requesterId), USER_1);
      assert.equal(String(created.universityId), UNIV_A);
      assert.equal(created.status, 'open');
      assert.equal(created.voteCount, 0);
      assert.equal(created.isRemoved, false);
      assert.equal(created.fulfilledResourceId, null);
      assert.ok(created.expiresAt.getTime() > Date.now());

      for (const badCtx of [null, undefined, {}, { universityId: UNIV_A }, { userId: '   ', universityId: UNIV_A }]) {
        await assert.rejects(
          () => service.createRequest({ courseId: COURSE_A, title: 'T', wantedType: 'notes' }, badCtx),
          (err) => err.statusCode === 401 && err.code === 'UNAUTHENTICATED'
        );
      }

      for (const badScope of [{ userId: USER_1 }, { userId: USER_1, universityId: '' }]) {
        await assert.rejects(
          () => service.createRequest({ courseId: COURSE_A, title: 'T', wantedType: 'notes' }, badScope),
          (err) => err.statusCode === 403 && err.code === 'UNIVERSITY_SCOPE_REQUIRED'
        );
      }
    });
  });

  describe('Group B — Request Listing', () => {
    it('scopes to authenticated university, excludes removed requests, filters, sorts, and paginates', async () => {
      const COURSE_B = '675f00000000000000000022';
      const { service, RequestModel } = createServiceHarness({
        requests: [
          {
            _id: REQUEST_1,
            universityId: UNIV_A,
            courseId: COURSE_A,
            requesterId: USER_1,
            title: 'Exam A',
            wantedType: 'exam',
            status: 'open',
            voteCount: 5,
            isRemoved: false,
            createdAt: new Date('2026-12-01T00:00:00.000Z'),
          },
          {
            _id: '675f00000000000000000302',
            universityId: UNIV_A,
            courseId: COURSE_A,
            requesterId: USER_2,
            title: 'Exam B',
            wantedType: 'exam',
            status: 'open',
            voteCount: 12,
            isRemoved: false,
            createdAt: new Date('2026-12-02T00:00:00.000Z'),
          },
          {
            _id: '675f00000000000000000303',
            universityId: UNIV_A,
            courseId: COURSE_B,
            requesterId: USER_1,
            title: 'Notes C',
            wantedType: 'notes',
            status: 'fulfilled',
            voteCount: 20,
            isRemoved: false,
            createdAt: new Date('2026-12-03T00:00:00.000Z'),
          },
          {
            _id: '675f00000000000000000304',
            universityId: UNIV_A,
            courseId: COURSE_A,
            requesterId: USER_1,
            title: 'Removed',
            wantedType: 'exam',
            status: 'open',
            voteCount: 99,
            isRemoved: true,
            createdAt: new Date('2026-12-04T00:00:00.000Z'),
          },
          {
            _id: '675f00000000000000000305',
            universityId: UNIV_B,
            courseId: COURSE_A,
            requesterId: USER_1,
            title: 'Other Univ',
            wantedType: 'exam',
            status: 'open',
            voteCount: 50,
            isRemoved: false,
            createdAt: new Date('2026-12-05T00:00:00.000Z'),
          },
        ],
      });

      const defaultRes = await service.listRequests({}, UNIV_A);
      assert.equal(defaultRes.items.length, 3);
      assert.deepEqual(
        defaultRes.items.map((r) => r.title),
        ['Notes C', 'Exam B', 'Exam A']
      );
      assert.deepEqual(defaultRes.meta, { page: 1, limit: 10, total: 3, totalPages: 1 });

      const findOp = RequestModel.operations.find((op) => op.op === 'find');
      assert.deepEqual(findOp.filter, { universityId: UNIV_A, isRemoved: false });
      const sortOp = RequestModel.operations.find((op) => op.op === 'sort');
      assert.deepEqual(sortOp.sort, { voteCount: -1, _id: 1 });

      const filtered = await service.listRequests(
        {
          courseId: COURSE_A,
          status: 'open',
          wantedType: 'exam',
          sortBy: 'createdAt',
          order: 'asc',
          page: '2',
          limit: '1',
        },
        UNIV_A
      );
      assert.equal(filtered.items.length, 1);
      assert.equal(filtered.items[0].title, 'Exam B');
      assert.deepEqual(filtered.meta, { page: 2, limit: 1, total: 2, totalPages: 2 });

      RequestModel.operations.length = 0;
      await service.listRequests({ sortBy: 'title', order: 'desc' }, UNIV_A);
      const fallbackSort = RequestModel.operations.find((op) => op.op === 'sort');
      assert.deepEqual(fallbackSort.sort, { voteCount: -1, _id: 1 });
    });

    it('orders requests deterministically by _id ascending when primary sort values tie across pages', async () => {
      const id1 = '650000000000000000000001';
      const id2 = '650000000000000000000002';
      const id3 = '650000000000000000000003';
      const sameDate = new Date('2026-01-10T00:00:00Z');

      const { service, RequestModel } = createServiceHarness({
        requests: [
          {
            _id: id3,
            universityId: UNIV_A,
            courseId: COURSE_A,
            title: 'Third',
            voteCount: 0,
            isRemoved: false,
            createdAt: sameDate,
          },
          {
            _id: id1,
            universityId: UNIV_A,
            courseId: COURSE_A,
            title: 'First',
            voteCount: 0,
            isRemoved: false,
            createdAt: sameDate,
          },
          {
            _id: id2,
            universityId: UNIV_A,
            courseId: COURSE_A,
            title: 'Second',
            voteCount: 0,
            isRemoved: false,
            createdAt: sameDate,
          },
        ],
      });

      const page1 = await service.listRequests(
        { sortBy: 'voteCount', order: 'desc', page: 1, limit: 2 },
        UNIV_A
      );
      const page2 = await service.listRequests(
        { sortBy: 'voteCount', order: 'desc', page: 2, limit: 2 },
        UNIV_A
      );
      assert.deepEqual(
        [...page1.items, ...page2.items].map((r) => r.title),
        ['First', 'Second', 'Third']
      );

      RequestModel.operations.length = 0;
      const createdAtPage = await service.listRequests(
        { sortBy: 'createdAt', order: 'desc', page: 1, limit: 3 },
        UNIV_A
      );
      assert.deepEqual(
        createdAtPage.items.map((r) => r.title),
        ['First', 'Second', 'Third']
      );
      const sortOp = RequestModel.operations.find((op) => op.op === 'sort');
      assert.deepEqual(sortOp.sort, { createdAt: -1, _id: 1 });
    });

    it('rejects invalid pagination parameters with 400 VALIDATION_ERROR', async () => {
      const { service, RequestModel } = createServiceHarness();

      const maxPageRes = await service.listRequests({ page: 1000 }, UNIV_A);
      assert.equal(maxPageRes.meta.page, 1000);
      RequestModel.operations.length = 0;

      for (const badPage of [0, -1, 1.5, 'abc', null, '', 1001, 1e308, '1e308']) {
        await assert.rejects(
          () => service.listRequests({ page: badPage }, UNIV_A),
          (err) => err.statusCode === 400 && err.code === 'VALIDATION_ERROR'
        );
      }

      await assert.rejects(
        () => service.listRequests({ page: Number.MAX_SAFE_INTEGER, limit: 10 }, UNIV_A),
        (err) => err.statusCode === 400 && err.code === 'VALIDATION_ERROR'
      );
      assert.equal(RequestModel.operations.length, 0);

      for (const badLimit of [0, -1, 1.5, 'abc', null, '', 101]) {
        await assert.rejects(
          () => service.listRequests({ limit: badLimit }, UNIV_A),
          (err) => err.statusCode === 400 && err.code === 'VALIDATION_ERROR'
        );
      }
    });

    it('enforces similarity query length limit of 200 characters while preserving tenant isolation', async () => {
      const { service } = createServiceHarness({
        requests: [
          {
            _id: REQUEST_1,
            universityId: UNIV_A,
            courseId: COURSE_A,
            title: 'a'.repeat(200),
            status: 'open',
            isRemoved: false,
          },
          {
            _id: '675f00000000000000000399',
            universityId: UNIV_B,
            courseId: '675f00000000000000000299',
            title: 'a'.repeat(200),
            status: 'open',
            isRemoved: false,
          },
        ],
      });

      const ok = await service.findSimilarRequests(
        { q: 'a'.repeat(200) },
        { userId: USER_1, universityId: UNIV_A }
      );
      assert.equal(ok.similarRequests.length, 1);
      assert.equal(ok.similarRequests[0]._id, REQUEST_1);

      await assert.rejects(
        () =>
          service.findSimilarRequests(
            { q: 'a'.repeat(201) },
            { userId: USER_1, universityId: UNIV_A }
          ),
        (err) => err.statusCode === 400 && err.code === 'VALIDATION_ERROR'
      );
    });

    it('applies consistent maxTimeMS to list, count, and similarity queries and maps timeout errors safely', async () => {
      const { service, RequestModel } = createServiceHarness({
        requests: [
          {
            _id: REQUEST_1,
            universityId: UNIV_A,
            courseId: COURSE_A,
            title: 'Algorithms Notes',
            status: 'open',
            isRemoved: false,
          },
        ],
      });

      await service.listRequests({}, UNIV_A);
      const listMaxTimeOps = RequestModel.operations.filter((op) => op.op === 'maxTimeMS');
      assert.equal(listMaxTimeOps.length, 2);
      assert.deepEqual(
        listMaxTimeOps.map((op) => op.maxTimeMS),
        [5000, 5000]
      );

      RequestModel.operations.length = 0;
      await service.findSimilarRequests({ q: 'Algorithms' }, { userId: USER_1, universityId: UNIV_A });
      const similarMaxTimeOps = RequestModel.operations.filter((op) => op.op === 'maxTimeMS');
      assert.equal(similarMaxTimeOps.length, 1);
      assert.equal(similarMaxTimeOps[0].maxTimeMS, 5000);

      const timeoutErr = Object.assign(new Error('operation exceeded time limit on internal shard'), {
        code: 50,
        codeName: 'MaxTimeMSExpired',
      });
      const timeoutRequestModel = {
        find() {
          return {
            sort() { return this; },
            skip() { return this; },
            limit() { return this; },
            maxTimeMS() {
              return Promise.reject(timeoutErr);
            },
          };
        },
        countDocuments() {
          return {
            maxTimeMS() {
              return Promise.resolve(0);
            },
          };
        },
      };
      const timeoutService = createRequestService({
        Request: timeoutRequestModel,
        RequestVote: createMemoryModel([], { uniqueFields: [['requestId', 'userId']] }),
        Course: createMemoryModel([{ _id: COURSE_A, universityId: UNIV_A }]),
        University: createMemoryModel([{ _id: UNIV_A, requestExpiryDays: 90 }]),
      });

      await assert.rejects(
        () => timeoutService.listRequests({}, UNIV_A),
        (err) =>
          err.statusCode === 503 &&
          err.code === 'QUERY_TIMEOUT' &&
          !err.message.includes('internal shard')
      );

      await assert.rejects(
        () => timeoutService.findSimilarRequests({ q: 'Algo' }, { userId: USER_1, universityId: UNIV_A }),
        (err) =>
          err.statusCode === 503 &&
          err.code === 'QUERY_TIMEOUT' &&
          !err.message.includes('internal shard')
      );
    });

    it('caps pagination meta.totalPages at 1000 while preserving actual meta.total', async () => {
      const largeCountModel = {
        find() {
          return {
            sort() { return this; },
            skip() { return this; },
            limit() { return this; },
            maxTimeMS() {
              return Promise.resolve([]);
            },
          };
        },
        countDocuments() {
          return {
            maxTimeMS() {
              return Promise.resolve(10001);
            },
          };
        },
      };

      const largeService = createRequestService({
        Request: largeCountModel,
        RequestVote: createMemoryModel([], { uniqueFields: [['requestId', 'userId']] }),
        Course: createMemoryModel([{ _id: COURSE_A, universityId: UNIV_A }]),
        University: createMemoryModel([{ _id: UNIV_A, requestExpiryDays: 90 }]),
      });

      const res = await largeService.listRequests({ page: 1, limit: 10 }, UNIV_A);
      assert.equal(res.meta.total, 10001);
      assert.equal(res.meta.totalPages, 1000);
    });

    it('maps synchronous Library adapter timeout/connectivity throws in findSimilarRequests and preserves unexpected errors', async () => {
      const baseHarness = (adapterErr) =>
        createServiceHarness({
          requests: [
            {
              _id: REQUEST_1,
              universityId: UNIV_A,
              courseId: COURSE_A,
              title: 'Algorithms Notes',
              status: 'open',
              isRemoved: false,
            },
          ],
          findApprovedResources() {
            throw adapterErr;
          },
        });

      const syncTimeoutErr = Object.assign(new Error('adapter timed out'), {
        code: 50,
        codeName: 'MaxTimeMSExpired',
      });
      await assert.rejects(
        () =>
          baseHarness(syncTimeoutErr).service.findSimilarRequests(
            { q: 'Algorithms' },
            { userId: USER_1, universityId: UNIV_A }
          ),
        (err) => err.statusCode === 503 && err.code === 'QUERY_TIMEOUT'
      );

      const syncConnErr = Object.assign(new Error('topology disconnected'), {
        name: 'MongoNetworkError',
      });
      await assert.rejects(
        () =>
          baseHarness(syncConnErr).service.findSimilarRequests(
            { q: 'Algorithms' },
            { userId: USER_1, universityId: UNIV_A }
          ),
        (err) => err.statusCode === 503 && err.code === 'DATABASE_UNAVAILABLE'
      );

      const unexpectedErr = new Error('unexpected adapter bug');
      await assert.rejects(
        () =>
          baseHarness(unexpectedErr).service.findSimilarRequests(
            { q: 'Algorithms' },
            { userId: USER_1, universityId: UNIV_A }
          ),
        (err) => err === unexpectedErr
      );
    });

    it('verifies RequestVote unique index readiness, caches it, handles concurrency, and fails closed when unverified', async () => {
      const baseRequest = {
        _id: REQUEST_1,
        universityId: UNIV_A,
        courseId: COURSE_A,
        title: 'Index Ready Test',
        status: 'open',
        voteCount: 0,
        isRemoved: false,
      };

      // 1. Missing index -> 503 REQUEST_VOTE_INDEX_NOT_READY and no transaction started
      const absentHarness = createServiceHarness({ requests: [baseRequest] });
      absentHarness.RequestVoteModel.collection = { indexes: async () => [] };
      await assert.rejects(
        () => absentHarness.service.voteRequest(REQUEST_1, { userId: USER_1, universityId: UNIV_A }),
        (err) => err.statusCode === 503 && err.code === 'REQUEST_VOTE_INDEX_NOT_READY'
      );
      assert.equal(absentHarness.RequestModel.sessions.length, 0);

      // 2. Inspection failure -> 503 REQUEST_VOTE_INDEX_NOT_READY
      const errHarness = createServiceHarness({ requests: [baseRequest] });
      errHarness.RequestVoteModel.collection = {
        indexes: async () => {
          throw new Error('topology error');
        },
      };
      await assert.rejects(
        () => errHarness.service.voteRequest(REQUEST_1, { userId: USER_1, universityId: UNIV_A }),
        (err) => err.statusCode === 503 && err.code === 'REQUEST_VOTE_INDEX_NOT_READY'
      );

      // 3. Missing collection.indexes method -> fails closed (never treated as ready)
      const noMethodHarness = createServiceHarness({ requests: [baseRequest] });
      delete noMethodHarness.RequestVoteModel.collection;
      await assert.rejects(
        () =>
          noMethodHarness.service.voteRequest(REQUEST_1, { userId: USER_1, universityId: UNIV_A }),
        (err) => err.statusCode === 503 && err.code === 'REQUEST_VOTE_INDEX_NOT_READY'
      );

      // 3b. In-progress index descriptor (buildUUID present) -> fails closed without caching
      const buildingHarness = createServiceHarness({ requests: [baseRequest] });
      let buildingCalls = 0;
      buildingHarness.RequestVoteModel.collection = {
        indexes: async () => {
          buildingCalls += 1;
          return [{ key: { requestId: 1, userId: 1 }, unique: true, buildUUID: 'build-123' }];
        },
      };
      await assert.rejects(
        () =>
          buildingHarness.service.voteRequest(REQUEST_1, { userId: USER_1, universityId: UNIV_A }),
        (err) => err.statusCode === 503 && err.code === 'REQUEST_VOTE_INDEX_NOT_READY'
      );
      await assert.rejects(
        () =>
          buildingHarness.service.voteRequest(REQUEST_1, { userId: USER_1, universityId: UNIV_A }),
        (err) => err.statusCode === 503 && err.code === 'REQUEST_VOTE_INDEX_NOT_READY'
      );
      assert.equal(buildingCalls, 2);

      // 4. Present index -> verifies once, caches across calls, and deduplicates concurrent verification
      let indexCallCount = 0;
      const readyHarness = createServiceHarness({ requests: [baseRequest] });
      readyHarness.RequestVoteModel.collection = {
        async indexes() {
          indexCallCount += 1;
          await new Promise((resolve) => setTimeout(resolve, 10));
          return [{ key: { requestId: 1, userId: 1 }, unique: true }];
        },
      };

      const [vote1, vote2] = await Promise.all([
        readyHarness.service.voteRequest(REQUEST_1, { userId: USER_1, universityId: UNIV_A }),
        readyHarness.service.voteRequest(REQUEST_1, { userId: USER_2, universityId: UNIV_A }),
      ]);
      assert.equal(indexCallCount, 1);
      assert.equal(vote1.voteCount, 1);
      assert.equal(vote2.voteCount, 2);

      // Subsequent vote uses cached readiness without calling indexes() again
      const vote3 = await readyHarness.service.voteRequest(REQUEST_1, {
        userId: '675f00000000000000000099',
        universityId: UNIV_A,
      });
      assert.equal(indexCallCount, 1);
      assert.equal(vote3.voteCount, 3);
    });
  });

  describe('Group C — Request Retrieval', () => {
    it('retrieves an active request in caller university and returns 404 for missing, removed, or cross-university requests', async () => {
      const { service } = createServiceHarness({
        requests: [
          {
            _id: REQUEST_1,
            universityId: UNIV_A,
            courseId: COURSE_A,
            requesterId: USER_1,
            title: 'Active Request',
            wantedType: 'notes',
            status: 'open',
            isRemoved: false,
          },
          {
            _id: '675f00000000000000000302',
            universityId: UNIV_A,
            courseId: COURSE_A,
            requesterId: USER_1,
            title: 'Removed Request',
            wantedType: 'notes',
            status: 'open',
            isRemoved: true,
          },
          {
            _id: '675f00000000000000000303',
            universityId: UNIV_B,
            courseId: COURSE_A,
            requesterId: USER_2,
            title: 'Other Univ Request',
            wantedType: 'notes',
            status: 'open',
            isRemoved: false,
          },
        ],
      });

      const found = await service.getRequestById(REQUEST_1, UNIV_A);
      assert.equal(found.title, 'Active Request');

      for (const [id, univId] of [
        ['675f00000000000000000999', UNIV_A],
        ['675f00000000000000000302', UNIV_A],
        ['675f00000000000000000303', UNIV_A],
      ]) {
        await assert.rejects(
          () => service.getRequestById(id, univId),
          (err) => err.statusCode === 404 && err.code === 'REQUEST_NOT_FOUND'
        );
      }
    });
  });

  describe('Group D — Request Updates', () => {
    it('allows requester to update title and description on open request with atomic tenant/ownership/status filter', async () => {
      const { service, RequestModel } = createServiceHarness({
        requests: [
          {
            _id: REQUEST_1,
            universityId: UNIV_A,
            courseId: COURSE_A,
            requesterId: USER_1,
            title: 'Old Title',
            description: 'Old Desc',
            wantedType: 'notes',
            status: 'open',
            isRemoved: false,
          },
        ],
      });

      const updated = await service.updateRequest(
        REQUEST_1,
        { title: 'New Title', description: 'New Desc' },
        { userId: USER_1, universityId: UNIV_A }
      );

      assert.equal(updated.title, 'New Title');
      assert.equal(updated.description, 'New Desc');

      const updateOp = RequestModel.operations.find((op) => op.op === 'findOneAndUpdate');
      assert.deepEqual(updateOp.filter, {
        _id: REQUEST_1,
        universityId: UNIV_A,
        requesterId: USER_1,
        status: 'open',
        isRemoved: false,
      });
    });

    it('rejects non-requester (403), closed/fulfilled (409), removed/cross-univ (404), empty/unsupported fields (400), and concurrent transitions', async () => {
      const { service, RequestModel } = createServiceHarness({
        requests: [
          {
            _id: REQUEST_1,
            universityId: UNIV_A,
            courseId: COURSE_A,
            requesterId: USER_1,
            title: 'Open',
            wantedType: 'notes',
            status: 'open',
            isRemoved: false,
          },
          {
            _id: '675f00000000000000000302',
            universityId: UNIV_A,
            courseId: COURSE_A,
            requesterId: USER_1,
            title: 'Closed',
            wantedType: 'notes',
            status: 'closed',
            isRemoved: false,
          },
          {
            _id: '675f00000000000000000303',
            universityId: UNIV_A,
            courseId: COURSE_A,
            requesterId: USER_1,
            title: 'Fulfilled',
            wantedType: 'notes',
            status: 'fulfilled',
            isRemoved: false,
          },
          {
            _id: '675f00000000000000000304',
            universityId: UNIV_A,
            courseId: COURSE_A,
            requesterId: USER_1,
            title: 'Removed',
            wantedType: 'notes',
            status: 'open',
            isRemoved: true,
          },
          {
            _id: '675f00000000000000000305',
            universityId: UNIV_B,
            courseId: COURSE_A,
            requesterId: USER_1,
            title: 'Cross Univ',
            wantedType: 'notes',
            status: 'open',
            isRemoved: false,
          },
        ],
      });

      await assert.rejects(
        () => service.updateRequest(REQUEST_1, { title: 'X' }, { userId: USER_2, universityId: UNIV_A }),
        (err) => err.statusCode === 403 && err.code === 'FORBIDDEN'
      );

      for (const nonOpenId of ['675f00000000000000000302', '675f00000000000000000303']) {
        await assert.rejects(
          () => service.updateRequest(nonOpenId, { title: 'X' }, { userId: USER_1, universityId: UNIV_A }),
          (err) => err.statusCode === 409 && err.code === 'REQUEST_NOT_EDITABLE'
        );
      }

      for (const notFoundId of ['675f00000000000000000304', '675f00000000000000000305', '675f00000000000000000999']) {
        await assert.rejects(
          () => service.updateRequest(notFoundId, { title: 'X' }, { userId: USER_1, universityId: UNIV_A }),
          (err) => err.statusCode === 404 && err.code === 'REQUEST_NOT_FOUND'
        );
      }

      for (const badPayload of [
        {},
        { status: 'closed' },
        { title: 'Valid', universityId: UNIV_B },
        { courseId: COURSE_A },
        { requesterId: USER_2 },
        { voteCount: 10 },
        { expiresAt: new Date() },
        { fulfilledResourceId: RESOURCE_1 },
        { isRemoved: true },
        { unknown: 'field' },
      ]) {
        await assert.rejects(
          () => service.updateRequest(REQUEST_1, badPayload, { userId: USER_1, universityId: UNIV_A }),
          (err) => err.statusCode === 400 && err.code === 'VALIDATION_ERROR'
        );
      }

      // Simulate concurrent fulfillment between initial lookup and atomic findOneAndUpdate
      const baseFindOneAndUpdate = RequestModel.findOneAndUpdate;
      RequestModel.findOneAndUpdate = async (...args) => {
        RequestModel.store[0].status = 'fulfilled';
        return baseFindOneAndUpdate.apply(RequestModel, args);
      };
      await assert.rejects(
        () => service.updateRequest(REQUEST_1, { title: 'Race' }, { userId: USER_1, universityId: UNIV_A }),
        (err) => err.statusCode === 409 && err.code === 'REQUEST_NOT_EDITABLE'
      );
    });
  });

  describe('Group E & F — Voting and Removing Votes', () => {
    it('votes for an open request in one transaction session, prevents duplicates, and enforces status/tenant/context', async () => {
      const { service, RequestModel, RequestVoteModel } = createServiceHarness({
        requests: [
          {
            _id: REQUEST_1,
            universityId: UNIV_A,
            courseId: COURSE_A,
            requesterId: USER_1,
            title: 'Open',
            wantedType: 'notes',
            status: 'open',
            voteCount: 0,
            isRemoved: false,
          },
          {
            _id: '675f00000000000000000302',
            universityId: UNIV_A,
            courseId: COURSE_A,
            requesterId: USER_1,
            title: 'Closed',
            wantedType: 'notes',
            status: 'closed',
            voteCount: 0,
            isRemoved: false,
          },
          {
            _id: '675f00000000000000000303',
            universityId: UNIV_A,
            courseId: COURSE_A,
            requesterId: USER_1,
            title: 'Removed',
            wantedType: 'notes',
            status: 'open',
            voteCount: 0,
            isRemoved: true,
          },
          {
            _id: '675f00000000000000000304',
            universityId: UNIV_B,
            courseId: COURSE_A,
            requesterId: USER_2,
            title: 'Cross Univ',
            wantedType: 'notes',
            status: 'open',
            voteCount: 0,
            isRemoved: false,
          },
        ],
      });

      const voteResult = await service.voteRequest(REQUEST_1, { userId: USER_2, universityId: UNIV_A });
      assert.deepEqual(voteResult, { requestId: REQUEST_1, voteCount: 1 });
      assert.equal(RequestVoteModel.store.length, 1);
      assert.equal(RequestModel.store[0].voteCount, 1);

      const session = RequestModel.sessions[0];
      assert.deepEqual(session.events, ['begin', 'commit', 'end']);
      assert.equal(session.ended, true);
      const voteCreateOp = RequestVoteModel.operations.find((op) => op.op === 'create');
      const reqIncOp = RequestModel.operations.find((op) => op.op === 'findOneAndUpdate');
      assert.equal(voteCreateOp.session, session);
      assert.equal(reqIncOp.session, session);

      // Duplicate vote -> 409 ALREADY_VOTED, count remains 1
      await assert.rejects(
        () => service.voteRequest(REQUEST_1, { userId: USER_2, universityId: UNIV_A }),
        (err) => err.statusCode === 409 && err.code === 'ALREADY_VOTED'
      );
      assert.equal(RequestModel.store[0].voteCount, 1);
      assert.equal(RequestVoteModel.store.length, 1);

      // Non-open -> 409 REQUEST_NOT_OPEN
      await assert.rejects(
        () => service.voteRequest('675f00000000000000000302', { userId: USER_2, universityId: UNIV_A }),
        (err) => err.statusCode === 409 && err.code === 'REQUEST_NOT_OPEN'
      );

      // Missing, removed, cross-univ -> 404 REQUEST_NOT_FOUND
      for (const id of ['675f00000000000000000999', '675f00000000000000000303', '675f00000000000000000304']) {
        await assert.rejects(
          () => service.voteRequest(id, { userId: USER_2, universityId: UNIV_A }),
          (err) => err.statusCode === 404 && err.code === 'REQUEST_NOT_FOUND'
        );
      }

      // Context checks
      await assert.rejects(
        () => service.voteRequest(REQUEST_1, { universityId: UNIV_A }),
        (err) => err.statusCode === 401 && err.code === 'UNAUTHENTICATED'
      );
      await assert.rejects(
        () => service.voteRequest(REQUEST_1, { userId: USER_2 }),
        (err) => err.statusCode === 403 && err.code === 'UNIVERSITY_SCOPE_REQUIRED'
      );
    });

    it('unvotes in one transaction session, prevents negative voteCount, and enforces status/tenant/context', async () => {
      const { service, RequestModel, RequestVoteModel } = createServiceHarness({
        requests: [
          {
            _id: REQUEST_1,
            universityId: UNIV_A,
            courseId: COURSE_A,
            requesterId: USER_1,
            title: 'Open',
            wantedType: 'notes',
            status: 'open',
            voteCount: 1,
            isRemoved: false,
          },
          {
            _id: '675f00000000000000000302',
            universityId: UNIV_A,
            courseId: COURSE_A,
            requesterId: USER_1,
            title: 'ZeroVotes',
            wantedType: 'notes',
            status: 'open',
            voteCount: 0,
            isRemoved: false,
          },
          {
            _id: '675f00000000000000000303',
            universityId: UNIV_A,
            courseId: COURSE_A,
            requesterId: USER_1,
            title: 'Closed',
            wantedType: 'notes',
            status: 'closed',
            voteCount: 1,
            isRemoved: false,
          },
          {
            _id: '675f00000000000000000304',
            universityId: UNIV_A,
            courseId: COURSE_A,
            requesterId: USER_1,
            title: 'Removed',
            wantedType: 'notes',
            status: 'open',
            voteCount: 1,
            isRemoved: true,
          },
          {
            _id: '675f00000000000000000305',
            universityId: UNIV_B,
            courseId: COURSE_A,
            requesterId: USER_2,
            title: 'Cross Univ',
            wantedType: 'notes',
            status: 'open',
            voteCount: 1,
            isRemoved: false,
          },
        ],
        votes: [
          { requestId: REQUEST_1, userId: USER_2 },
          { requestId: '675f00000000000000000302', userId: USER_2 },
        ],
      });

      const unvoteResult = await service.unvoteRequest(REQUEST_1, { userId: USER_2, universityId: UNIV_A });
      assert.deepEqual(unvoteResult, { requestId: REQUEST_1, voteCount: 0 });
      assert.equal(RequestModel.store[0].voteCount, 0);
      assert.equal(
        RequestVoteModel.store.some((v) => String(v.requestId) === REQUEST_1),
        false
      );

      const session = RequestModel.sessions[0];
      assert.deepEqual(session.events, ['begin', 'commit', 'end']);
      const voteDelOp = RequestVoteModel.operations.find((op) => op.op === 'findOneAndDelete');
      const reqDecOp = RequestModel.operations.find((op) => op.op === 'findOneAndUpdate');
      assert.equal(voteDelOp.session, session);
      assert.equal(reqDecOp.session, session);

      // Missing vote -> 404 VOTE_NOT_FOUND
      await assert.rejects(
        () => service.unvoteRequest(REQUEST_1, { userId: USER_2, universityId: UNIV_A }),
        (err) => err.statusCode === 404 && err.code === 'VOTE_NOT_FOUND'
      );

      // Underflow guard: voteCount === 0 rolls back vote deletion and rejects
      await assert.rejects(
        () => service.unvoteRequest('675f00000000000000000302', { userId: USER_2, universityId: UNIV_A }),
        (err) => err.statusCode === 409 && err.code === 'TRANSACTION_CONFLICT'
      );
      assert.equal(RequestModel.store[1].voteCount, 0);
      assert.equal(
        RequestVoteModel.store.some((v) => String(v.requestId) === '675f00000000000000000302'),
        true
      );

      // Non-open -> 409 REQUEST_NOT_OPEN
      await assert.rejects(
        () => service.unvoteRequest('675f00000000000000000303', { userId: USER_2, universityId: UNIV_A }),
        (err) => err.statusCode === 409 && err.code === 'REQUEST_NOT_OPEN'
      );

      // Missing, removed, cross-univ -> 404 REQUEST_NOT_FOUND
      for (const id of ['675f00000000000000000999', '675f00000000000000000304', '675f00000000000000000305']) {
        await assert.rejects(
          () => service.unvoteRequest(id, { userId: USER_2, universityId: UNIV_A }),
          (err) => err.statusCode === 404 && err.code === 'REQUEST_NOT_FOUND'
        );
      }

      // Context checks
      await assert.rejects(
        () => service.unvoteRequest(REQUEST_1, { universityId: UNIV_A }),
        (err) => err.statusCode === 401 && err.code === 'UNAUTHENTICATED'
      );
      await assert.rejects(
        () => service.unvoteRequest(REQUEST_1, { userId: USER_2 }),
        (err) => err.statusCode === 403 && err.code === 'UNIVERSITY_SCOPE_REQUIRED'
      );
    });
  });

  describe('Group G — Transaction Safety and Error Handling', () => {
    it('aborts transaction, rolls back RequestVote, and closes session when Request.voteCount update fails', async () => {
      const { service, RequestModel, RequestVoteModel } = createServiceHarness({
        requests: [
          {
            _id: REQUEST_1,
            universityId: UNIV_A,
            courseId: COURSE_A,
            requesterId: USER_1,
            title: 'Open',
            wantedType: 'notes',
            status: 'open',
            voteCount: 2,
            isRemoved: false,
          },
        ],
      });

      RequestModel.findOneAndUpdate = async () => {
        const err = new Error('WriteConflict');
        err.code = 112;
        err.codeName = 'WriteConflict';
        throw err;
      };

      await assert.rejects(
        () => service.voteRequest(REQUEST_1, { userId: USER_2, universityId: UNIV_A }),
        (err) => err.statusCode === 409 && err.code === 'TRANSACTION_CONFLICT'
      );

      assert.equal(RequestVoteModel.store.length, 0);
      assert.equal(RequestModel.store[0].voteCount, 2);
      assert.deepEqual(RequestModel.sessions[0].events, ['begin', 'abort', 'end']);
      assert.equal(RequestModel.sessions[0].ended, true);
    });

    it('maps unsupported topology, unknown commit, write conflict, connectivity errors, and propagates unexpected errors', async () => {
      const cases = [
        {
          name: 'TransactionNotSupported',
          error: Object.assign(new Error('Transactions are only allowed on a replica set'), {
            codeName: 'TransactionNotSupported',
          }),
          expectedStatus: 503,
          expectedCode: 'TRANSACTIONS_UNAVAILABLE',
        },
        {
          name: 'UnknownTransactionCommitResult',
          error: Object.assign(new Error('Unknown commit'), {
            errorLabels: ['UnknownTransactionCommitResult'],
          }),
          expectedStatus: 503,
          expectedCode: 'TRANSACTION_COMMIT_UNKNOWN',
        },
        {
          name: 'WriteConflict',
          error: Object.assign(new Error('Write conflict'), {
            code: 112,
            codeName: 'WriteConflict',
          }),
          expectedStatus: 409,
          expectedCode: 'TRANSACTION_CONFLICT',
        },
        {
          name: 'DatabaseUnavailable',
          error: Object.assign(new Error('Server selection timed out'), {
            name: 'MongooseServerSelectionError',
          }),
          expectedStatus: 503,
          expectedCode: 'DATABASE_UNAVAILABLE',
        },
      ];

      for (const testCase of cases) {
        const { service, RequestModel } = createServiceHarness({
          requests: [
            {
              _id: REQUEST_1,
              universityId: UNIV_A,
              courseId: COURSE_A,
              requesterId: USER_1,
              title: 'Open',
              wantedType: 'notes',
              status: 'open',
              voteCount: 0,
              isRemoved: false,
            },
          ],
        });

        RequestModel.startSession = async () => ({
          ended: false,
          async withTransaction() {
            throw testCase.error;
          },
          async endSession() {
            this.ended = true;
          },
        });

        await assert.rejects(
          () => service.voteRequest(REQUEST_1, { userId: USER_2, universityId: UNIV_A }),
          (err) => err.statusCode === testCase.expectedStatus && err.code === testCase.expectedCode,
          `Failed mapping case ${testCase.name}`
        );
      }

      const { service, RequestModel } = createServiceHarness();
      const unexpected = new TypeError('Unexpected programming bug');
      RequestModel.startSession = async () => ({
        ended: false,
        async withTransaction() {
          throw unexpected;
        },
        async endSession() {
          this.ended = true;
        },
      });

      await assert.rejects(
        () => service.voteRequest(REQUEST_1, { userId: USER_2, universityId: UNIV_A }),
        (err) => err === unexpected
      );
    });
  });
});

function createControllerHarness(serviceOverrides = {}) {
  const calls = [];
  const mockService = {
    async createRequest(...args) {
      calls.push({ method: 'createRequest', args });
      return serviceOverrides.createRequest
        ? serviceOverrides.createRequest(...args)
        : { _id: REQUEST_1, title: 'Exam', status: 'open', voteCount: 0 };
    },
    async listRequests(...args) {
      calls.push({ method: 'listRequests', args });
      return serviceOverrides.listRequests
        ? serviceOverrides.listRequests(...args)
        : {
            items: [{ _id: REQUEST_1, title: 'Exam' }],
            meta: { page: 1, limit: 10, total: 1, totalPages: 1 },
          };
    },
    async findSimilarRequests(...args) {
      calls.push({ method: 'findSimilarRequests', args });
      return serviceOverrides.findSimilarRequests
        ? serviceOverrides.findSimilarRequests(...args)
        : { similarRequests: [], existingResources: [] };
    },
    async getRequestById(...args) {
      calls.push({ method: 'getRequestById', args });
      return serviceOverrides.getRequestById
        ? serviceOverrides.getRequestById(...args)
        : { _id: REQUEST_1, title: 'Exam' };
    },
    async updateRequest(...args) {
      calls.push({ method: 'updateRequest', args });
      return serviceOverrides.updateRequest
        ? serviceOverrides.updateRequest(...args)
        : { _id: REQUEST_1, title: 'Updated' };
    },
    async voteRequest(...args) {
      calls.push({ method: 'voteRequest', args });
      return serviceOverrides.voteRequest
        ? serviceOverrides.voteRequest(...args)
        : { requestId: REQUEST_1, voteCount: 1 };
    },
    async unvoteRequest(...args) {
      calls.push({ method: 'unvoteRequest', args });
      return serviceOverrides.unvoteRequest
        ? serviceOverrides.unvoteRequest(...args)
        : { requestId: REQUEST_1, voteCount: 0 };
    },
    async fulfillRequest(...args) {
      calls.push({ method: 'fulfillRequest', args });
      return serviceOverrides.fulfillRequest
        ? serviceOverrides.fulfillRequest(...args)
        : { id: REQUEST_1, status: 'fulfilled', fulfilledResourceId: RESOURCE_1 };
    },
  };

  const controller = createRequestController(mockService);
  return { controller, calls };
}

function createExpressMocks(reqOverrides = {}) {
  const req = {
    user: { userId: USER_1, role: 'student', universityId: UNIV_A },
    universityId: UNIV_A,
    validated: { params: {}, query: {}, body: {} },
    body: {},
    query: {},
    params: {},
    ...reqOverrides,
  };

  const resState = { statusCode: null, body: null };
  const res = {
    status(code) {
      resState.statusCode = code;
      return this;
    },
    json(payload) {
      resState.body = payload;
      return this;
    },
  };

  const nextCalls = [];
  const next = (err) => {
    nextCalls.push(err);
  };

  return { req, res, resState, next, nextCalls };
}

describe('Module 5 — Request Center Controller (Unit Tests)', () => {
  it('createRequest delegates validated body and trusted context, returns 201 without meta, and forwards errors', async () => {
    const createdDoc = { _id: REQUEST_1, title: '2024 Final Exam', status: 'open', voteCount: 0 };
    const { controller, calls } = createControllerHarness({
      createRequest: async () => createdDoc,
    });
    const validatedBody = { courseId: COURSE_A, title: '2024 Final Exam', wantedType: 'exam' };
    const { req, res, resState, next, nextCalls } = createExpressMocks({
      validated: { body: validatedBody },
      body: { ...validatedBody, userId: USER_2, universityId: UNIV_B },
    });

    await controller.createRequest(req, res, next);

    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0], {
      method: 'createRequest',
      args: [validatedBody, { userId: USER_1, universityId: UNIV_A }],
    });
    assert.equal(resState.statusCode, 201);
    assert.deepEqual(resState.body, { success: true, data: createdDoc });
    assert.equal('meta' in resState.body, false);
    assert.equal(nextCalls.length, 0);

    const err = new AppError('Course not found', 404, 'COURSE_NOT_FOUND');
    const failing = createControllerHarness({
      createRequest: async () => {
        throw err;
      },
    });
    const failMocks = createExpressMocks({ validated: { body: validatedBody } });
    await failing.controller.createRequest(failMocks.req, failMocks.res, failMocks.next);
    assert.equal(failMocks.resState.statusCode, null);
    assert.equal(failMocks.nextCalls.length, 1);
    assert.equal(failMocks.nextCalls[0], err);
  });

  it('listRequests delegates validated query and trusted universityId, handles empty lists, returns 200 with meta, and forwards errors', async () => {
    const listResult = {
      items: [],
      meta: { page: 1, limit: 10, total: 0, totalPages: 0 },
    };
    const { controller, calls } = createControllerHarness({
      listRequests: async () => listResult,
    });
    const validatedQuery = { page: 1, limit: 10, sortBy: 'voteCount', order: 'desc' };
    const { req, res, resState, next, nextCalls } = createExpressMocks({
      validated: { query: validatedQuery },
      query: { ...validatedQuery, universityId: UNIV_B },
    });

    await controller.listRequests(req, res, next);

    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0], {
      method: 'listRequests',
      args: [validatedQuery, UNIV_A],
    });
    assert.equal(resState.statusCode, 200);
    assert.deepEqual(resState.body, {
      success: true,
      data: [],
      meta: { page: 1, limit: 10, total: 0, totalPages: 0 },
    });
    assert.equal(nextCalls.length, 0);

    const err = new AppError('Invalid filter', 400, 'VALIDATION_ERROR');
    const failing = createControllerHarness({
      listRequests: async () => {
        throw err;
      },
    });
    const failMocks = createExpressMocks({ validated: { query: validatedQuery } });
    await failing.controller.listRequests(failMocks.req, failMocks.res, failMocks.next);
    assert.equal(failMocks.resState.statusCode, null);
    assert.equal(failMocks.nextCalls[0], err);
  });

  it('getRequestById delegates validated id and trusted universityId, returns 200, and forwards errors', async () => {
    const doc = { _id: REQUEST_1, title: 'Exam' };
    const { controller, calls } = createControllerHarness({
      getRequestById: async () => doc,
    });
    const { req, res, resState, next, nextCalls } = createExpressMocks({
      validated: { params: { id: REQUEST_1 } },
      query: { universityId: UNIV_B },
    });

    await controller.getRequestById(req, res, next);

    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0], {
      method: 'getRequestById',
      args: [REQUEST_1, UNIV_A],
    });
    assert.equal(resState.statusCode, 200);
    assert.deepEqual(resState.body, { success: true, data: doc });
    assert.equal('meta' in resState.body, false);
    assert.equal(nextCalls.length, 0);

    const err = new AppError('Request not found', 404, 'REQUEST_NOT_FOUND');
    const failing = createControllerHarness({
      getRequestById: async () => {
        throw err;
      },
    });
    const failMocks = createExpressMocks({ validated: { params: { id: REQUEST_1 } } });
    await failing.controller.getRequestById(failMocks.req, failMocks.res, failMocks.next);
    assert.equal(failMocks.resState.statusCode, null);
    assert.equal(failMocks.nextCalls[0], err);
  });

  it('updateRequest delegates validated id/body and trusted context, returns 200, and forwards 403/404/409 errors', async () => {
    const updatedDoc = { _id: REQUEST_1, title: 'Updated' };
    const { controller, calls } = createControllerHarness({
      updateRequest: async () => updatedDoc,
    });
    const validatedBody = { title: 'Updated' };
    const { req, res, resState, next, nextCalls } = createExpressMocks({
      validated: { params: { id: REQUEST_1 }, body: validatedBody },
      body: { ...validatedBody, userId: USER_2, universityId: UNIV_B },
    });

    await controller.updateRequest(req, res, next);

    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0], {
      method: 'updateRequest',
      args: [REQUEST_1, validatedBody, { userId: USER_1, universityId: UNIV_A }],
    });
    assert.equal(resState.statusCode, 200);
    assert.deepEqual(resState.body, { success: true, data: updatedDoc });
    assert.equal('meta' in resState.body, false);
    assert.equal(nextCalls.length, 0);

    for (const err of [
      new AppError('Forbidden', 403, 'FORBIDDEN'),
      new AppError('Not found', 404, 'REQUEST_NOT_FOUND'),
      new AppError('Not editable', 409, 'REQUEST_NOT_EDITABLE'),
    ]) {
      const failing = createControllerHarness({
        updateRequest: async () => {
          throw err;
        },
      });
      const failMocks = createExpressMocks({
        validated: { params: { id: REQUEST_1 }, body: validatedBody },
      });
      await failing.controller.updateRequest(failMocks.req, failMocks.res, failMocks.next);
      assert.equal(failMocks.resState.statusCode, null);
      assert.equal(failMocks.nextCalls[0], err);
    }
  });

  it('voteRequest delegates validated id and trusted context, returns 201, and forwards 409/service errors', async () => {
    const voteResult = { requestId: REQUEST_1, voteCount: 15 };
    const { controller, calls } = createControllerHarness({
      voteRequest: async () => voteResult,
    });
    const { req, res, resState, next, nextCalls } = createExpressMocks({
      validated: { params: { id: REQUEST_1 } },
      body: { userId: USER_2, universityId: UNIV_B },
    });

    await controller.voteRequest(req, res, next);

    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0], {
      method: 'voteRequest',
      args: [REQUEST_1, { userId: USER_1, universityId: UNIV_A }],
    });
    assert.equal(resState.statusCode, 201);
    assert.deepEqual(resState.body, { success: true, data: voteResult });
    assert.equal('meta' in resState.body, false);
    assert.equal(nextCalls.length, 0);

    for (const err of [
      new AppError('Already voted', 409, 'ALREADY_VOTED'),
      new AppError('Not open', 409, 'REQUEST_NOT_OPEN'),
      new AppError('Transactions unavailable', 503, 'TRANSACTIONS_UNAVAILABLE'),
    ]) {
      const failing = createControllerHarness({
        voteRequest: async () => {
          throw err;
        },
      });
      const failMocks = createExpressMocks({ validated: { params: { id: REQUEST_1 } } });
      await failing.controller.voteRequest(failMocks.req, failMocks.res, failMocks.next);
      assert.equal(failMocks.resState.statusCode, null);
      assert.equal(failMocks.nextCalls[0], err);
    }
  });

  it('unvoteRequest delegates validated id and trusted context, returns 200, and forwards 404/service errors', async () => {
    const unvoteResult = { requestId: REQUEST_1, voteCount: 14 };
    const { controller, calls } = createControllerHarness({
      unvoteRequest: async () => unvoteResult,
    });
    const { req, res, resState, next, nextCalls } = createExpressMocks({
      validated: { params: { id: REQUEST_1 } },
      query: { universityId: UNIV_B },
    });

    await controller.unvoteRequest(req, res, next);

    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0], {
      method: 'unvoteRequest',
      args: [REQUEST_1, { userId: USER_1, universityId: UNIV_A }],
    });
    assert.equal(resState.statusCode, 200);
    assert.deepEqual(resState.body, { success: true, data: unvoteResult });
    assert.equal('meta' in resState.body, false);
    assert.equal(nextCalls.length, 0);

    for (const err of [
      new AppError('Vote not found', 404, 'VOTE_NOT_FOUND'),
      new AppError('Not open', 409, 'REQUEST_NOT_OPEN'),
    ]) {
      const failing = createControllerHarness({
        unvoteRequest: async () => {
          throw err;
        },
      });
      const failMocks = createExpressMocks({ validated: { params: { id: REQUEST_1 } } });
      await failing.controller.unvoteRequest(failMocks.req, failMocks.res, failMocks.next);
      assert.equal(failMocks.resState.statusCode, null);
      assert.equal(failMocks.nextCalls[0], err);
    }
  });

  it('handles missing req.user by forwarding the TypeError via asyncHandler to next without invoking service', async () => {
    const { controller, calls } = createControllerHarness();
    const { req, res, resState, next, nextCalls } = createExpressMocks({
      user: undefined,
      validated: { body: { courseId: COURSE_A, title: 'Exam', wantedType: 'exam' } },
    });

    await controller.createRequest(req, res, next);

    assert.equal(calls.length, 0);
    assert.equal(resState.statusCode, null);
    assert.equal(nextCalls.length, 1);
    assert.ok(nextCalls[0] instanceof TypeError);
  });
});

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

async function requestHttp(baseUrl, path, { method = 'GET', body, authHeader } = {}) {
  const headers = {};
  if (body !== undefined) {
    headers['content-type'] = 'application/json';
  }
  if (authHeader) {
    headers['x-test-user'] = authHeader;
  }

  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  return { status: response.status, json, text };
}

function createHttpTestApp(serviceOverrides = {}) {
  const calls = [];
  const controlledService = {
    async createRequest(...args) {
      calls.push({ method: 'createRequest', args });
      return serviceOverrides.createRequest
        ? serviceOverrides.createRequest(...args)
        : {
            _id: REQUEST_1,
            universityId: UNIV_A,
            courseId: COURSE_A,
            requesterId: USER_1,
            title: args[0].title,
            description: args[0].description,
            wantedType: args[0].wantedType,
            status: 'open',
            voteCount: 0,
          };
    },
    async listRequests(...args) {
      calls.push({ method: 'listRequests', args });
      return serviceOverrides.listRequests
        ? serviceOverrides.listRequests(...args)
        : {
            items: [{ _id: REQUEST_1, title: '2024 Final Exam', status: 'open', voteCount: 3 }],
            meta: { page: args[0].page, limit: args[0].limit, total: 1, totalPages: 1 },
          };
    },
    async findSimilarRequests(...args) {
      calls.push({ method: 'findSimilarRequests', args });
      return serviceOverrides.findSimilarRequests
        ? serviceOverrides.findSimilarRequests(...args)
        : {
            similarRequests: [{ _id: REQUEST_1, title: '2024 Final Exam', status: 'open', voteCount: 3 }],
            existingResources: [{ _id: RESOURCE_1, title: '2024 Final Exam PDF', status: 'approved' }],
          };
    },
    async getRequestById(...args) {
      calls.push({ method: 'getRequestById', args });
      return serviceOverrides.getRequestById
        ? serviceOverrides.getRequestById(...args)
        : { _id: REQUEST_1, title: '2024 Final Exam', status: 'open', voteCount: 3 };
    },
    async updateRequest(...args) {
      calls.push({ method: 'updateRequest', args });
      return serviceOverrides.updateRequest
        ? serviceOverrides.updateRequest(...args)
        : { _id: REQUEST_1, ...args[1], status: 'open' };
    },
    async voteRequest(...args) {
      calls.push({ method: 'voteRequest', args });
      return serviceOverrides.voteRequest
        ? serviceOverrides.voteRequest(...args)
        : { requestId: REQUEST_1, voteCount: 4 };
    },
    async unvoteRequest(...args) {
      calls.push({ method: 'unvoteRequest', args });
      return serviceOverrides.unvoteRequest
        ? serviceOverrides.unvoteRequest(...args)
        : { requestId: REQUEST_1, voteCount: 3 };
    },
    async fulfillRequest(...args) {
      calls.push({ method: 'fulfillRequest', args });
      return serviceOverrides.fulfillRequest
        ? serviceOverrides.fulfillRequest(...args)
        : { id: REQUEST_1, status: 'fulfilled', fulfilledResourceId: RESOURCE_1 };
    },
  };

  const app = express();
  app.use(express.json());
  app.use(requestIdMiddleware);
  app.use((req, _res, next) => {
    const raw = req.get('x-test-user');
    if (raw) {
      req.user = JSON.parse(raw);
    }
    next();
  });
  app.use(
    '/api/v1/requests',
    createRequestRouter(createRequestController(controlledService), {
      authMiddleware: (_req, _res, next) => next(),
    })
  );
  app.use(errorHandler);

  return { app, calls };
}

describe('Module 5 — Request Center HTTP Route Integration Tests', () => {
  it('mounts /api/v1/requests on real app.js, fails closed without a JWT, and leaves unrelated routes alone', async () => {
    await withHttpServer(realApp, async (baseUrl) => {
      const health = await requestHttp(baseUrl, '/health');
      assert.equal(health.status, 200);
      assert.equal(health.json.success, true);
      assert.equal(health.json.data.status, 'ok');

      for (const [method, path, body] of [
        ['GET', '/api/v1/requests'],
        ['POST', '/api/v1/requests', { courseId: COURSE_A, title: 'Exam', wantedType: 'exam' }],
        ['GET', `/api/v1/requests/${REQUEST_1}`],
        ['PATCH', `/api/v1/requests/${REQUEST_1}`, { title: 'Updated' }],
        ['POST', `/api/v1/requests/${REQUEST_1}/vote`, {}],
        ['DELETE', `/api/v1/requests/${REQUEST_1}/vote`],
      ]) {
        const res = await requestHttp(baseUrl, path, { method, body });
        assert.equal(res.status, 401, `${method} ${path} should fail closed with 401`);
        assert.deepEqual(res.json, {
          success: false,
          error: { code: 'MISSING_ACCESS_TOKEN', message: 'Access token is required' },
        });
      }

      const unrelatedOutsideV1 = await requestHttp(baseUrl, '/nonexistent-endpoint');
      assert.equal(unrelatedOutsideV1.status, 404);
    });
  });

  it('enforces universityScopeMiddleware fail-closed checks and rejects client-supplied universityId with 400', async () => {
    const { app, calls } = createHttpTestApp();
    const studentAuth = JSON.stringify({ userId: USER_1, role: 'student', universityId: UNIV_A });
    const missingScopeAuth = JSON.stringify({ userId: USER_1, role: 'student' });

    await withHttpServer(app, async (baseUrl) => {
      // Missing req.user -> 401
      const unauth = await requestHttp(baseUrl, '/api/v1/requests');
      assert.equal(unauth.status, 401);
      assert.equal(unauth.json.error.code, 'UNAUTHENTICATED');

      // Client-supplied universityId without req.user still fails closed with 401
      const unauthSpoof = await requestHttp(baseUrl, `/api/v1/requests?universityId=${UNIV_B}`);
      assert.equal(unauthSpoof.status, 401);
      assert.equal(unauthSpoof.json.error.code, 'UNAUTHENTICATED');

      // Missing req.user.universityId -> 403 UNIVERSITY_SCOPE_REQUIRED
      const noScope = await requestHttp(baseUrl, '/api/v1/requests', {
        authHeader: missingScopeAuth,
      });
      assert.equal(noScope.status, 403);
      assert.equal(noScope.json.error.code, 'UNIVERSITY_SCOPE_REQUIRED');

      // Authenticated client-supplied universityId in body or query -> 400 VALIDATION_ERROR
      for (const [method, path, body] of [
        ['GET', `/api/v1/requests?universityId=${UNIV_B}`],
        ['POST', '/api/v1/requests', { courseId: COURSE_A, title: 'Exam', wantedType: 'exam', universityId: UNIV_B }],
        ['GET', `/api/v1/requests/${REQUEST_1}?universityId=${UNIV_B}`],
        ['PATCH', `/api/v1/requests/${REQUEST_1}`, { title: 'Updated', universityId: UNIV_B }],
        ['POST', `/api/v1/requests/${REQUEST_1}/vote`, { universityId: UNIV_B }],
        ['DELETE', `/api/v1/requests/${REQUEST_1}/vote?universityId=${UNIV_B}`],
      ]) {
        const res = await requestHttp(baseUrl, path, {
          method,
          body,
          authHeader: studentAuth,
        });
        assert.equal(res.status, 400, `${method} ${path} should reject universityId`);
        assert.deepEqual(res.json, {
          success: false,
          error: {
            code: 'VALIDATION_ERROR',
            message: 'Validation failed at universityId: universityId is not allowed in request input',
          },
        });
      }

      assert.equal(calls.length, 0);
    });
  });

  it('rejects invalid request payloads, params, and query filters before reaching the service', async () => {
    const { app, calls } = createHttpTestApp();
    const studentAuth = JSON.stringify({ userId: USER_1, role: 'student', universityId: UNIV_A });

    await withHttpServer(app, async (baseUrl) => {
      const invalidRequests = [
        ['POST', '/api/v1/requests', {}],
        ['POST', '/api/v1/requests', { courseId: 'bad-id', title: 'Exam', wantedType: 'exam' }],
        ['POST', '/api/v1/requests', { courseId: COURSE_A, title: 'Exam', wantedType: 'video' }],
        ['POST', '/api/v1/requests', { courseId: COURSE_A, title: 'Exam', wantedType: 'exam', requesterId: USER_2 }],
        ['POST', '/api/v1/requests', { courseId: COURSE_A, title: 'Exam', wantedType: 'exam', unknown: true }],
        ['GET', '/api/v1/requests?page=0'],
        ['GET', '/api/v1/requests?limit=101'],
        ['GET', '/api/v1/requests?courseId=invalid'],
        ['GET', '/api/v1/requests?status=pending'],
        ['GET', '/api/v1/requests?wantedType=video'],
        ['GET', '/api/v1/requests?sortBy=title'],
        ['GET', '/api/v1/requests?unknown=1'],
        ['GET', '/api/v1/requests/not-an-object-id'],
        ['PATCH', '/api/v1/requests/not-an-object-id', { title: 'Updated' }],
        ['PATCH', `/api/v1/requests/${REQUEST_1}`, {}],
        ['PATCH', `/api/v1/requests/${REQUEST_1}`, { status: 'closed' }],
        ['PATCH', `/api/v1/requests/${REQUEST_1}`, { title: '   ' }],
        ['POST', '/api/v1/requests/not-an-object-id/vote', {}],
        ['DELETE', '/api/v1/requests/not-an-object-id/vote'],
      ];

      for (const [method, path, body] of invalidRequests) {
        const res = await requestHttp(baseUrl, path, {
          method,
          body,
          authHeader: studentAuth,
        });
        assert.equal(res.status, 400, `Expected 400 for ${method} ${path}`);
        assert.equal(res.json.success, false);
        assert.equal(res.json.error.code, 'VALIDATION_ERROR');
      }

      assert.equal(calls.length, 0);
    });
  });

  it('routes all six valid HTTP endpoints through validation, controller, and service with expected envelopes and status codes', async () => {
    const { app, calls } = createHttpTestApp();
    const studentAuth = JSON.stringify({ userId: USER_1, role: 'student', universityId: UNIV_A });

    await withHttpServer(app, async (baseUrl) => {
      const created = await requestHttp(baseUrl, '/api/v1/requests', {
        method: 'POST',
        body: { courseId: COURSE_A, title: '  2024 Final Exam  ', wantedType: 'exam' },
        authHeader: studentAuth,
      });
      assert.equal(created.status, 201);
      assert.equal(created.json.success, true);
      assert.equal(created.json.data.title, '2024 Final Exam');
      assert.equal('meta' in created.json, false);

      const listed = await requestHttp(baseUrl, '/api/v1/requests?page=2&limit=5&status=open', {
        authHeader: studentAuth,
      });
      assert.equal(listed.status, 200);
      assert.equal(listed.json.success, true);
      assert.equal(Array.isArray(listed.json.data), true);
      assert.deepEqual(listed.json.meta, { page: 2, limit: 5, total: 1, totalPages: 1 });

      const fetched = await requestHttp(baseUrl, `/api/v1/requests/${REQUEST_1}`, {
        authHeader: studentAuth,
      });
      assert.equal(fetched.status, 200);
      assert.equal(fetched.json.success, true);
      assert.equal(fetched.json.data._id, REQUEST_1);
      assert.equal('meta' in fetched.json, false);

      const updated = await requestHttp(baseUrl, `/api/v1/requests/${REQUEST_1}`, {
        method: 'PATCH',
        body: { title: '  Updated Title  ' },
        authHeader: studentAuth,
      });
      assert.equal(updated.status, 200);
      assert.equal(updated.json.success, true);
      assert.equal(updated.json.data.title, 'Updated Title');
      assert.equal('meta' in updated.json, false);

      const voted = await requestHttp(baseUrl, `/api/v1/requests/${REQUEST_1}/vote`, {
        method: 'POST',
        body: {},
        authHeader: studentAuth,
      });
      assert.equal(voted.status, 201);
      assert.deepEqual(voted.json, {
        success: true,
        data: { requestId: REQUEST_1, voteCount: 4 },
      });

      const unvoted = await requestHttp(baseUrl, `/api/v1/requests/${REQUEST_1}/vote`, {
        method: 'DELETE',
        authHeader: studentAuth,
      });
      assert.equal(unvoted.status, 200);
      assert.deepEqual(unvoted.json, {
        success: true,
        data: { requestId: REQUEST_1, voteCount: 3 },
      });

      assert.deepEqual(
        calls.map((c) => c.method),
        [
          'createRequest',
          'listRequests',
          'getRequestById',
          'updateRequest',
          'voteRequest',
          'unvoteRequest',
        ]
      );
      assert.deepEqual(calls[0].args, [
        { courseId: COURSE_A, title: '2024 Final Exam', description: '', wantedType: 'exam' },
        { userId: USER_1, universityId: UNIV_A },
      ]);
      assert.deepEqual(calls[1].args, [
        { page: 2, limit: 5, status: 'open', sortBy: 'voteCount', order: 'desc' },
        UNIV_A,
      ]);
      assert.deepEqual(calls[2].args, [REQUEST_1, UNIV_A]);
      assert.deepEqual(calls[3].args, [
        REQUEST_1,
        { title: 'Updated Title' },
        { userId: USER_1, universityId: UNIV_A },
      ]);
      assert.deepEqual(calls[4].args, [REQUEST_1, { userId: USER_1, universityId: UNIV_A }]);
      assert.deepEqual(calls[5].args, [REQUEST_1, { userId: USER_1, universityId: UNIV_A }]);
    });
  });

  it('forwards representative service errors (403, 404, 409, 503) through the real errorHandler envelope', async () => {
    const studentAuth = JSON.stringify({ userId: USER_1, role: 'student', universityId: UNIV_A });
    const errorCases = [
      {
        method: 'PATCH',
        path: `/api/v1/requests/${REQUEST_1}`,
        body: { title: 'Updated' },
        serviceMethod: 'updateRequest',
        error: new AppError('Only the original requester can update this request', 403, 'FORBIDDEN'),
        expectedStatus: 403,
        expectedCode: 'FORBIDDEN',
      },
      {
        method: 'GET',
        path: `/api/v1/requests/${REQUEST_1}`,
        serviceMethod: 'getRequestById',
        error: new AppError('Request not found', 404, 'REQUEST_NOT_FOUND'),
        expectedStatus: 404,
        expectedCode: 'REQUEST_NOT_FOUND',
      },
      {
        method: 'POST',
        path: `/api/v1/requests/${REQUEST_1}/vote`,
        body: {},
        serviceMethod: 'voteRequest',
        error: new AppError('You have already voted for this request', 409, 'ALREADY_VOTED'),
        expectedStatus: 409,
        expectedCode: 'ALREADY_VOTED',
      },
      {
        method: 'POST',
        path: `/api/v1/requests/${REQUEST_1}/vote`,
        body: {},
        serviceMethod: 'voteRequest',
        error: new AppError(
          'Request vote transactions are not supported by the configured database topology',
          503,
          'TRANSACTIONS_UNAVAILABLE'
        ),
        expectedStatus: 503,
        expectedCode: 'TRANSACTIONS_UNAVAILABLE',
      },
    ];

    for (const tc of errorCases) {
      const { app } = createHttpTestApp({
        [tc.serviceMethod]: async () => {
          throw tc.error;
        },
      });

      await withHttpServer(app, async (baseUrl) => {
        const res = await requestHttp(baseUrl, tc.path, {
          method: tc.method,
          body: tc.body,
          authHeader: studentAuth,
        });
        assert.equal(res.status, tc.expectedStatus);
        assert.deepEqual(res.json, {
          success: false,
          error: {
            code: tc.expectedCode,
            message: tc.error.message,
          },
        });
      });
    }
  });
});

describe('Module 5 — Request Center Similar Requests (Stage 3A Tests)', () => {
  it('service matches title and description case-insensitively, escapes regex characters, scopes university, and filters statuses/optional params', async () => {
    const COURSE_B = '675f00000000000000000022';
    const { service } = createServiceHarness({
      requests: [
        {
          _id: REQUEST_1,
          universityId: UNIV_A,
          courseId: COURSE_A,
          requesterId: USER_1,
          title: 'C++ Midterm Exam',
          description: 'Need past paper',
          wantedType: 'exam',
          status: 'open',
          voteCount: 4,
          isRemoved: false,
          createdAt: new Date('2026-12-01T00:00:00.000Z'),
        },
        {
          _id: '675f00000000000000000302',
          universityId: UNIV_A,
          courseId: COURSE_A,
          requesterId: USER_2,
          title: 'Past Paper',
          description: 'Includes c++ (2024) solutions',
          wantedType: 'notes',
          status: 'fulfilled',
          voteCount: 4,
          isRemoved: false,
          createdAt: new Date('2026-12-05T00:00:00.000Z'),
        },
        {
          _id: '675f00000000000000000303',
          universityId: UNIV_A,
          courseId: COURSE_A,
          requesterId: USER_1,
          title: 'C++ Closed',
          description: 'Expired',
          wantedType: 'exam',
          status: 'closed',
          voteCount: 99,
          isRemoved: false,
          createdAt: new Date('2026-12-06T00:00:00.000Z'),
        },
        {
          _id: '675f00000000000000000304',
          universityId: UNIV_A,
          courseId: COURSE_A,
          requesterId: USER_1,
          title: 'C++ Removed',
          description: 'Removed',
          wantedType: 'exam',
          status: 'open',
          voteCount: 99,
          isRemoved: true,
          createdAt: new Date('2026-12-07T00:00:00.000Z'),
        },
        {
          _id: '675f00000000000000000305',
          universityId: UNIV_B,
          courseId: COURSE_A,
          requesterId: USER_2,
          title: 'C++ Other University',
          description: 'Other university',
          wantedType: 'exam',
          status: 'open',
          voteCount: 99,
          isRemoved: false,
          createdAt: new Date('2026-12-08T00:00:00.000Z'),
        },
        {
          _id: '675f00000000000000000306',
          universityId: UNIV_A,
          courseId: COURSE_B,
          requesterId: USER_1,
          title: 'C++ Other Course',
          description: 'Different course',
          wantedType: 'exam',
          status: 'open',
          voteCount: 10,
          isRemoved: false,
          createdAt: new Date('2026-12-09T00:00:00.000Z'),
        },
      ],
    });

    // Unfiltered search for literal "c++" (special regex '+' characters must be escaped)
    const allMatches = await service.findSimilarRequests(
      { q: 'c++' },
      { userId: USER_1, universityId: UNIV_A }
    );
    assert.deepEqual(
      allMatches.similarRequests.map((r) => r._id),
      ['675f00000000000000000306', '675f00000000000000000302', REQUEST_1]
    );
    assert.deepEqual(allMatches.existingResources, []);

    // Literal regex metacharacters "(2024)" match only the description containing "(2024)"
    const parenMatch = await service.findSimilarRequests(
      { q: '(2024)' },
      { userId: USER_1, universityId: UNIV_A }
    );
    assert.deepEqual(
      parenMatch.similarRequests.map((r) => r._id),
      ['675f00000000000000000302']
    );

    // Optional courseId & wantedType filters
    const filtered = await service.findSimilarRequests(
      { q: 'c++', courseId: COURSE_A, wantedType: 'exam' },
      { userId: USER_1, universityId: UNIV_A }
    );
    assert.deepEqual(
      filtered.similarRequests.map((r) => r._id),
      [REQUEST_1]
    );
  });

  it('service limits similarRequests and existingResources to 5, sorts deterministically, maps video_link -> video, and propagates adapter errors', async () => {
    const manyRequests = Array.from({ length: 7 }, (_, i) => ({
      _id: `675f0000000000000000031${i}`,
      universityId: UNIV_A,
      courseId: COURSE_A,
      requesterId: USER_1,
      title: `Algorithms Lecture ${i}`,
      description: 'Notes',
      wantedType: 'video_link',
      status: i % 2 === 0 ? 'open' : 'fulfilled',
      voteCount: i < 3 ? 10 : i,
      isRemoved: false,
      createdAt: new Date(`2026-12-0${i + 1}T00:00:00.000Z`),
    }));

    const adapterCalls = [];
    const manyResources = Array.from({ length: 7 }, (_, i) => ({
      _id: `675f0000000000000000041${i}`,
      title: `Algorithms Video ${i}`,
      type: 'video',
      status: 'approved',
    }));

    const { service } = createServiceHarness({
      requests: manyRequests,
      findApprovedResources: async (params) => {
        adapterCalls.push(params);
        return manyResources;
      },
    });

    const result = await service.findSimilarRequests(
      { q: '  algorithms  ', courseId: COURSE_A, wantedType: 'video_link' },
      { userId: USER_1, role: 'student', universityId: UNIV_A }
    );

    assert.equal(result.similarRequests.length, 5);
    assert.deepEqual(
      result.similarRequests.map((r) => r._id),
      [
        '675f00000000000000000312', // voteCount 10, Dec 3
        '675f00000000000000000311', // voteCount 10, Dec 2
        '675f00000000000000000310', // voteCount 10, Dec 1
        '675f00000000000000000316', // voteCount 6
        '675f00000000000000000315', // voteCount 5
      ]
    );
    assert.equal(result.existingResources.length, 5);
    assert.equal(adapterCalls.length, 1);
    assert.deepEqual(adapterCalls[0], {
      universityId: UNIV_A,
      q: 'algorithms',
      courseId: COURSE_A,
      type: 'video',
      limit: 5,
      sort: { createdAt: -1 },
      actor: { userId: USER_1, role: 'student', universityId: UNIV_A },
    });

    // Propagates adapter errors
    const adapterErr = new AppError('Library unavailable', 503, 'DATABASE_UNAVAILABLE');
    const failing = createServiceHarness({
      findApprovedResources: async () => {
        throw adapterErr;
      },
    });
    await assert.rejects(
      () =>
        failing.service.findSimilarRequests(
          { q: 'algorithms' },
          { userId: USER_1, universityId: UNIV_A }
        ),
      (err) => err === adapterErr
    );
  });

  it('controller checkSimilar delegates validated query and trusted userContext, returns 200 without meta, and forwards errors', async () => {
    const similarResult = {
      similarRequests: [{ _id: REQUEST_1, title: 'Exam' }],
      existingResources: [{ _id: RESOURCE_1, title: 'Exam PDF' }],
    };
    const { controller, calls } = createControllerHarness({
      findSimilarRequests: async () => similarResult,
    });
    const validatedQuery = { q: 'exam', courseId: COURSE_A, wantedType: 'exam' };
    const { req, res, resState, next, nextCalls } = createExpressMocks({
      validated: { query: validatedQuery },
      query: { ...validatedQuery, universityId: UNIV_B },
    });

    await controller.checkSimilar(req, res, next);

    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0], {
      method: 'findSimilarRequests',
      args: [validatedQuery, { userId: USER_1, role: 'student', universityId: UNIV_A }],
    });
    assert.equal(resState.statusCode, 200);
    assert.deepEqual(resState.body, { success: true, data: similarResult });
    assert.equal('meta' in resState.body, false);
    assert.equal(nextCalls.length, 0);

    const err = new AppError('Search failed', 503, 'DATABASE_UNAVAILABLE');
    const failing = createControllerHarness({
      findSimilarRequests: async () => {
        throw err;
      },
    });
    const failMocks = createExpressMocks({ validated: { query: validatedQuery } });
    await failing.controller.checkSimilar(failMocks.req, failMocks.res, failMocks.next);
    assert.equal(failMocks.resState.statusCode, null);
    assert.equal(failMocks.nextCalls[0], err);
  });

  it('HTTP GET /api/v1/requests/similar routes before /:id, validates query/auth/universityId, and returns 200 envelope', async () => {
    const { app, calls } = createHttpTestApp();
    const studentAuth = JSON.stringify({ userId: USER_1, role: 'student', universityId: UNIV_A });

    await withHttpServer(app, async (baseUrl) => {
      // Unauthenticated -> 401
      const unauth = await requestHttp(baseUrl, '/api/v1/requests/similar?q=exam');
      assert.equal(unauth.status, 401);
      assert.equal(unauth.json.error.code, 'UNAUTHENTICATED');

      // Client-supplied universityId -> 400
      const spoofed = await requestHttp(
        baseUrl,
        `/api/v1/requests/similar?q=exam&universityId=${UNIV_B}`,
        { authHeader: studentAuth }
      );
      assert.equal(spoofed.status, 400);
      assert.equal(spoofed.json.error.code, 'VALIDATION_ERROR');

      // Validation errors -> 400 (must not reach service or /:id)
      for (const badPath of [
        '/api/v1/requests/similar',
        '/api/v1/requests/similar?q=',
        '/api/v1/requests/similar?q=%20%20%20',
        '/api/v1/requests/similar?q=exam&courseId=invalid',
        '/api/v1/requests/similar?q=exam&wantedType=video',
      ]) {
        const bad = await requestHttp(baseUrl, badPath, { authHeader: studentAuth });
        assert.equal(bad.status, 400, `Expected 400 for ${badPath}`);
        assert.equal(bad.json.error.code, 'VALIDATION_ERROR');
      }
      assert.equal(calls.length, 0);

      // Valid request -> 200, hits findSimilarRequests (not getRequestById)
      const ok = await requestHttp(
        baseUrl,
        `/api/v1/requests/similar?q=%20%20exam%20%20&courseId=${COURSE_A}&wantedType=exam`,
        { authHeader: studentAuth }
      );
      assert.equal(ok.status, 200);
      assert.deepEqual(ok.json, {
        success: true,
        data: {
          similarRequests: [{ _id: REQUEST_1, title: '2024 Final Exam', status: 'open', voteCount: 3 }],
          existingResources: [{ _id: RESOURCE_1, title: '2024 Final Exam PDF', status: 'approved' }],
        },
      });
      assert.equal('meta' in ok.json, false);
      assert.equal(calls.length, 1);
      assert.deepEqual(calls[0], {
        method: 'findSimilarRequests',
        args: [
          { q: 'exam', courseId: COURSE_A, wantedType: 'exam' },
          { userId: USER_1, role: 'student', universityId: UNIV_A },
        ],
      });
    });
  });
});

describe('Module 5 — Request Center Fulfillment (Stage 3B Tests)', () => {
  const MOD_USER = '675f00000000000000000105';
  const RESOURCE_2 = '675f00000000000000000202';

  it('fulfills an open request with an approved same-university same-course resource and notifies deduplicated requester + all voters', async () => {
    const notifications = [];
    const lookupCalls = [];
    const { service, RequestModel } = createServiceHarness({
      requests: [
        {
          _id: REQUEST_1,
          universityId: UNIV_A,
          courseId: COURSE_A,
          requesterId: USER_1,
          title: '2024 Final Exam',
          wantedType: 'exam',
          status: 'open',
          voteCount: 3,
          fulfilledResourceId: null,
          isRemoved: false,
        },
      ],
      votes: [
        { requestId: REQUEST_1, userId: USER_1 }, // requester also voted -> must be deduplicated
        { requestId: REQUEST_1, userId: USER_2 },
        { requestId: REQUEST_1, userId: '675f00000000000000000103' },
      ],
      findResourceById: async (args) => {
        lookupCalls.push(args);
        return {
          id: RESOURCE_1,
          universityId: UNIV_A,
          courseId: COURSE_A,
          status: 'approved',
        };
      },
      notifyFulfilled: async (payload) => {
        notifications.push(payload);
      },
    });

    const result = await service.fulfillRequest(
      REQUEST_1,
      { resourceId: RESOURCE_1 },
      { userId: MOD_USER, role: 'moderator', universityId: UNIV_A }
    );

    assert.deepEqual(result, {
      id: REQUEST_1,
      status: 'fulfilled',
      fulfilledResourceId: RESOURCE_1,
    });
    assert.equal(RequestModel.store[0].status, 'fulfilled');
    assert.equal(RequestModel.store[0].fulfilledResourceId, RESOURCE_1);
    assert.deepEqual(lookupCalls, [
      {
        resourceId: RESOURCE_1,
        actor: { userId: MOD_USER, role: 'moderator', universityId: UNIV_A },
      },
    ]);
    assert.equal(notifications.length, 1);
    assert.deepEqual(notifications[0], {
      type: 'request_fulfilled',
      universityId: UNIV_A,
      requestId: REQUEST_1,
      resourceId: RESOURCE_1,
      requesterId: USER_1,
      recipientIds: [USER_1, USER_2, '675f00000000000000000103'],
    });
  });

  it('enforces idempotency, conflict rules, closed request rejection, and concurrent fulfillment safety', async () => {
    const notifications = [];
    const { service, RequestModel } = createServiceHarness({
      requests: [
        {
          _id: REQUEST_1,
          universityId: UNIV_A,
          courseId: COURSE_A,
          requesterId: USER_1,
          title: 'Open Request',
          wantedType: 'exam',
          status: 'open',
          fulfilledResourceId: null,
          isRemoved: false,
        },
        {
          _id: '675f00000000000000000302',
          universityId: UNIV_A,
          courseId: COURSE_A,
          requesterId: USER_1,
          title: 'Closed Request',
          wantedType: 'exam',
          status: 'closed',
          fulfilledResourceId: null,
          isRemoved: false,
        },
      ],
      findResourceById: async ({ resourceId }) => ({
        id: resourceId,
        universityId: UNIV_A,
        courseId: COURSE_A,
        status: 'approved',
      }),
      notifyFulfilled: async (payload) => {
        notifications.push(payload);
      },
    });

    // First fulfillment succeeds and notifies
    const first = await service.fulfillRequest(
      REQUEST_1,
      { resourceId: RESOURCE_1 },
      { userId: MOD_USER, role: 'admin', universityId: UNIV_A }
    );
    assert.equal(first.status, 'fulfilled');
    assert.equal(notifications.length, 1);

    // Repeat with same resourceId -> idempotent success, no duplicate notification
    const repeat = await service.fulfillRequest(
      REQUEST_1,
      { resourceId: RESOURCE_1.toUpperCase() },
      { userId: MOD_USER, role: 'admin', universityId: UNIV_A }
    );
    assert.deepEqual(repeat, {
      id: REQUEST_1,
      status: 'fulfilled',
      fulfilledResourceId: RESOURCE_1,
    });
    assert.equal(notifications.length, 1);

    // Repeat with different resourceId -> 409 conflict
    await assert.rejects(
      () =>
        service.fulfillRequest(
          REQUEST_1,
          { resourceId: RESOURCE_2 },
          { userId: MOD_USER, role: 'admin', universityId: UNIV_A }
        ),
      (err) => err.statusCode === 409 && err.code === 'REQUEST_ALREADY_FULFILLED'
    );

    // Closed request -> 409 REQUEST_ALREADY_CLOSED
    await assert.rejects(
      () =>
        service.fulfillRequest(
          '675f00000000000000000302',
          { resourceId: RESOURCE_1 },
          { userId: MOD_USER, role: 'admin', universityId: UNIV_A }
        ),
      (err) => err.statusCode === 409 && err.code === 'REQUEST_ALREADY_CLOSED'
    );

    // Concurrent race: another moderator fulfills with RESOURCE_1 before atomic update executes
    RequestModel.store[0].status = 'open';
    RequestModel.store[0].fulfilledResourceId = null;
    const baseFindOneAndUpdate = RequestModel.findOneAndUpdate;
    RequestModel.findOneAndUpdate = async (...args) => {
      RequestModel.store[0].status = 'fulfilled';
      RequestModel.store[0].fulfilledResourceId = RESOURCE_1;
      return baseFindOneAndUpdate.apply(RequestModel, args);
    };
    await assert.rejects(
      () =>
        service.fulfillRequest(
          REQUEST_1,
          { resourceId: RESOURCE_2 },
          { userId: MOD_USER, role: 'moderator', universityId: UNIV_A }
        ),
      (err) => err.statusCode === 409 && err.code === 'REQUEST_ALREADY_FULFILLED'
    );
    assert.equal(RequestModel.store[0].fulfilledResourceId, RESOURCE_1);
  });

  it('rejects missing/removed requests, missing/cross-university/unapproved/mismatched-course resources, invalid context, and missing Library adapter', async () => {
    const COURSE_B = '675f00000000000000000022';
    const baseRequests = [
      {
        _id: REQUEST_1,
        universityId: UNIV_A,
        courseId: COURSE_A,
        requesterId: USER_1,
        title: 'Open',
        wantedType: 'exam',
        status: 'open',
        isRemoved: false,
      },
      {
        _id: '675f00000000000000000302',
        universityId: UNIV_A,
        courseId: COURSE_A,
        requesterId: USER_1,
        title: 'Removed',
        wantedType: 'exam',
        status: 'open',
        isRemoved: true,
      },
    ];

    // Missing Library adapter -> 503 SERVICE_UNAVAILABLE
    const noLib = createServiceHarness({ requests: baseRequests });
    await assert.rejects(
      () =>
        noLib.service.fulfillRequest(
          REQUEST_1,
          { resourceId: RESOURCE_1 },
          { userId: MOD_USER, role: 'moderator', universityId: UNIV_A }
        ),
      (err) => err.statusCode === 503 && err.code === 'SERVICE_UNAVAILABLE'
    );

    const resourceMap = {
      [RESOURCE_1]: { id: RESOURCE_1, universityId: UNIV_B, courseId: COURSE_A, status: 'approved' },
      [RESOURCE_2]: { id: RESOURCE_2, universityId: UNIV_A, courseId: COURSE_A, status: 'pending' },
      '675f00000000000000000203': {
        id: '675f00000000000000000203',
        universityId: UNIV_A,
        courseId: COURSE_B,
        status: 'approved',
      },
    };
    const { service } = createServiceHarness({
      requests: baseRequests,
      findResourceById: async ({ resourceId }) => resourceMap[resourceId] || null,
    });

    // Context & role checks
    await assert.rejects(
      () => service.fulfillRequest(REQUEST_1, { resourceId: RESOURCE_1 }, { universityId: UNIV_A }),
      (err) => err.statusCode === 401 && err.code === 'UNAUTHENTICATED'
    );
    await assert.rejects(
      () => service.fulfillRequest(REQUEST_1, { resourceId: RESOURCE_1 }, { userId: MOD_USER }),
      (err) => err.statusCode === 403 && err.code === 'UNIVERSITY_SCOPE_REQUIRED'
    );
    await assert.rejects(
      () =>
        service.fulfillRequest(
          REQUEST_1,
          { resourceId: RESOURCE_1 },
          { userId: USER_1, role: 'student', universityId: UNIV_A }
        ),
      (err) => err.statusCode === 403 && err.code === 'FORBIDDEN'
    );

    // Missing / removed request -> 404 REQUEST_NOT_FOUND
    for (const badReqId of ['675f00000000000000000999', '675f00000000000000000302']) {
      await assert.rejects(
        () =>
          service.fulfillRequest(
            badReqId,
            { resourceId: RESOURCE_1 },
            { userId: MOD_USER, role: 'moderator', universityId: UNIV_A }
          ),
        (err) => err.statusCode === 404 && err.code === 'REQUEST_NOT_FOUND'
      );
    }

    // Missing or cross-university resource -> 404 RESOURCE_NOT_FOUND
    for (const badResId of ['675f00000000000000000299', RESOURCE_1]) {
      await assert.rejects(
        () =>
          service.fulfillRequest(
            REQUEST_1,
            { resourceId: badResId },
            { userId: MOD_USER, role: 'moderator', universityId: UNIV_A }
          ),
        (err) => err.statusCode === 404 && err.code === 'RESOURCE_NOT_FOUND'
      );
    }

    // Unapproved resource -> 409 RESOURCE_NOT_APPROVED
    await assert.rejects(
      () =>
        service.fulfillRequest(
          REQUEST_1,
          { resourceId: RESOURCE_2 },
          { userId: MOD_USER, role: 'moderator', universityId: UNIV_A }
        ),
      (err) => err.statusCode === 409 && err.code === 'RESOURCE_NOT_APPROVED'
    );

    // Course mismatch -> 400 COURSE_MISMATCH
    await assert.rejects(
      () =>
        service.fulfillRequest(
          REQUEST_1,
          { resourceId: '675f00000000000000000203' },
          { userId: MOD_USER, role: 'moderator', universityId: UNIV_A }
        ),
      (err) => err.statusCode === 400 && err.code === 'COURSE_MISMATCH'
    );
  });

  it('does not roll back fulfillment when notification adapter fails or is absent, and logs observability events', async () => {
    const logged = [];
    const origWarn = console.warn;
    const origError = console.error;
    console.warn = (msg) => logged.push({ level: 'warn', msg: JSON.parse(msg) });
    console.error = (msg) => logged.push({ level: 'error', msg: JSON.parse(msg) });

    try {
      const noNotify = createServiceHarness({
        requests: [
          {
            _id: REQUEST_1,
            universityId: UNIV_A,
            courseId: COURSE_A,
            requesterId: USER_1,
            title: 'Open',
            wantedType: 'exam',
            status: 'open',
            isRemoved: false,
          },
        ],
        findResourceById: async () => ({
          id: RESOURCE_1,
          universityId: UNIV_A,
          courseId: COURSE_A,
          status: 'approved',
        }),
      });

      const res1 = await noNotify.service.fulfillRequest(
        REQUEST_1,
        { resourceId: RESOURCE_1 },
        { userId: MOD_USER, role: 'moderator', universityId: UNIV_A }
      );
      assert.equal(res1.status, 'fulfilled');
      assert.equal(noNotify.RequestModel.store[0].status, 'fulfilled');
      assert.ok(logged.some((entry) => entry.level === 'warn'));

      const failingNotify = createServiceHarness({
        requests: [
          {
            _id: REQUEST_1,
            universityId: UNIV_A,
            courseId: COURSE_A,
            requesterId: USER_1,
            title: 'Open',
            wantedType: 'exam',
            status: 'open',
            isRemoved: false,
          },
        ],
        findResourceById: async () => ({
          id: RESOURCE_1,
          universityId: UNIV_A,
          courseId: COURSE_A,
          status: 'approved',
        }),
        notifyFulfilled: async () => {
          throw new Error('Notification store down');
        },
      });

      const res2 = await failingNotify.service.fulfillRequest(
        REQUEST_1,
        { resourceId: RESOURCE_1 },
        { userId: MOD_USER, role: 'admin', universityId: UNIV_A }
      );
      assert.equal(res2.status, 'fulfilled');
      assert.equal(failingNotify.RequestModel.store[0].status, 'fulfilled');
      assert.ok(logged.some((entry) => entry.level === 'error'));
    } finally {
      console.warn = origWarn;
      console.error = origError;
    }
  });

  it('controller fulfillRequest delegates validated id/body and trusted actor context, returns 200 without meta, and forwards errors', async () => {
    const fulfilledDoc = {
      id: REQUEST_1,
      status: 'fulfilled',
      fulfilledResourceId: RESOURCE_1,
    };
    const { controller, calls } = createControllerHarness({
      fulfillRequest: async () => fulfilledDoc,
    });
    const { req, res, resState, next, nextCalls } = createExpressMocks({
      user: { userId: MOD_USER, role: 'moderator', universityId: UNIV_A },
      validated: { params: { id: REQUEST_1 }, body: { resourceId: RESOURCE_1 } },
      body: { resourceId: RESOURCE_1, universityId: UNIV_B, userId: USER_2 },
    });

    await controller.fulfillRequest(req, res, next);

    assert.equal(calls.length, 1);
    assert.deepEqual(calls[0], {
      method: 'fulfillRequest',
      args: [
        REQUEST_1,
        { resourceId: RESOURCE_1 },
        { userId: MOD_USER, role: 'moderator', universityId: UNIV_A },
      ],
    });
    assert.equal(resState.statusCode, 200);
    assert.deepEqual(resState.body, { success: true, data: fulfilledDoc });
    assert.equal('meta' in resState.body, false);
    assert.equal(nextCalls.length, 0);

    const err = new AppError('Resource not approved', 409, 'RESOURCE_NOT_APPROVED');
    const failing = createControllerHarness({
      fulfillRequest: async () => {
        throw err;
      },
    });
    const failMocks = createExpressMocks({
      user: { userId: MOD_USER, role: 'moderator', universityId: UNIV_A },
      validated: { params: { id: REQUEST_1 }, body: { resourceId: RESOURCE_1 } },
    });
    await failing.controller.fulfillRequest(failMocks.req, failMocks.res, failMocks.next);
    assert.equal(failMocks.resState.statusCode, null);
    assert.equal(failMocks.nextCalls[0], err);
  });

  it('HTTP POST /api/v1/requests/:id/fulfill enforces auth, role, strict validation, and returns 200 envelope', async () => {
    const { app, calls } = createHttpTestApp();
    const studentAuth = JSON.stringify({ userId: USER_1, role: 'student', universityId: UNIV_A });
    const modAuth = JSON.stringify({ userId: MOD_USER, role: 'moderator', universityId: UNIV_A });
    const adminAuth = JSON.stringify({ userId: MOD_USER, role: 'admin', universityId: UNIV_A });

    await withHttpServer(app, async (baseUrl) => {
      const unauth = await requestHttp(baseUrl, `/api/v1/requests/${REQUEST_1}/fulfill`, {
        method: 'POST',
        body: { resourceId: RESOURCE_1 },
      });
      assert.equal(unauth.status, 401);
      assert.equal(unauth.json.error.code, 'UNAUTHENTICATED');

      const studentForbidden = await requestHttp(
        baseUrl,
        `/api/v1/requests/${REQUEST_1}/fulfill`,
        {
          method: 'POST',
          body: { resourceId: RESOURCE_1 },
          authHeader: studentAuth,
        }
      );
      assert.equal(studentForbidden.status, 403);
      assert.equal(studentForbidden.json.error.code, 'FORBIDDEN');

      const spoofed = await requestHttp(baseUrl, `/api/v1/requests/${REQUEST_1}/fulfill`, {
        method: 'POST',
        body: { resourceId: RESOURCE_1, universityId: UNIV_B },
        authHeader: modAuth,
      });
      assert.equal(spoofed.status, 400);
      assert.equal(spoofed.json.error.code, 'VALIDATION_ERROR');

      const invalidBody = await requestHttp(baseUrl, `/api/v1/requests/${REQUEST_1}/fulfill`, {
        method: 'POST',
        body: { resourceId: 'bad-id' },
        authHeader: modAuth,
      });
      assert.equal(invalidBody.status, 400);
      assert.equal(invalidBody.json.error.code, 'VALIDATION_ERROR');

      assert.equal(calls.length, 0);

      for (const [authHeader, expectedRole] of [
        [modAuth, 'moderator'],
        [adminAuth, 'admin'],
      ]) {
        const ok = await requestHttp(baseUrl, `/api/v1/requests/${REQUEST_1}/fulfill`, {
          method: 'POST',
          body: { resourceId: RESOURCE_1 },
          authHeader,
        });
        assert.equal(ok.status, 200);
        assert.deepEqual(ok.json, {
          success: true,
          data: { id: REQUEST_1, status: 'fulfilled', fulfilledResourceId: RESOURCE_1 },
        });
        assert.equal('meta' in ok.json, false);
        assert.deepEqual(calls[calls.length - 1], {
          method: 'fulfillRequest',
          args: [
            REQUEST_1,
            { resourceId: RESOURCE_1 },
            { userId: MOD_USER, role: expectedRole, universityId: UNIV_A },
          ],
        });
      }
    });
  });

  it('F-01: keeps fulfillment successful and logs error when RequestVote.find fails post-transition', async () => {
    const logged = [];
    const origError = console.error;
    console.error = (msg) => logged.push(JSON.parse(msg));

    try {
      const notifyCalls = [];
      const { service, RequestModel, RequestVoteModel } = createServiceHarness({
        requests: [
          {
            _id: REQUEST_1,
            universityId: UNIV_A,
            courseId: COURSE_A,
            requesterId: USER_1,
            title: 'Open',
            wantedType: 'exam',
            status: 'open',
            isRemoved: false,
          },
        ],
        findResourceById: async () => ({
          id: RESOURCE_1,
          universityId: UNIV_A,
          courseId: COURSE_A,
          status: 'approved',
        }),
        notifyFulfilled: async (payload) => {
          notifyCalls.push(payload);
        },
      });

      RequestVoteModel.find = async () => {
        throw new Error('RequestVote query failed');
      };

      const result = await service.fulfillRequest(
        REQUEST_1,
        { resourceId: RESOURCE_1 },
        { userId: MOD_USER, role: 'moderator', universityId: UNIV_A }
      );

      assert.deepEqual(result, {
        id: REQUEST_1,
        status: 'fulfilled',
        fulfilledResourceId: RESOURCE_1,
      });
      assert.equal(RequestModel.store[0].status, 'fulfilled');
      assert.equal(RequestModel.store[0].fulfilledResourceId, RESOURCE_1);
      assert.equal(notifyCalls.length, 0);
      assert.ok(
        logged.some(
          (entry) =>
            entry.level === 'error' &&
            entry.requestId === REQUEST_1 &&
            entry.message === 'RequestVote query failed'
        )
      );
    } finally {
      console.error = origError;
    }
  });

  it('F-02: rejects resources with missing, null, or different universityId without transitioning or notifying', async () => {
    for (const badResource of [
      { id: RESOURCE_1, courseId: COURSE_A, status: 'approved' },
      { id: RESOURCE_1, universityId: null, courseId: COURSE_A, status: 'approved' },
      { id: RESOURCE_1, universityId: UNIV_B, courseId: COURSE_A, status: 'approved' },
    ]) {
      const notifyCalls = [];
      const { service, RequestModel } = createServiceHarness({
        requests: [
          {
            _id: REQUEST_1,
            universityId: UNIV_A,
            courseId: COURSE_A,
            requesterId: USER_1,
            title: 'Open',
            wantedType: 'exam',
            status: 'open',
            fulfilledResourceId: null,
            isRemoved: false,
          },
        ],
        findResourceById: async () => badResource,
        notifyFulfilled: async (payload) => {
          notifyCalls.push(payload);
        },
      });

      await assert.rejects(
        () =>
          service.fulfillRequest(
            REQUEST_1,
            { resourceId: RESOURCE_1 },
            { userId: MOD_USER, role: 'moderator', universityId: UNIV_A }
          ),
        (err) => err.statusCode === 404 && err.code === 'RESOURCE_NOT_FOUND'
      );

      assert.equal(RequestModel.store[0].status, 'open');
      assert.equal(RequestModel.store[0].fulfilledResourceId, null);
      assert.equal(notifyCalls.length, 0);
    }
  });
});

describe('Module 5 — Request Center Library Adapter (Stage 3D Tests)', () => {
  const MOD_USER = '675f00000000000000000105';

  it('findApprovedResources delegates to libraryService.listResources with actor, maps video_link->video, filters defensively, and enforces limit', async () => {
    const listCalls = [];
    const COURSE_B = '675f00000000000000000022';
    const adapter = createLibraryAdapter({
      async listResources(args) {
        listCalls.push(args);
        return {
          items: [
            { id: '1', universityId: UNIV_A, courseId: COURSE_A, status: 'approved', type: 'video' },
            { id: '2', universityId: UNIV_A, courseId: COURSE_A, status: 'pending', type: 'video' },
            { id: '3', universityId: UNIV_B, courseId: COURSE_A, status: 'approved', type: 'video' },
            { id: '4', universityId: UNIV_A, courseId: COURSE_B, status: 'approved', type: 'video' },
            { id: '5', universityId: UNIV_A, courseId: COURSE_A, status: 'approved', type: 'video' },
            { id: '6', universityId: UNIV_A, courseId: COURSE_A, status: 'approved', type: 'video' },
            { id: '7', universityId: UNIV_A, courseId: COURSE_A, status: 'approved', type: 'video' },
            { id: '8', universityId: UNIV_A, courseId: COURSE_A, status: 'approved', type: 'video' },
            { id: '9', universityId: UNIV_A, courseId: COURSE_A, status: 'approved', type: 'video' },
          ],
          pagination: { page: 1, limit: 5, total: 9, totalPages: 2 },
        };
      },
    });

    const items = await adapter.findApprovedResources({
      universityId: UNIV_A,
      q: 'algorithms',
      courseId: COURSE_A,
      type: 'video_link',
      limit: 5,
      actor: { userId: USER_1, role: 'student', universityId: UNIV_A },
    });

    assert.equal(listCalls.length, 1);
    assert.deepEqual(listCalls[0], {
      query: { search: 'algorithms', courseId: COURSE_A, type: 'video', page: 1, limit: 5 },
      actor: { userId: USER_1, role: 'student', universityId: UNIV_A },
    });
    assert.deepEqual(
      items.map((r) => r.id),
      ['1', '5', '6', '7', '8']
    );
  });

  it('findApprovedResources handles missing service, missing listResources method, invalid actor, and propagates Library errors', async () => {
    const emptyAdapter = createLibraryAdapter(undefined);
    assert.deepEqual(
      await emptyAdapter.findApprovedResources({
        universityId: UNIV_A,
        q: 'exam',
        actor: { userId: USER_1, role: 'student', universityId: UNIV_A },
      }),
      []
    );

    const brokenAdapter = createLibraryAdapter({});
    await assert.rejects(
      () =>
        brokenAdapter.findApprovedResources({
          universityId: UNIV_A,
          q: 'exam',
          actor: { userId: USER_1, role: 'student', universityId: UNIV_A },
        }),
      (err) => err.statusCode === 503 && err.code === 'SERVICE_UNAVAILABLE'
    );

    const validAdapter = createLibraryAdapter({
      async listResources() {
        throw new AppError('Database down', 503, 'DATABASE_UNAVAILABLE');
      },
    });
    await assert.rejects(
      () =>
        validAdapter.findApprovedResources({
          universityId: UNIV_A,
          q: 'exam',
          actor: { userId: USER_1, role: 'student', universityId: UNIV_A },
        }),
      (err) => err.statusCode === 503 && err.code === 'DATABASE_UNAVAILABLE'
    );

    await assert.rejects(
      () =>
        validAdapter.findApprovedResources({
          universityId: UNIV_A,
          q: 'exam',
          actor: { userId: USER_1, universityId: UNIV_A },
        }),
      (err) => err.statusCode === 403 && err.code === 'FORBIDDEN'
    );
  });

  it('findResourceById delegates to libraryService.getResourceById with actor and handles missing/erroring services', async () => {
    const calls = [];
    const resourceDoc = {
      id: RESOURCE_1,
      universityId: UNIV_A,
      courseId: COURSE_A,
      status: 'approved',
    };
    const adapter = createLibraryAdapter({
      async getResourceById(args) {
        calls.push(args);
        return resourceDoc;
      },
    });

    const found = await adapter.findResourceById({
      resourceId: RESOURCE_1,
      actor: { userId: MOD_USER, role: 'moderator', universityId: UNIV_A },
    });
    assert.deepEqual(found, resourceDoc);
    assert.deepEqual(calls, [
      {
        resourceId: RESOURCE_1,
        actor: { userId: MOD_USER, role: 'moderator', universityId: UNIV_A },
      },
    ]);

    await assert.rejects(
      () =>
        createLibraryAdapter(undefined).findResourceById({
          resourceId: RESOURCE_1,
          actor: { userId: MOD_USER, role: 'moderator', universityId: UNIV_A },
        }),
      (err) => err.statusCode === 503 && err.code === 'SERVICE_UNAVAILABLE'
    );

    await assert.rejects(
      () =>
        createLibraryAdapter({}).findResourceById({
          resourceId: RESOURCE_1,
          actor: { userId: MOD_USER, role: 'moderator', universityId: UNIV_A },
        }),
      (err) => err.statusCode === 503 && err.code === 'SERVICE_UNAVAILABLE'
    );

    const notFoundErr = new AppError('Resource not found', 404, 'RESOURCE_NOT_FOUND');
    await assert.rejects(
      () =>
        createLibraryAdapter({
          async getResourceById() {
            throw notFoundErr;
          },
        }).findResourceById({
          resourceId: RESOURCE_1,
          actor: { userId: MOD_USER, role: 'moderator', universityId: UNIV_A },
        }),
      (err) => err === notFoundErr
    );

    await assert.rejects(
      () =>
        createLibraryAdapter({
          async getResourceById() {
            throw new Error('Unexpected failure');
          },
        }).findResourceById({
          resourceId: RESOURCE_1,
          actor: { userId: MOD_USER, role: 'moderator', universityId: UNIV_A },
        }),
      (err) => err.message === 'Unexpected failure'
    );
  });

  it('createRequestService wires libraryService through createLibraryAdapter while preserving explicit custom adapter overrides', async () => {
    const RequestVoteModel = createMemoryModel([], { uniqueFields: [['requestId', 'userId']] });
    const RequestModel = createMemoryModel(
      [
        {
          _id: REQUEST_1,
          universityId: UNIV_A,
          courseId: COURSE_A,
          requesterId: USER_1,
          title: 'Algorithms Video',
          description: 'Need lecture recording',
          wantedType: 'video_link',
          status: 'open',
          voteCount: 2,
          isRemoved: false,
          createdAt: new Date('2026-12-10T00:00:00.000Z'),
        },
      ],
      { peerStores: [RequestVoteModel.store] }
    );

    const listCalls = [];
    const getCalls = [];
    const service = createRequestService({
      Request: RequestModel,
      RequestVote: RequestVoteModel,
      Course: createMemoryModel([{ _id: COURSE_A, universityId: UNIV_A }]),
      University: createMemoryModel([{ _id: UNIV_A, requestExpiryDays: 90 }]),
      libraryService: {
        async listResources(args) {
          listCalls.push(args);
          return {
            items: [
              {
                id: RESOURCE_1,
                universityId: UNIV_A,
                courseId: COURSE_A,
                type: 'video',
                title: 'Algorithms Video Lecture',
                status: 'approved',
              },
            ],
            pagination: { page: 1, limit: 5, total: 1, totalPages: 1 },
          };
        },
        async getResourceById(args) {
          getCalls.push(args);
          return {
            id: RESOURCE_1,
            universityId: UNIV_A,
            courseId: COURSE_A,
            type: 'video',
            status: 'approved',
          };
        },
      },
    });

    const similar = await service.findSimilarRequests(
      { q: 'algorithms', courseId: COURSE_A, wantedType: 'video_link' },
      { userId: USER_1, role: 'student', universityId: UNIV_A }
    );
    assert.equal(similar.similarRequests.length, 1);
    assert.equal(similar.existingResources.length, 1);
    assert.deepEqual(listCalls[0], {
      query: { search: 'algorithms', courseId: COURSE_A, type: 'video', page: 1, limit: 5 },
      actor: { userId: USER_1, role: 'student', universityId: UNIV_A },
    });

    const fulfilled = await service.fulfillRequest(
      REQUEST_1,
      { resourceId: RESOURCE_1 },
      { userId: MOD_USER, role: 'moderator', universityId: UNIV_A }
    );
    assert.deepEqual(fulfilled, {
      id: REQUEST_1,
      status: 'fulfilled',
      fulfilledResourceId: RESOURCE_1,
    });
    assert.deepEqual(getCalls[0], {
      resourceId: RESOURCE_1,
      actor: { userId: MOD_USER, role: 'moderator', universityId: UNIV_A },
    });

    // Explicit custom adapter override takes precedence over libraryService
    let customCalled = false;
    const overriddenService = createRequestService({
      Request: RequestModel,
      RequestVote: RequestVoteModel,
      libraryService: {
        async listResources() {
          throw new Error('Should not be called when findApprovedResources is provided');
        },
      },
      findApprovedResources: async () => {
        customCalled = true;
        return [];
      },
    });
    await overriddenService.findSimilarRequests(
      { q: 'algorithms' },
      { userId: USER_1, role: 'student', universityId: UNIV_A }
    );
    assert.equal(customCalled, true);
  });
});

describe('Module 5 — Request Center Expiration (Stage 3E Tests)', () => {
  const NOW = new Date('2026-12-21T12:00:00.000Z');
  const PAST = new Date('2026-12-20T12:00:00.000Z');
  const FUTURE = new Date('2026-12-22T12:00:00.000Z');

  it('closes expired and exact-boundary open requests while preserving future, fulfilled, already-closed, and removed requests', async () => {
    const { service, RequestModel } = createServiceHarness({
      requests: [
        {
          _id: REQUEST_1,
          universityId: UNIV_A,
          courseId: COURSE_A,
          requesterId: USER_1,
          title: 'Expired Open',
          wantedType: 'exam',
          status: 'open',
          expiresAt: PAST,
          isRemoved: false,
        },
        {
          _id: '675f00000000000000000302',
          universityId: UNIV_A,
          courseId: COURSE_A,
          requesterId: USER_1,
          title: 'Boundary Open',
          wantedType: 'notes',
          status: 'open',
          expiresAt: new Date(NOW.getTime()),
          isRemoved: false,
        },
        {
          _id: '675f00000000000000000303',
          universityId: UNIV_A,
          courseId: COURSE_A,
          requesterId: USER_1,
          title: 'Future Open',
          wantedType: 'notes',
          status: 'open',
          expiresAt: FUTURE,
          isRemoved: false,
        },
        {
          _id: '675f00000000000000000304',
          universityId: UNIV_A,
          courseId: COURSE_A,
          requesterId: USER_1,
          title: 'Fulfilled Past',
          wantedType: 'notes',
          status: 'fulfilled',
          fulfilledResourceId: RESOURCE_1,
          expiresAt: PAST,
          isRemoved: false,
        },
        {
          _id: '675f00000000000000000305',
          universityId: UNIV_A,
          courseId: COURSE_A,
          requesterId: USER_1,
          title: 'Already Closed',
          wantedType: 'notes',
          status: 'closed',
          expiresAt: PAST,
          isRemoved: false,
        },
        {
          _id: '675f00000000000000000306',
          universityId: UNIV_A,
          courseId: COURSE_A,
          requesterId: USER_1,
          title: 'Removed Past',
          wantedType: 'notes',
          status: 'open',
          expiresAt: PAST,
          isRemoved: true,
        },
      ],
    });

    const firstRun = await service.expireRequests({ now: NOW });
    assert.deepEqual(firstRun, { closedCount: 2 });

    assert.equal(RequestModel.store[0].status, 'closed');
    assert.equal(RequestModel.store[1].status, 'closed');
    assert.equal(RequestModel.store[2].status, 'open');
    assert.equal(RequestModel.store[3].status, 'fulfilled');
    assert.equal(RequestModel.store[4].status, 'closed');
    assert.equal(RequestModel.store[5].status, 'open');

    const updateOp = RequestModel.operations.find((op) => op.op === 'updateMany');
    assert.deepEqual(updateOp.filter, {
      status: 'open',
      isRemoved: false,
      expiresAt: { $lte: NOW },
    });
    assert.deepEqual(updateOp.update, { $set: { status: 'closed' } });

    // Idempotent repeat returns closedCount: 0
    const secondRun = await service.expireRequests({ now: NOW });
    assert.deepEqual(secondRun, { closedCount: 0 });
  });

  it('supports global multi-university expiration by default and single-university scoping when universityId is supplied', async () => {
    const initial = [
      {
        _id: REQUEST_1,
        universityId: UNIV_A,
        courseId: COURSE_A,
        requesterId: USER_1,
        title: 'Univ A Expired',
        wantedType: 'exam',
        status: 'open',
        expiresAt: PAST,
        isRemoved: false,
      },
      {
        _id: '675f00000000000000000302',
        universityId: UNIV_B,
        courseId: COURSE_A,
        requesterId: USER_2,
        title: 'Univ B Expired',
        wantedType: 'exam',
        status: 'open',
        expiresAt: PAST,
        isRemoved: false,
      },
    ];

    const scoped = createServiceHarness({ requests: initial });
    const scopedResult = await scoped.service.expireRequests({
      now: NOW,
      universityId: UNIV_A.toUpperCase(),
    });
    assert.deepEqual(scopedResult, { closedCount: 1 });
    assert.equal(scoped.RequestModel.store[0].status, 'closed');
    assert.equal(scoped.RequestModel.store[1].status, 'open');

    const globalHarness = createServiceHarness({ requests: initial });
    const globalResult = await globalHarness.service.expireRequests({ now: NOW });
    assert.deepEqual(globalResult, { closedCount: 2 });
    assert.equal(globalHarness.RequestModel.store[0].status, 'closed');
    assert.equal(globalHarness.RequestModel.store[1].status, 'closed');
  });

  it('rejects invalid now and invalid universityId with 400 VALIDATION_ERROR and maps/propagates updateMany errors', async () => {
    const { service, RequestModel } = createServiceHarness();

    for (const badNow of [null, '2026-12-21T00:00:00.000Z', 12345, new Date('invalid')]) {
      await assert.rejects(
        () => service.expireRequests({ now: badNow }),
        (err) => err.statusCode === 400 && err.code === 'VALIDATION_ERROR'
      );
    }

    for (const badUniv of ['', '   ', null, 'not-an-object-id']) {
      await assert.rejects(
        () => service.expireRequests({ now: NOW, universityId: badUniv }),
        (err) => err.statusCode === 400 && err.code === 'VALIDATION_ERROR'
      );
    }

    RequestModel.updateMany = async () => {
      throw Object.assign(new Error('Connection timed out'), {
        name: 'MongooseServerSelectionError',
      });
    };
    await assert.rejects(
      () => service.expireRequests({ now: NOW }),
      (err) => err.statusCode === 503 && err.code === 'DATABASE_UNAVAILABLE'
    );

    const unexpected = new TypeError('Unexpected bug');
    RequestModel.updateMany = async () => {
      throw unexpected;
    };
    await assert.rejects(
      () => service.expireRequests({ now: NOW }),
      (err) => err === unexpected
    );
  });
});
