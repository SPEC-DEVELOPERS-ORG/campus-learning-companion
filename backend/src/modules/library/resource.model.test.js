import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import {
  ensureResourceIndexesReady,
  Resource,
  RESOURCE_STATUSES,
  RESOURCE_TYPES,
} from './resource.model.js';

const UNIV_ID = new mongoose.Types.ObjectId();
const COURSE_ID = new mongoose.Types.ObjectId();
const USER_ID = new mongoose.Types.ObjectId();
const GRIDFS_ID = new mongoose.Types.ObjectId();
const VALID_HASH = 'a'.repeat(64);

describe('Resource Mongoose model', () => {
  it('defines the expected resource types and statuses', () => {
    assert.deepEqual(RESOURCE_TYPES, ['notes', 'slides', 'book', 'video', 'exam']);
    assert.deepEqual(RESOURCE_STATUSES, {
      PENDING: 'pending',
      APPROVED: 'approved',
      UNPUBLISHED: 'unpublished',
      DELETING: 'deleting',
    });
  });

  it('defines the university-scoped partial unique index on (universityId, fileHash)', () => {
    const indexes = Resource.schema.indexes();
    const hashIndex = indexes.find(
      ([fields]) => fields.universityId === 1 && fields.fileHash === 1
    );
    assert.ok(hashIndex, 'Expected compound index on { universityId: 1, fileHash: 1 }');
    const [, options] = hashIndex;
    assert.equal(options.unique, true);
    assert.deepEqual(options.partialFilterExpression, { fileHash: { $type: 'string' } });
  });

  it('defines search indexes for approved resources and exam filtering', () => {
    const indexes = Resource.schema.indexes();
    const courseIndex = indexes.find(
      ([fields]) => fields.universityId === 1 && fields.status === 1 && fields.courseId === 1
    );
    const filterIndex = indexes.find(
      ([fields]) =>
        fields.universityId === 1 &&
        fields.status === 1 &&
        fields.type === 1 &&
        fields.examYear === 1
    );
    assert.ok(courseIndex);
    assert.ok(filterIndex);
  });

  it('validates a file-backed exam resource with examYear and omits externalUrl', async () => {
    const doc = new Resource({
      universityId: UNIV_ID,
      courseId: COURSE_ID,
      uploaderId: USER_ID,
      type: 'exam',
      title: 'Algorithms Final Exam 2024',
      fileHash: VALID_HASH,
      gridFsId: GRIDFS_ID,
      examYear: 2024,
      status: 'pending',
    });

    await doc.validate();
    assert.equal(doc.examYear, 2024);
    assert.equal(doc.externalUrl, undefined);
    assert.equal('vectorCleanupPending' in doc.toJSON(), false);
  });

  it('validates a video resource without fileHash or gridFsId so partial unique index ignores it', async () => {
    const doc = new Resource({
      universityId: UNIV_ID,
      courseId: COURSE_ID,
      uploaderId: USER_ID,
      type: 'video',
      title: 'Graph Algorithms Lecture',
      externalUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
      status: 'approved',
    });

    await doc.validate();
    assert.equal(doc.fileHash, undefined);
    assert.equal(doc.gridFsId, undefined);
    assert.equal('fileHash' in doc.toObject(), false);
  });

  it('rejects video resource with fileHash or gridFsId', async () => {
    const doc = new Resource({
      universityId: UNIV_ID,
      courseId: COURSE_ID,
      uploaderId: USER_ID,
      type: 'video',
      title: 'Invalid Video With File',
      externalUrl: 'https://example.com/video',
      fileHash: VALID_HASH,
      gridFsId: GRIDFS_ID,
    });

    await assert.rejects(() => doc.validate(), /Video resources must not contain a fileHash/);
  });

  it('rejects examYear on non-exam resources', async () => {
    const doc = new Resource({
      universityId: UNIV_ID,
      courseId: COURSE_ID,
      uploaderId: USER_ID,
      type: 'notes',
      title: 'Lecture Notes',
      fileHash: VALID_HASH,
      gridFsId: GRIDFS_ID,
      examYear: 2024,
    });

    await assert.rejects(() => doc.validate(), /examYear is only supported for exam resources/);
  });

  it('validates a deleting tombstone without fileHash so GridFS cleanup remains durable', async () => {
    const doc = new Resource({
      universityId: UNIV_ID,
      courseId: COURSE_ID,
      uploaderId: USER_ID,
      type: 'notes',
      title: 'Deleting Resource Tombstone',
      gridFsId: GRIDFS_ID,
      status: RESOURCE_STATUSES.DELETING,
    });

    await doc.validate();
    assert.equal(doc.status, 'deleting');
    assert.equal(doc.fileHash, undefined);
    assert.equal(String(doc.gridFsId), String(GRIDFS_ID));
  });

  it('verifies compound unique index readiness on startup and fails when missing', async () => {
    let createIndexesCalled = false;
    const readyModel = {
      async createIndexes() {
        createIndexesCalled = true;
      },
      collection: {
        async indexes() {
          return [
            { key: { _id: 1 } },
            {
              key: { universityId: 1, fileHash: 1 },
              unique: true,
              partialFilterExpression: { fileHash: { $type: 'string' } },
            },
          ];
        },
      },
    };

    await assert.doesNotReject(() => ensureResourceIndexesReady(readyModel));
    assert.equal(createIndexesCalled, true);

    const missingModel = {
      async createIndexes() {},
      collection: {
        async indexes() {
          return [{ key: { _id: 1 } }];
        },
      },
    };
    await assert.rejects(() => ensureResourceIndexesReady(missingModel));

    const nonUniqueModel = {
      async createIndexes() {},
      collection: {
        async indexes() {
          return [
            {
              key: { universityId: 1, fileHash: 1 },
              unique: false,
              partialFilterExpression: { fileHash: { $type: 'string' } },
            },
          ];
        },
      },
    };
    await assert.rejects(() => ensureResourceIndexesReady(nonUniqueModel));
  });

  it('tracks internal post-approval delivery outbox fields and hides them from JSON serialization', async () => {
    const indexes = Resource.schema.indexes();
    const outboxIndex = indexes.find(
      ([fields]) =>
        fields.status === 1 && fields.approvalDeliveryPending === 1 && fields.updatedAt === 1
    );
    assert.ok(
      outboxIndex,
      'Expected outbox index on { status: 1, approvalDeliveryPending: 1, updatedAt: 1 }'
    );

    const doc = new Resource({
      universityId: UNIV_ID,
      courseId: COURSE_ID,
      uploaderId: USER_ID,
      type: 'notes',
      title: 'Approved With Outbox State',
      fileHash: VALID_HASH,
      gridFsId: GRIDFS_ID,
      status: RESOURCE_STATUSES.APPROVED,
      approvalDeliveryPending: true,
      approvalDeliveryState: 'pending',
      approvalDeliveryAttempts: 1,
      approvalDeliveryLastError: 'Transient AI timeout',
      approvalDeliveringAt: new Date(),
    });

    await doc.validate();
    const json = doc.toJSON();
    assert.equal('approvalDeliveryPending' in json, false);
    assert.equal('approvalDeliveryState' in json, false);
    assert.equal('approvalDeliveredAt' in json, false);
    assert.equal('approvalDeliveryAttempts' in json, false);
    assert.equal('approvalDeliveryLastError' in json, false);
    assert.equal('approvalDeliveringAt' in json, false);
  });

  it('supports optional forRequestId defaulting to null and preserving Request references', async () => {
    const requestId = new mongoose.Types.ObjectId();

    const withoutRequest = new Resource({
      universityId: UNIV_ID,
      courseId: COURSE_ID,
      uploaderId: USER_ID,
      type: 'notes',
      title: 'Regular Notes Without Request',
      fileHash: VALID_HASH,
      gridFsId: GRIDFS_ID,
    });
    await withoutRequest.validate();
    assert.equal(withoutRequest.forRequestId, null);
    assert.equal(withoutRequest.toJSON().forRequestId, null);

    const withRequest = new Resource({
      universityId: UNIV_ID,
      courseId: COURSE_ID,
      uploaderId: USER_ID,
      forRequestId: requestId,
      type: 'exam',
      title: 'Requested Final Exam',
      fileHash: VALID_HASH,
      gridFsId: GRIDFS_ID,
      examYear: 2024,
    });
    await withRequest.validate();
    assert.equal(String(withRequest.forRequestId), String(requestId));
    assert.equal(String(withRequest.toJSON().forRequestId), String(requestId));

    const indexes = Resource.schema.indexes();
    const requestIndex = indexes.find(([fields]) => fields.forRequestId === 1);
    assert.ok(requestIndex, 'Expected index on { forRequestId: 1 }');
  });
});
