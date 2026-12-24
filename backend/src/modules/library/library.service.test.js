import { Readable } from 'node:stream';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { createLibraryService } from './library.service.js';
import { ROLES } from '../../shared/constants/roles.js';
import { logger } from '../../shared/utils/logger.js';

const UNIV_A = '675f00000000000000000001';
const UNIV_B = '675f00000000000000000002';
const COURSE_A1 = '675f00000000000000000011';
const COURSE_B1 = '675f00000000000000000012';
const STUDENT_A = '675f00000000000000000021';
const MOD_A = '675f00000000000000000022';
const ADMIN_A = '675f00000000000000000023';
const STUDENT_B = '675f00000000000000000024';

function createMemoryResourceModel() {
  const docs = [];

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
          if ('$ne' in value && String(doc[key]) === String(value.$ne)) {
            return false;
          }
          if ('$exists' in value) {
            const exists = doc[key] !== undefined;
            if (Boolean(value.$exists) !== exists) {
              return false;
            }
          }
          if ('$lte' in value) {
            const actual = doc[key] instanceof Date ? doc[key].getTime() : Number(doc[key]);
            const bound = value.$lte instanceof Date ? value.$lte.getTime() : Number(value.$lte);
            if (!(actual <= bound)) {
              return false;
            }
          }
          if ('$lt' in value) {
            const actual = doc[key] instanceof Date ? doc[key].getTime() : Number(doc[key]);
            const bound = value.$lt instanceof Date ? value.$lt.getTime() : Number(value.$lt);
            if (!(actual < bound)) {
              return false;
            }
          }
          if ('$gte' in value) {
            const actual = doc[key] instanceof Date ? doc[key].getTime() : Number(doc[key]);
            const bound = value.$gte instanceof Date ? value.$gte.getTime() : Number(value.$gte);
            if (!(actual >= bound)) {
              return false;
            }
          }
          if ('$gt' in value) {
            if (
              doc[key] instanceof mongoose.Types.ObjectId ||
              value.$gt instanceof mongoose.Types.ObjectId
            ) {
              if (String(doc[key]) <= String(value.$gt)) {
                return false;
              }
            } else {
              const actual = doc[key] instanceof Date ? doc[key].getTime() : Number(doc[key]);
              const bound = value.$gt instanceof Date ? value.$gt.getTime() : Number(value.$gt);
              if (!(actual > bound)) {
                return false;
              }
            }
          }
          return true;
        }
      }
      return String(doc[key]) === String(value);
    });
  }

  function wrapDoc(raw) {
    return {
      ...raw,
      async save() {
        const idx = docs.findIndex((d) => String(d._id) === String(this._id));
        if (idx >= 0) {
          this.updatedAt = new Date();
          docs[idx] = { ...this };
          delete docs[idx].save;
        }
        return this;
      },
      toObject() {
        const copy = { ...this };
        delete copy.save;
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
        const dup = new Error('Duplicate fileHash');
        dup.code = 11000;
        throw dup;
      }

      const now = new Date();
      const record = {
        _id: new mongoose.Types.ObjectId(),
        vectorCleanupPending: false,
        vectorCleanupVersion: 0,
        approvalDeliveryVersion: 0,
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
      const hasOperator = Object.keys(update || {}).some((key) => key.startsWith('$'));
      const patch = update?.$set ? update.$set : !hasOperator ? update : null;
      if (patch) {
        Object.assign(next, patch);
      }
      if (update?.$inc) {
        for (const [field, delta] of Object.entries(update.$inc)) {
          next[field] = (Number(next[field]) || 0) + Number(delta);
        }
      }
      if (update?.$unset) {
        for (const field of Object.keys(update.$unset)) {
          delete next[field];
        }
      }
      docs[idx] = next;
      return wrapDoc(docs[idx]);
    },

    async findOneAndDelete(filter) {
      const idx = docs.findIndex((d) => matchesFilter(d, filter));
      if (idx < 0) {
        return null;
      }
      const [removed] = docs.splice(idx, 1);
      return wrapDoc(removed);
    },

    find(filter) {
      let matched = docs.filter((d) => matchesFilter(d, filter));
      const queryChain = {
        sort(sortSpec) {
          const [[field, dir]] = Object.entries(sortSpec);
          matched = [...matched].sort((a, b) => {
            const av = a[field] instanceof Date ? a[field].getTime() : a[field];
            const bv = b[field] instanceof Date ? b[field].getTime() : b[field];
            return (av - bv) * dir;
          });
          return queryChain;
        },
        skip(offset) {
          matched = matched.slice(offset);
          return queryChain;
        },
        limit(count) {
          matched = matched.slice(0, count);
          return Promise.resolve(matched.map(wrapDoc));
        },
        then(onFulfilled, onRejected) {
          return Promise.resolve(matched.map(wrapDoc)).then(onFulfilled, onRejected);
        },
      };
      return queryChain;
    },

    async countDocuments(filter) {
      return docs.filter((d) => matchesFilter(d, filter)).length;
    },

    async deleteOne(filter) {
      const idx = docs.findIndex((d) => matchesFilter(d, filter));
      if (idx >= 0) {
        docs.splice(idx, 1);
      }
      return { deletedCount: idx >= 0 ? 1 : 0 };
    },
  };
}

function createMemoryStorage() {
  const files = new Map();
  const deleted = [];
  return {
    files,
    deleted,
    seedFile(id, content, mimeType = 'application/pdf', extra = {}) {
      files.set(String(id), {
        buffer: Buffer.from(content),
        mimeType,
        filename: extra.filename || 'file.pdf',
        uploadDate: extra.uploadDate || new Date(),
        metadata: extra.metadata || {},
      });
    },
    async listUploadCandidatesOlderThan({ olderThan, afterId, limit = 100 } = {}) {
      return [...files.entries()]
        .filter(([id, entry]) => {
          if (olderThan && entry.uploadDate.getTime() >= olderThan.getTime()) {
            return false;
          }
          if (afterId && String(id) <= String(afterId)) {
            return false;
          }
          return true;
        })
        .sort(([a], [b]) => String(a).localeCompare(String(b)))
        .slice(0, limit)
        .map(([id, entry]) => ({
          _id: id,
          filename: entry.filename,
          uploadDate: entry.uploadDate,
          metadata: entry.metadata,
        }));
    },
    async openDownloadStream(gridFsId) {
      const entry = files.get(String(gridFsId));
      return {
        stream: Readable.from([entry.buffer]),
        fileDoc: { filename: entry.filename, metadata: { mimeType: entry.mimeType } },
      };
    },
    async deleteFile(gridFsId) {
      deleted.push(String(gridFsId));
      const existed = files.delete(String(gridFsId));
      return { deleted: existed };
    },
  };
}

function makeHarness() {
  const Resource = createMemoryResourceModel();
  const storageAdapter = createMemoryStorage();
  const approvedNotifications = [];
  const unpublishedNotifications = [];
  const createdReports = [];

  const validCourses = new Map([
    [COURSE_A1, UNIV_A],
    [COURSE_B1, UNIV_B],
  ]);

  const service = createLibraryService({
    Resource,
    storageAdapter,
    hooks: {
      async verifyCourse({ courseId, universityId }) {
        if (validCourses.get(String(courseId)) !== String(universityId)) {
          const err = new Error('Course not found');
          err.statusCode = 404;
          err.code = 'COURSE_NOT_FOUND';
          throw err;
        }
        return { _id: courseId, universityId };
      },
      async reportResource(reportPayload) {
        const entry = { id: 'rep-1', ...reportPayload };
        createdReports.push(entry);
        return entry;
      },
      async onResourceApproved(payload) {
        approvedNotifications.push(payload);
      },
      async onResourceUnpublished(payload) {
        unpublishedNotifications.push(payload);
      },
    },
  });

  return {
    Resource,
    storageAdapter,
    service,
    approvedNotifications,
    unpublishedNotifications,
    createdReports,
  };
}

describe('Library service business rules and isolation', () => {
  it('enforces LIB-01 (student pending) vs LIB-02 (moderator/admin auto-approved)', async () => {
    const { service, storageAdapter, approvedNotifications } = makeHarness();

    const g1 = new mongoose.Types.ObjectId();
    storageAdapter.seedFile(g1, '%PDF-1.7 student');
    const studentRes = await service.createResource({
      payload: { courseId: COURSE_A1, type: 'notes', title: 'Student Notes', description: '' },
      file: {
        gridFsId: g1,
        fileHash: '1'.repeat(64),
        filename: 's.pdf',
        mimeType: 'application/pdf',
        size: 15,
      },
      actor: { userId: STUDENT_A, universityId: UNIV_A, role: ROLES.STUDENT },
    });
    assert.equal(studentRes.status, 'pending');
    assert.equal(studentRes.gridFsId, undefined);
    assert.equal(approvedNotifications.length, 0);

    const g2 = new mongoose.Types.ObjectId();
    storageAdapter.seedFile(g2, '%PDF-1.7 mod');
    const modRes = await service.createResource({
      payload: { courseId: COURSE_A1, type: 'slides', title: 'Mod Slides', description: '' },
      file: {
        gridFsId: g2,
        fileHash: '2'.repeat(64),
        filename: 'm.pdf',
        mimeType: 'application/pdf',
        size: 11,
      },
      actor: { userId: MOD_A, universityId: UNIV_A, role: ROLES.MODERATOR },
    });
    assert.equal(modRes.status, 'approved');

    const g3 = new mongoose.Types.ObjectId();
    storageAdapter.seedFile(g3, '%PDF-1.7 admin');
    const adminRes = await service.createResource({
      payload: {
        courseId: COURSE_A1,
        type: 'exam',
        title: 'Admin Exam',
        examYear: 2024,
        description: '',
      },
      file: {
        gridFsId: g3,
        fileHash: '3'.repeat(64),
        filename: 'a.pdf',
        mimeType: 'application/pdf',
        size: 13,
      },
      actor: { userId: ADMIN_A, universityId: UNIV_A, role: ROLES.ADMIN },
    });
    assert.equal(adminRes.status, 'approved');
    assert.equal(adminRes.examYear, 2024);
    assert.equal(approvedNotifications.length, 2);
  });

  it('blocks duplicate SHA-256 uploads in the same university and allows them in another (LIB-06)', async () => {
    const { service, storageAdapter } = makeHarness();
    const sharedHash = 'a'.repeat(64);

    const g1 = new mongoose.Types.ObjectId();
    storageAdapter.seedFile(g1, '%PDF-1.7 original');
    await service.createResource({
      payload: { courseId: COURSE_A1, type: 'book', title: 'DSA Book', description: '' },
      file: {
        gridFsId: g1,
        fileHash: sharedHash,
        filename: 'dsa.pdf',
        mimeType: 'application/pdf',
        size: 16,
      },
      actor: { userId: STUDENT_A, universityId: UNIV_A, role: ROLES.STUDENT },
    });

    const gDup = new mongoose.Types.ObjectId();
    storageAdapter.seedFile(gDup, '%PDF-1.7 duplicate');
    await assert.rejects(
      () =>
        service.createResource({
          payload: { courseId: COURSE_A1, type: 'book', title: 'DSA Book Copy', description: '' },
          file: {
            gridFsId: gDup,
            fileHash: sharedHash,
            filename: 'copy.pdf',
            mimeType: 'application/pdf',
            size: 17,
          },
          actor: { userId: MOD_A, universityId: UNIV_A, role: ROLES.MODERATOR },
        }),
      (err) => err.code === 'DUPLICATE_RESOURCE_FILE'
    );
    // Duplicate GridFS upload must be rolled back without touching original.
    assert.equal(storageAdapter.files.has(String(gDup)), false);
    assert.equal(storageAdapter.files.has(String(g1)), true);

    const gUnivB = new mongoose.Types.ObjectId();
    storageAdapter.seedFile(gUnivB, '%PDF-1.7 original');
    const univBRes = await service.createResource({
      payload: { courseId: COURSE_B1, type: 'book', title: 'DSA Book Univ B', description: '' },
      file: {
        gridFsId: gUnivB,
        fileHash: sharedHash,
        filename: 'dsa.pdf',
        mimeType: 'application/pdf',
        size: 16,
      },
      actor: { userId: STUDENT_B, universityId: UNIV_B, role: ROLES.STUDENT },
    });
    assert.equal(univBRes.universityId, UNIV_B);
  });

  it('allows multiple video resources per university without fileHash collision and rejects attached files', async () => {
    const { service, storageAdapter } = makeHarness();

    const v1 = await service.createResource({
      payload: {
        courseId: COURSE_A1,
        type: 'video',
        title: 'Video 1',
        externalUrl: 'https://youtube.com/watch?v=1',
      },
      actor: { userId: MOD_A, universityId: UNIV_A, role: ROLES.MODERATOR },
    });
    const v2 = await service.createResource({
      payload: {
        courseId: COURSE_A1,
        type: 'video',
        title: 'Video 2',
        externalUrl: 'https://youtube.com/watch?v=2',
      },
      actor: { userId: MOD_A, universityId: UNIV_A, role: ROLES.MODERATOR },
    });
    assert.equal(v1.type, 'video');
    assert.equal(v2.type, 'video');

    const strayFileId = new mongoose.Types.ObjectId();
    storageAdapter.seedFile(strayFileId, 'bad');
    await assert.rejects(
      () =>
        service.createResource({
          payload: {
            courseId: COURSE_A1,
            type: 'video',
            title: 'Video With File',
            externalUrl: 'https://youtube.com/watch?v=3',
          },
          file: { gridFsId: strayFileId, fileHash: 'b'.repeat(64) },
          actor: { userId: MOD_A, universityId: UNIV_A, role: ROLES.MODERATOR },
        }),
      (err) => err.code === 'VIDEO_FILE_NOT_ALLOWED'
    );
    assert.equal(storageAdapter.files.has(String(strayFileId)), false);
  });

  it('enforces search filters, pagination, LIB-07 unpublish exclusion, and university isolation', async () => {
    const { service, storageAdapter, unpublishedNotifications } = makeHarness();

    // Student pending (must NOT appear in normal search)
    const gPending = new mongoose.Types.ObjectId();
    storageAdapter.seedFile(gPending, '%PDF-1.7 p');
    await service.createResource({
      payload: { courseId: COURSE_A1, type: 'exam', title: 'Pending Exam', examYear: 2024 },
      file: {
        gridFsId: gPending,
        fileHash: '4'.repeat(64),
        filename: 'p.pdf',
        mimeType: 'application/pdf',
        size: 10,
      },
      actor: { userId: STUDENT_A, universityId: UNIV_A, role: ROLES.STUDENT },
    });

    // Moderator approved exams & notes
    for (let i = 1; i <= 3; i += 1) {
      const gid = new mongoose.Types.ObjectId();
      storageAdapter.seedFile(gid, `%PDF-1.7 ${i}`);
      await service.createResource({
        payload: {
          courseId: COURSE_A1,
          type: 'exam',
          title: `Algorithms Exam ${2021 + i}`,
          examYear: 2021 + i,
        },
        file: {
          gridFsId: gid,
          fileHash: String(i + 4).repeat(64),
          filename: `e${i}.pdf`,
          mimeType: 'application/pdf',
          size: 10,
        },
        actor: { userId: MOD_A, universityId: UNIV_A, role: ROLES.MODERATOR },
      });
    }

    // University B approved resource (must NEVER leak to Univ A)
    const gUnivB = new mongoose.Types.ObjectId();
    storageAdapter.seedFile(gUnivB, '%PDF-1.7 b');
    const univBRes = await service.createResource({
      payload: {
        courseId: COURSE_B1,
        type: 'exam',
        title: 'Algorithms Univ B Exam',
        examYear: 2024,
      },
      file: {
        gridFsId: gUnivB,
        fileHash: '9'.repeat(64),
        filename: 'b.pdf',
        mimeType: 'application/pdf',
        size: 10,
      },
      actor: { userId: STUDENT_B, universityId: UNIV_B, role: ROLES.MODERATOR },
    });

    // Pagination page 1 limit 2
    const page1 = await service.listResources({
      query: { courseId: COURSE_A1, type: 'exam', page: 1, limit: 2 },
      actor: { userId: STUDENT_A, universityId: UNIV_A, role: ROLES.STUDENT },
    });
    assert.equal(page1.items.length, 2);
    assert.equal(page1.pagination.total, 3);
    assert.equal(page1.pagination.hasMore, true);
    assert.ok(page1.items.every((item) => item.universityId === UNIV_A));

    // Filter by examYear
    const yearFiltered = await service.listResources({
      query: { examYear: 2024, page: 1, limit: 10 },
      actor: { userId: STUDENT_A, universityId: UNIV_A, role: ROLES.STUDENT },
    });
    assert.equal(yearFiltered.items.length, 1);
    assert.equal(yearFiltered.items[0].examYear, 2024);

    // Unpublish removes from search and AI eligibility (LIB-07)
    await service.unpublishResourceForModeration({
      resourceId: yearFiltered.items[0].id,
      universityId: UNIV_A,
      actor: { userId: MOD_A, universityId: UNIV_A, role: ROLES.MODERATOR },
      reason: 'Wrong course',
    });
    assert.equal(unpublishedNotifications.length, 1);

    const afterUnpublish = await service.listResources({
      query: { examYear: 2024, page: 1, limit: 10 },
      actor: { userId: STUDENT_A, universityId: UNIV_A, role: ROLES.STUDENT },
    });
    assert.equal(afterUnpublish.items.length, 0);

    const aiEligible = await service.listAiEligibleResources({ universityId: UNIV_A });
    assert.equal(aiEligible.length, 2);

    // Cross-university get/download blocked
    await assert.rejects(
      () =>
        service.getResourceById({
          resourceId: univBRes.id,
          actor: { userId: STUDENT_A, universityId: UNIV_A, role: ROLES.STUDENT },
        }),
      (err) => err.code === 'RESOURCE_NOT_FOUND'
    );
    await assert.rejects(
      () =>
        service.getDownloadStream({
          resourceId: univBRes.id,
          actor: { userId: STUDENT_A, universityId: UNIV_A, role: ROLES.STUDENT },
        }),
      (err) => err.code === 'RESOURCE_NOT_FOUND'
    );
  });

  it('prevents downloads of pending, unpublished, or video resources', async () => {
    const { service, storageAdapter } = makeHarness();

    const gPending = new mongoose.Types.ObjectId();
    storageAdapter.seedFile(gPending, '%PDF-1.7 pending');
    const pendingRes = await service.createResource({
      payload: { courseId: COURSE_A1, type: 'notes', title: 'Pending' },
      file: {
        gridFsId: gPending,
        fileHash: 'c'.repeat(64),
        filename: 'p.pdf',
        mimeType: 'application/pdf',
        size: 15,
      },
      actor: { userId: STUDENT_A, universityId: UNIV_A, role: ROLES.STUDENT },
    });

    await assert.rejects(
      () =>
        service.getDownloadStream({
          resourceId: pendingRes.id,
          actor: { userId: STUDENT_A, universityId: UNIV_A, role: ROLES.STUDENT },
        }),
      (err) => err.code === 'RESOURCE_NOT_APPROVED'
    );

    const videoRes = await service.createResource({
      payload: {
        courseId: COURSE_A1,
        type: 'video',
        title: 'Video',
        externalUrl: 'https://youtube.com/watch?v=9',
      },
      actor: { userId: MOD_A, universityId: UNIV_A, role: ROLES.MODERATOR },
    });

    await assert.rejects(
      () =>
        service.getDownloadStream({
          resourceId: videoRes.id,
          actor: { userId: STUDENT_A, universityId: UNIV_A, role: ROLES.STUDENT },
        }),
      (err) => err.code === 'RESOURCE_NOT_DOWNLOADABLE'
    );
  });

  it('supports moderation approve/reject boundaries and fails closed on unconfigured hooks', async () => {
    const { service, storageAdapter, approvedNotifications } = makeHarness();

    const g1 = new mongoose.Types.ObjectId();
    storageAdapter.seedFile(g1, '%PDF-1.7 approve me');
    const pending1 = await service.createResource({
      payload: { courseId: COURSE_A1, type: 'notes', title: 'Approve Me' },
      file: {
        gridFsId: g1,
        fileHash: 'd'.repeat(64),
        filename: 'a.pdf',
        mimeType: 'application/pdf',
        size: 19,
      },
      actor: { userId: STUDENT_A, universityId: UNIV_A, role: ROLES.STUDENT },
    });

    const g2 = new mongoose.Types.ObjectId();
    storageAdapter.seedFile(g2, '%PDF-1.7 reject me');
    const pending2 = await service.createResource({
      payload: { courseId: COURSE_A1, type: 'notes', title: 'Reject Me' },
      file: {
        gridFsId: g2,
        fileHash: 'e'.repeat(64),
        filename: 'r.pdf',
        mimeType: 'application/pdf',
        size: 18,
      },
      actor: { userId: STUDENT_A, universityId: UNIV_A, role: ROLES.STUDENT },
    });

    const queue = await service.listPendingResourcesForModeration({ universityId: UNIV_A });
    assert.equal(queue.items.length, 2);

    const approved = await service.approveResourceForModeration({
      resourceId: pending1.id,
      universityId: UNIV_A,
      actor: { userId: MOD_A, universityId: UNIV_A, role: ROLES.MODERATOR },
    });
    assert.equal(approved.status, 'approved');
    assert.equal(approvedNotifications.length, 1);

    await service.rejectResourceForModeration({
      resourceId: pending2.id,
      universityId: UNIV_A,
    });
    assert.equal(storageAdapter.files.has(String(g2)), false);

    // Unconfigured default Academic/Moderation hooks fail closed with INTEGRATION_NOT_READY.
    const rawStorage = createMemoryStorage();
    const rawService = createLibraryService({
      Resource: createMemoryResourceModel(),
      storageAdapter: rawStorage,
    });

    const g3 = new mongoose.Types.ObjectId();
    rawStorage.seedFile(g3, '%PDF-1.7 roll back');
    await assert.rejects(
      () =>
        rawService.createResource({
          payload: { courseId: COURSE_A1, type: 'notes', title: 'Blocked By Missing Academic' },
          file: {
            gridFsId: g3,
            fileHash: 'f'.repeat(64),
            filename: 'x.pdf',
            mimeType: 'application/pdf',
            size: 18,
          },
          actor: { userId: STUDENT_A, universityId: UNIV_A, role: ROLES.STUDENT },
        }),
      (err) => err.code === 'INTEGRATION_NOT_READY'
    );
    assert.equal(rawStorage.files.has(String(g3)), false);
  });

  it('prevents approval/rejection race conditions from deleting an approved binary', async () => {
    const { Resource, service, storageAdapter } = makeHarness();

    const g1 = new mongoose.Types.ObjectId();
    storageAdapter.seedFile(g1, '%PDF-1.7 race');
    const pending = await service.createResource({
      payload: { courseId: COURSE_A1, type: 'notes', title: 'Concurrent Target' },
      file: {
        gridFsId: g1,
        fileHash: '1'.repeat(63) + 'a',
        filename: 'race.pdf',
        mimeType: 'application/pdf',
        size: 13,
      },
      actor: { userId: STUDENT_A, universityId: UNIV_A, role: ROLES.STUDENT },
    });

    // Simulate race where findOneAndUpdate wins for approve before reject can claim pending state.
    const originalFindOneAndDelete = Resource.findOneAndDelete;
    let rejectPromise;
    let released = false;
    Resource.findOneAndUpdate = new Proxy(Resource.findOneAndUpdate, {
      async apply(target, thisArg, args) {
        const res = await Reflect.apply(target, thisArg, args);
        if (!released) {
          released = true;
          rejectPromise = service.rejectResourceForModeration({
            resourceId: pending.id,
            universityId: UNIV_A,
          });
        }
        return res;
      },
    });

    const approved = await service.approveResourceForModeration({
      resourceId: pending.id,
      universityId: UNIV_A,
      actor: { userId: MOD_A, universityId: UNIV_A, role: ROLES.MODERATOR },
    });
    assert.equal(approved.status, 'approved');
    await assert.rejects(
      () => rejectPromise,
      (err) => err.code === 'INVALID_RESOURCE_STATUS'
    );
    assert.equal(storageAdapter.files.has(String(g1)), true);

    // Reverse race: reject claims pending first; subsequent approve fails cleanly.
    const g2 = new mongoose.Types.ObjectId();
    storageAdapter.seedFile(g2, '%PDF-1.7 race2');
    const pending2 = await service.createResource({
      payload: { courseId: COURSE_A1, type: 'notes', title: 'Reject Wins' },
      file: {
        gridFsId: g2,
        fileHash: '2'.repeat(63) + 'b',
        filename: 'race2.pdf',
        mimeType: 'application/pdf',
        size: 14,
      },
      actor: { userId: STUDENT_A, universityId: UNIV_A, role: ROLES.STUDENT },
    });

    Resource.findOneAndDelete = originalFindOneAndDelete;
    const [approveRes, rejectRes] = await Promise.allSettled([
      service.rejectResourceForModeration({ resourceId: pending2.id, universityId: UNIV_A }),
      service.approveResourceForModeration({
        resourceId: pending2.id,
        universityId: UNIV_A,
        actor: { userId: MOD_A, universityId: UNIV_A, role: ROLES.MODERATOR },
      }),
    ]);
    assert.equal(approveRes.status, 'fulfilled');
    assert.equal(rejectRes.status, 'rejected');
    assert.equal(rejectRes.reason.code, 'RESOURCE_NOT_FOUND');
    assert.equal(storageAdapter.files.has(String(g2)), false);
  });

  it('retains GridFS ownership after ResourceModel.create even if post-approval hook rejects with null/undefined', async () => {
    for (const rejectionValue of [new Error('hook boom'), null, undefined]) {
      const Resource = createMemoryResourceModel();
      const storageAdapter = createMemoryStorage();
      const service = createLibraryService({
        Resource,
        storageAdapter,
        hooks: {
          async verifyCourse() {
            return { _id: COURSE_A1 };
          },
          async onResourceApproved() {
            return Promise.reject(rejectionValue);
          },
        },
      });

      const gid = new mongoose.Types.ObjectId();
      storageAdapter.seedFile(gid, '%PDF-1.7 mod-owned');
      const created = await service.createResource({
        payload: { courseId: COURSE_A1, type: 'notes', title: 'Owned Binary' },
        file: {
          gridFsId: gid,
          fileHash: '7'.repeat(64),
          filename: 'owned.pdf',
          mimeType: 'application/pdf',
          size: 18,
        },
        actor: { userId: MOD_A, universityId: UNIV_A, role: ROLES.MODERATOR },
      });

      assert.equal(created.status, 'approved');
      assert.equal(storageAdapter.files.has(String(gid)), true);
    }
  });

  it('allows idempotent retry of unpublish vector cleanup without republishing', async () => {
    const Resource = createMemoryResourceModel();
    const storageAdapter = createMemoryStorage();
    let cleanupCalls = 0;
    let shouldFail = true;

    const service = createLibraryService({
      Resource,
      storageAdapter,
      hooks: {
        async verifyCourse() {
          return { _id: COURSE_A1 };
        },
        async onResourceUnpublished() {
          cleanupCalls += 1;
          if (shouldFail) {
            throw new Error('Vector DB temporarily unavailable');
          }
        },
      },
    });

    const gid = new mongoose.Types.ObjectId();
    storageAdapter.seedFile(gid, '%PDF-1.7 vector retry');
    const created = await service.createResource({
      payload: { courseId: COURSE_A1, type: 'notes', title: 'Retry Unpublish' },
      file: {
        gridFsId: gid,
        fileHash: '8'.repeat(64),
        filename: 'retry.pdf',
        mimeType: 'application/pdf',
        size: 21,
      },
      actor: { userId: MOD_A, universityId: UNIV_A, role: ROLES.MODERATOR },
    });

    // First unpublish fails during downstream cleanup, but resource is already unpublished (LIB-07).
    await assert.rejects(
      () =>
        service.unpublishResourceForModeration({
          resourceId: created.id,
          universityId: UNIV_A,
          actor: { userId: MOD_A, universityId: UNIV_A, role: ROLES.MODERATOR },
          reason: 'Outdated',
        }),
      /Vector DB temporarily unavailable/
    );
    assert.equal(cleanupCalls, 1);
    const listAfterFirst = await service.listResources({
      query: { page: 1, limit: 10 },
      actor: { userId: STUDENT_A, universityId: UNIV_A, role: ROLES.STUDENT },
    });
    assert.equal(listAfterFirst.items.length, 0);

    // Retry finishes cleanup without republishing.
    shouldFail = false;
    const retried = await service.unpublishResourceForModeration({
      resourceId: created.id,
      universityId: UNIV_A,
      actor: { userId: MOD_A, universityId: UNIV_A, role: ROLES.MODERATOR },
    });
    assert.equal(retried.status, 'unpublished');
    assert.equal(cleanupCalls, 2);

    // Subsequent call after cleanup completion is an idempotent no-op.
    const idempotent = await service.unpublishResourceForModeration({
      resourceId: created.id,
      universityId: UNIV_A,
      actor: { userId: MOD_A, universityId: UNIV_A, role: ROLES.MODERATOR },
    });
    assert.equal(idempotent.status, 'unpublished');
    assert.equal(cleanupCalls, 2);
  });

  it('caps pagination totalPages and hasMore at MAX_RESOURCE_PAGE when >10,000 resources match', async () => {
    const fakeDocs = [
      {
        _id: new mongoose.Types.ObjectId(),
        universityId: UNIV_A,
        courseId: COURSE_A1,
        uploaderId: MOD_A,
        type: 'notes',
        title: 'Page Edge Resource',
        description: '',
        status: 'approved',
        fileName: 'edge.pdf',
        mimeType: 'application/pdf',
        fileSize: 100,
        createdAt: new Date(),
        updatedAt: new Date(),
      },
    ];
    const largeCountModel = {
      find() {
        const chain = {
          sort: () => chain,
          skip: () => chain,
          limit: async () => fakeDocs,
        };
        return chain;
      },
      async countDocuments() {
        return 10005;
      },
    };

    const service = createLibraryService({
      Resource: largeCountModel,
      storageAdapter: createMemoryStorage(),
    });

    const atCap = await service.listResources({
      query: { page: 10000, limit: 1 },
      actor: { userId: STUDENT_A, universityId: UNIV_A, role: ROLES.STUDENT },
    });
    assert.equal(atCap.pagination.total, 10005);
    assert.equal(atCap.pagination.totalPages, 10000);
    assert.equal(atCap.pagination.hasMore, false);

    const beforeCap = await service.listResources({
      query: { page: 9999, limit: 1 },
      actor: { userId: STUDENT_A, universityId: UNIV_A, role: ROLES.STUDENT },
    });
    assert.equal(beforeCap.pagination.totalPages, 10000);
    assert.equal(beforeCap.pagination.hasMore, true);
  });

  it('rejects invalid ObjectIds on moderation methods with VALIDATION_ERROR', async () => {
    const { service } = makeHarness();
    const actor = { userId: MOD_A, universityId: UNIV_A, role: ROLES.MODERATOR };

    for (const op of [
      () =>
        service.approveResourceForModeration({ resourceId: 'bad-id', universityId: UNIV_A, actor }),
      () =>
        service.approveResourceForModeration({
          resourceId: COURSE_A1,
          universityId: 'bad-univ',
          actor,
        }),
      () => service.rejectResourceForModeration({ resourceId: 'bad-id', universityId: UNIV_A }),
      () =>
        service.rejectResourceForModeration({ resourceId: COURSE_A1, universityId: 'bad-univ' }),
      () =>
        service.unpublishResourceForModeration({
          resourceId: 'bad-id',
          universityId: UNIV_A,
          actor,
          reason: 'Outdated',
        }),
    ]) {
      await assert.rejects(op, (err) => err.code === 'VALIDATION_ERROR' && err.statusCode === 400);
    }
  });

  it('allows only one winner when approval and rejection race concurrently', async () => {
    const { Resource, storageAdapter, service } = makeHarness();

    const baseFindOneAndUpdate = Resource.findOneAndUpdate.bind(Resource);
    Resource.findOneAndUpdate = async (filter, update) => {
      await Promise.resolve();
      return baseFindOneAndUpdate(filter, update);
    };

    const g1 = new mongoose.Types.ObjectId();
    storageAdapter.seedFile(g1, '%PDF-1.7\nrace-1');
    const pending1 = await service.createResource({
      payload: { courseId: COURSE_A1, type: 'notes', title: 'Race 1' },
      file: {
        gridFsId: g1,
        fileHash: 'r'.repeat(64),
        filename: 'r1.pdf',
        mimeType: 'application/pdf',
        size: 15,
      },
      actor: { userId: STUDENT_A, universityId: UNIV_A, role: ROLES.STUDENT },
    });

    const race1 = await Promise.allSettled([
      service.approveResourceForModeration({
        resourceId: pending1.id,
        universityId: UNIV_A,
        actor: { userId: MOD_A, universityId: UNIV_A, role: ROLES.MODERATOR },
      }),
      service.rejectResourceForModeration({ resourceId: pending1.id, universityId: UNIV_A }),
    ]);

    assert.equal(race1[0].status, 'fulfilled');
    assert.equal(race1[1].status, 'rejected');
    assert.equal(storageAdapter.files.has(String(g1)), true);

    const g2 = new mongoose.Types.ObjectId();
    storageAdapter.seedFile(g2, '%PDF-1.7\nrace-2');
    const pending2 = await service.createResource({
      payload: { courseId: COURSE_A1, type: 'notes', title: 'Race 2' },
      file: {
        gridFsId: g2,
        fileHash: 's'.repeat(64),
        filename: 'r2.pdf',
        mimeType: 'application/pdf',
        size: 15,
      },
      actor: { userId: STUDENT_A, universityId: UNIV_A, role: ROLES.STUDENT },
    });

    const race2 = await Promise.allSettled([
      service.rejectResourceForModeration({ resourceId: pending2.id, universityId: UNIV_A }),
      service.approveResourceForModeration({
        resourceId: pending2.id,
        universityId: UNIV_A,
        actor: { userId: MOD_A, universityId: UNIV_A, role: ROLES.MODERATOR },
      }),
    ]);

    assert.equal(race2[0].status, 'fulfilled');
    assert.equal(race2[1].status, 'rejected');
    assert.equal(race2[1].reason.code, 'RESOURCE_NOT_FOUND');
    assert.equal(storageAdapter.files.has(String(g2)), false);
  });

  it('uses a durable deleting tombstone when GridFS deletion fails and reconciles aged orphans safely', async () => {
    const { Resource, storageAdapter, service } = makeHarness();
    const gridFsId = new mongoose.Types.ObjectId();
    const fileHash = 'd'.repeat(64);
    storageAdapter.seedFile(gridFsId, '%PDF-1.7\nto-reject');

    const pending = await service.createResource({
      payload: { courseId: COURSE_A1, type: 'notes', title: 'Rejected Upload' },
      file: {
        gridFsId,
        fileHash,
        filename: 'reject.pdf',
        mimeType: 'application/pdf',
        size: 18,
      },
      actor: { userId: STUDENT_A, universityId: UNIV_A, role: ROLES.STUDENT },
    });

    const origDelete = storageAdapter.deleteFile.bind(storageAdapter);
    let failDelete = true;
    storageAdapter.deleteFile = async (id) => {
      if (failDelete) {
        throw new Error('GridFS network hiccup');
      }
      return origDelete(id);
    };

    await assert.rejects(
      () => service.rejectResourceForModeration({ resourceId: pending.id, universityId: UNIV_A }),
      /GridFS network hiccup/
    );

    // Tombstone remains durable with gridFsId, hides resource from reads, and clears fileHash so re-upload works.
    const tombstone = Resource.docs.find((d) => String(d._id) === pending.id);
    assert.equal(tombstone.status, 'deleting');
    assert.equal(String(tombstone.gridFsId), String(gridFsId));
    assert.equal(tombstone.fileHash, undefined);
    await assert.rejects(
      () =>
        service.getResourceById({
          resourceId: pending.id,
          actor: { userId: MOD_A, universityId: UNIV_A, role: ROLES.MODERATOR },
        }),
      (err) => err.statusCode === 404
    );

    // Same content hash can now be uploaded cleanly while GridFS cleanup retries.
    const gReupload = new mongoose.Types.ObjectId();
    storageAdapter.seedFile(gReupload, '%PDF-1.7\nto-reject');
    const reuploaded = await service.createResource({
      payload: { courseId: COURSE_A1, type: 'notes', title: 'Clean Reupload' },
      file: {
        gridFsId: gReupload,
        fileHash,
        filename: 'reupload.pdf',
        mimeType: 'application/pdf',
        size: 18,
      },
      actor: { userId: MOD_A, universityId: UNIV_A, role: ROLES.MODERATOR },
    });
    assert.equal(reuploaded.status, 'approved');

    // Retrying reject completes GridFS deletion and removes tombstone.
    failDelete = false;
    const retryResult = await service.rejectResourceForModeration({
      resourceId: pending.id,
      universityId: UNIV_A,
    });
    assert.equal(retryResult.deleted, true);
    assert.equal(storageAdapter.files.has(String(gridFsId)), false);
    assert.equal(
      Resource.docs.some((d) => String(d._id) === pending.id),
      false
    );

    // Storage reconciliation cleans aged unowned GridFS blobs without touching owned resources.
    const oldUnownedId = new mongoose.Types.ObjectId();
    const tenMinutesAgo = new Date(Date.now() - 10 * 60 * 1000);
    storageAdapter.seedFile(oldUnownedId, '%PDF-1.7\norphan', 'application/pdf', {
      uploadDate: tenMinutesAgo,
    });
    storageAdapter.files.get(String(gReupload)).uploadDate = tenMinutesAgo;

    const report = await service.reconcileLibraryStorage({ graceWindowMs: 60_000, limit: 20 });
    assert.equal(report.orphansCleared, 1);
    assert.equal(storageAdapter.files.has(String(oldUnownedId)), false);
    assert.equal(storageAdapter.files.has(String(gReupload)), true);
  });

  it('recovers committed Resource inserts on ambiguous create errors and never deletes unverified GridFS files', async () => {
    const { Resource, storageAdapter, service } = makeHarness();
    const origCreate = Resource.create.bind(Resource);
    const origFindOne = Resource.findOne.bind(Resource);

    // Case A: MongoDB commits insert before returning network error -> recover committed resource & keep binary.
    const gCommitted = new mongoose.Types.ObjectId();
    storageAdapter.seedFile(gCommitted, '%PDF-1.7\ncommitted');
    Resource.create = async (input) => {
      await origCreate(input);
      throw new Error('ECONNRESET after commit');
    };

    const recovered = await service.createResource({
      payload: { courseId: COURSE_A1, type: 'notes', title: 'Recovered Note' },
      file: {
        gridFsId: gCommitted,
        fileHash: 'c'.repeat(64),
        filename: 'committed.pdf',
        mimeType: 'application/pdf',
        size: 19,
      },
      actor: { userId: STUDENT_A, universityId: UNIV_A, role: ROLES.STUDENT },
    });
    assert.equal(recovered.status, 'pending');
    assert.equal(storageAdapter.files.has(String(gCommitted)), true);

    // Case B: Insert fails and ownership verification query also fails -> preserve GridFS binary.
    const gUncertain = new mongoose.Types.ObjectId();
    storageAdapter.seedFile(gUncertain, '%PDF-1.7\nuncertain');
    Resource.create = async () => {
      throw new Error('Write concern timeout');
    };
    let findOneCallCount = 0;
    Resource.findOne = async (filter) => {
      findOneCallCount += 1;
      if (findOneCallCount >= 2) {
        throw new Error('Topology destroyed');
      }
      return origFindOne(filter);
    };

    await assert.rejects(
      () =>
        service.createResource({
          payload: { courseId: COURSE_A1, type: 'notes', title: 'Uncertain Note' },
          file: {
            gridFsId: gUncertain,
            fileHash: 'u'.repeat(64),
            filename: 'uncertain.pdf',
            mimeType: 'application/pdf',
            size: 19,
          },
          actor: { userId: STUDENT_A, universityId: UNIV_A, role: ROLES.STUDENT },
        }),
      /Write concern timeout/
    );
    assert.equal(storageAdapter.files.has(String(gUncertain)), true);

    // Case C: Ambiguous insert failure with null immediate check MUST still preserve the binary
    // until deferred reconciliation confirms no delayed commit occurred past the ambiguity window.
    Resource.findOne = origFindOne;
    const gUncertainMissing = new mongoose.Types.ObjectId();
    storageAdapter.seedFile(gUncertainMissing, '%PDF-1.7\nuncertain-null', 'application/pdf', {
      uploadDate: new Date(Date.now() - 10 * 60 * 1000),
    });
    const uncertainFile = {
      gridFsId: gUncertainMissing,
      fileHash: 'm'.repeat(64),
      filename: 'missing.pdf',
      mimeType: 'application/pdf',
      size: 16,
    };

    await assert.rejects(
      () =>
        service.createResource({
          payload: { courseId: COURSE_A1, type: 'notes', title: 'Uncertain Missing Note' },
          file: uncertainFile,
          actor: { userId: STUDENT_A, universityId: UNIV_A, role: ROLES.STUDENT },
        }),
      /Write concern timeout/
    );
    assert.equal(uncertainFile.ownershipUncertain, true);
    assert.equal(storageAdapter.files.has(String(gUncertainMissing)), true);

    // Within ambiguity grace window, reconciliation preserves both Case B and Case C.
    const earlyRecon = await service.reconcileLibraryStorage({
      graceWindowMs: 60_000,
      ambiguousGraceWindowMs: 60_000,
    });
    assert.equal(earlyRecon.orphansCleared, 0);
    assert.equal(storageAdapter.files.has(String(gUncertain)), true);
    assert.equal(storageAdapter.files.has(String(gUncertainMissing)), true);

    // Even when grace windows are zero, reconciliation MUST NOT delete binaries whose
    // ownership remains uncertain solely because time elapsed.
    const lateRecon = await service.reconcileLibraryStorage({
      graceWindowMs: 0,
      ambiguousGraceWindowMs: 0,
    });
    assert.equal(lateRecon.orphansCleared, 0);
    assert.equal(lateRecon.preservedUncertain, 2);
    assert.equal(storageAdapter.files.has(String(gUncertain)), true);
    assert.equal(storageAdapter.files.has(String(gUncertainMissing)), true);

    // Competing unique-index winner TOCTOU protection: even if another upload wins
    // (universityId, fileHash), that competing resource may be rejected afterward,
    // freeing the index key so the delayed uncertain insert can still commit.
    const gWinner = new mongoose.Types.ObjectId();
    storageAdapter.seedFile(gWinner, '%PDF-1.7\nwinner-upload');
    Resource.create = origCreate;
    const winnerRes = await service.createResource({
      payload: { courseId: COURSE_A1, type: 'notes', title: 'Unique Hash Winner' },
      file: {
        gridFsId: gWinner,
        fileHash: 'm'.repeat(64),
        filename: 'winner.pdf',
        mimeType: 'application/pdf',
        size: 21,
      },
      actor: { userId: STUDENT_A, universityId: UNIV_A, role: ROLES.STUDENT },
    });

    // Confirmed unowned orphan (never entered ambiguous insert) still cleans up normally,
    // while gUncertainMissing MUST remain preserved despite gWinner holding the hash.
    const gNormalOrphan = new mongoose.Types.ObjectId();
    storageAdapter.seedFile(gNormalOrphan, '%PDF-1.7\nnormal-orphan', 'application/pdf', {
      uploadDate: new Date(Date.now() - 10 * 60 * 1000),
    });

    const winnerActiveRecon = await service.reconcileLibraryStorage({
      graceWindowMs: 60_000,
      limit: 20,
    });
    assert.equal(winnerActiveRecon.orphansCleared, 1);
    assert.equal(winnerActiveRecon.preservedUncertain, 2);
    assert.equal(storageAdapter.files.has(String(gNormalOrphan)), false);
    assert.equal(storageAdapter.files.has(String(gUncertainMissing)), true);
    assert.equal(storageAdapter.files.has(String(gWinner)), true);
    assert.equal(storageAdapter.files.has(String(gUncertain)), true);

    // Moderator rejects competing winner, freeing (UNIV_A, 'm'.repeat(64)),
    // and then the original delayed Resource insertion for gUncertainMissing commits.
    await service.rejectResourceForModeration({
      resourceId: winnerRes.id,
      universityId: UNIV_A,
    });
    assert.equal(storageAdapter.files.has(String(gWinner)), false);

    await origCreate({
      universityId: UNIV_A,
      courseId: COURSE_A1,
      uploaderId: STUDENT_A,
      type: 'notes',
      title: 'Delayed Commit After Competing Rejection',
      fileHash: 'm'.repeat(64),
      gridFsId: gUncertainMissing,
      fileName: 'missing.pdf',
      mimeType: 'application/pdf',
      fileSize: 16,
      status: 'pending',
    });

    const afterDelayedCommitRecon = await service.reconcileLibraryStorage({
      graceWindowMs: 0,
    });
    assert.equal(afterDelayedCommitRecon.orphansCleared, 0);
    assert.equal(afterDelayedCommitRecon.preservedUncertain, 1);
    assert.equal(storageAdapter.files.has(String(gUncertainMissing)), true);
    assert.equal(storageAdapter.files.has(String(gUncertain)), true);

    // Case D: Deterministic Mongoose ValidationError (never written to MongoDB) deletes immediately.
    const validationErr = new Error('Schema failed');
    validationErr.name = 'ValidationError';
    Resource.create = async () => {
      throw validationErr;
    };
    const gValidationFail = new mongoose.Types.ObjectId();
    storageAdapter.seedFile(gValidationFail, '%PDF-1.7\ninvalid');
    await assert.rejects(
      () =>
        service.createResource({
          payload: { courseId: COURSE_A1, type: 'notes', title: 'Validation Failure' },
          file: {
            gridFsId: gValidationFail,
            fileHash: 'x'.repeat(64),
            filename: 'bad.pdf',
            mimeType: 'application/pdf',
            size: 16,
          },
          actor: { userId: STUDENT_A, universityId: UNIV_A, role: ROLES.STUDENT },
        }),
      (err) => err.name === 'ValidationError'
    );
    assert.equal(storageAdapter.files.has(String(gValidationFail)), false);
  });

  it('keeps vectorCleanupPending true until a real AI unpublish hook is registered and runs reconciliation', async () => {
    const Resource = createMemoryResourceModel();
    const storageAdapter = createMemoryStorage();
    const service = createLibraryService({
      Resource,
      storageAdapter,
      hooks: {
        async verifyCourse({ courseId, universityId }) {
          return { _id: courseId, universityId };
        },
      },
    });

    const gId = new mongoose.Types.ObjectId();
    storageAdapter.seedFile(gId, '%PDF-1.7\nai-unpublish');
    const created = await service.createResource({
      payload: { courseId: COURSE_A1, type: 'notes', title: 'AI Resource' },
      file: {
        gridFsId: gId,
        fileHash: 'v'.repeat(64),
        filename: 'ai.pdf',
        mimeType: 'application/pdf',
        size: 22,
      },
      actor: { userId: MOD_A, universityId: UNIV_A, role: ROLES.MODERATOR },
    });

    // Placeholder hook leaves vectorCleanupPending: true and returns explicit pending_hook status.
    const unpublished = await service.unpublishResourceForModeration({
      resourceId: created.id,
      universityId: UNIV_A,
      actor: { userId: MOD_A, universityId: UNIV_A, role: ROLES.MODERATOR },
    });
    assert.equal(unpublished.status, 'unpublished');
    assert.equal(unpublished.vectorCleanupStatus, 'pending_hook');
    assert.equal(Resource.docs[0].vectorCleanupPending, true);

    await service.reconcilePendingVectorCleanups();
    assert.equal(Resource.docs[0].vectorCleanupPending, true);

    // Wiring Module 6 hook enables reconciliation to complete pending vector cleanups.
    const cleanedIds = [];
    service.registerHooks({
      async onResourceUnpublished({ resource }) {
        cleanedIds.push(String(resource._id));
      },
    });

    const reconcileResult = await service.reconcilePendingVectorCleanups();
    assert.equal(reconcileResult.succeeded, 1);
    assert.deepEqual(cleanedIds, [created.id]);
    assert.equal(Resource.docs[0].vectorCleanupPending, false);
  });

  it('protects active in-flight uploads from storage reconciliation even with zero grace window', async () => {
    const Resource = createMemoryResourceModel();
    const storageAdapter = createMemoryStorage();
    let notifyVerifyStarted;
    const verifyStarted = new Promise((resolve) => {
      notifyVerifyStarted = resolve;
    });
    let allowVerifyFinish;
    const verifyGate = new Promise((resolve) => {
      allowVerifyFinish = resolve;
    });

    const service = createLibraryService({
      Resource,
      storageAdapter,
      hooks: {
        async verifyCourse({ courseId, universityId }) {
          notifyVerifyStarted();
          await verifyGate;
          return { _id: courseId, universityId };
        },
      },
    });

    const agedUploadDate = new Date(Date.now() - 60 * 60 * 1000);
    const activeFileId = new mongoose.Types.ObjectId();
    storageAdapter.seedFile(activeFileId, '%PDF-1.7\nin-flight', 'application/pdf', {
      uploadDate: agedUploadDate,
    });

    const createPromise = service.createResource({
      payload: { courseId: COURSE_A1, type: 'notes', title: 'Slow In-Flight Upload' },
      file: {
        gridFsId: activeFileId,
        fileHash: 'a'.repeat(63) + '1',
        filename: 'inflight.pdf',
        mimeType: 'application/pdf',
        size: 20,
      },
      actor: { userId: STUDENT_A, universityId: UNIV_A, role: ROLES.STUDENT },
    });

    await verifyStarted;
    assert.equal(service.isUploadActive(activeFileId), true);

    // Competing reconciler runs with graceWindowMs: 0 while createResource is still awaiting verifyCourse.
    const duringUpload = await service.reconcileLibraryStorage({ graceWindowMs: 0, limit: 10 });
    assert.equal(duringUpload.orphansCleared, 0);
    assert.equal(storageAdapter.files.has(String(activeFileId)), true);

    allowVerifyFinish();
    const created = await createPromise;
    assert.equal(created.status, 'pending');
    assert.equal(service.isUploadActive(activeFileId), false);

    // Subsequent reconciliation sees the persisted owner and still keeps the binary.
    const afterCreate = await service.reconcileLibraryStorage({ graceWindowMs: 0, limit: 10 });
    assert.equal(afterCreate.orphansCleared, 0);
    assert.equal(storageAdapter.files.has(String(activeFileId)), true);
  });

  it('preserves binary when delayed Resource insert commits after an ambiguous timeout and immediate null check', async () => {
    const Resource = createMemoryResourceModel();
    const storageAdapter = createMemoryStorage();
    const origCreate = Resource.create.bind(Resource);

    const service = createLibraryService({
      Resource,
      storageAdapter,
      hooks: {
        async verifyCourse({ courseId, universityId }) {
          return { _id: courseId, universityId };
        },
      },
    });

    let delayedCommitTimer;
    Resource.create = async (input) => {
      delayedCommitTimer = setTimeout(() => {
        void origCreate(input);
      }, 20);
      throw new Error('MongoNetworkTimeoutError: socket timed out');
    };

    const gDelayed = new mongoose.Types.ObjectId();
    storageAdapter.seedFile(gDelayed, '%PDF-1.7\ndelayed-commit', 'application/pdf', {
      uploadDate: new Date(Date.now() - 20 * 60 * 1000),
    });
    const stagedFile = {
      gridFsId: gDelayed,
      fileHash: 'b'.repeat(63) + '2',
      filename: 'delayed.pdf',
      mimeType: 'application/pdf',
      size: 25,
    };

    await assert.rejects(
      () =>
        service.createResource({
          payload: { courseId: COURSE_A1, type: 'notes', title: 'Delayed Commit' },
          file: stagedFile,
          actor: { userId: STUDENT_A, universityId: UNIV_A, role: ROLES.STUDENT },
        }),
      /MongoNetworkTimeoutError/
    );

    assert.equal(stagedFile.ownershipUncertain, true);
    assert.equal(storageAdapter.files.has(String(gDelayed)), true);

    // discardStagedUpload refuses to delete uncertain binary.
    const discardRes = await service.discardStagedUpload(stagedFile);
    assert.equal(discardRes.deleted, false);
    assert.equal(storageAdapter.files.has(String(gDelayed)), true);

    // Delayed MongoDB write finishes committing 20ms later.
    await new Promise((resolve) => setTimeout(resolve, 40));
    clearTimeout(delayedCommitTimer);
    assert.equal(Resource.docs.length, 1);

    // Competing reconciliation re-verifies ownership, finds delayed owner, and keeps binary forever.
    const recon = await service.reconcileLibraryStorage({
      graceWindowMs: 0,
      ambiguousGraceWindowMs: 0,
    });
    assert.equal(recon.orphansCleared, 0);
    assert.equal(storageAdapter.files.has(String(gDelayed)), true);
  });

  it('snapshots vector cleanup hook configuration before awaiting so mid-flight registration does not clear pending flag', async () => {
    const Resource = createMemoryResourceModel();
    const storageAdapter = createMemoryStorage();
    const service = createLibraryService({
      Resource,
      storageAdapter,
      hooks: {
        async verifyCourse({ courseId, universityId }) {
          return { _id: courseId, universityId };
        },
      },
    });

    const gid = new mongoose.Types.ObjectId();
    storageAdapter.seedFile(gid, '%PDF-1.7\nhook-race');
    const approved = await service.createResource({
      payload: { courseId: COURSE_A1, type: 'notes', title: 'Hook Race Resource' },
      file: {
        gridFsId: gid,
        fileHash: 'c'.repeat(63) + '3',
        filename: 'race-hook.pdf',
        mimeType: 'application/pdf',
        size: 20,
      },
      actor: { userId: MOD_A, universityId: UNIV_A, role: ROLES.MODERATOR },
    });

    const aiCleaned = [];
    const origLoggerInfo = logger.info;
    // Register real AI hook DURING execution of the unconfigured default placeholder hook
    // (after the pre-call hook snapshot, before returning from unpublishResourceForModeration).
    logger.info = (message, meta) => {
      origLoggerInfo.call(logger, message, meta);
      if (String(message).includes('vector-cleanup hook not configured yet')) {
        service.registerHooks({
          async onResourceUnpublished({ resource }) {
            aiCleaned.push(String(resource._id));
          },
        });
      }
    };

    let result;
    try {
      result = await service.unpublishResourceForModeration({
        resourceId: approved.id,
        universityId: UNIV_A,
        actor: { userId: MOD_A, universityId: UNIV_A, role: ROLES.MODERATOR },
      });
    } finally {
      logger.info = origLoggerInfo;
    }

    assert.equal(result.status, 'unpublished');
    assert.equal(result.vectorCleanupStatus, 'pending_hook');
    assert.equal(Resource.docs[0].vectorCleanupPending, true);
    assert.equal(aiCleaned.length, 0);

    // Next reconciliation invokes the newly registered real AI hook and completes cleanup.
    const recon = await service.reconcilePendingVectorCleanups();
    assert.equal(recon.succeeded, 1);
    assert.deepEqual(aiCleaned, [approved.id]);
    assert.equal(Resource.docs[0].vectorCleanupPending, false);
  });

  it('paginates orphan reconciliation via _id cursor so leading owned files never starve later orphans', async () => {
    const Resource = createMemoryResourceModel();
    const storageAdapter = createMemoryStorage();
    const service = createLibraryService({
      Resource,
      storageAdapter,
      hooks: {
        async verifyCourse({ courseId, universityId }) {
          return { _id: courseId, universityId };
        },
      },
    });

    const tenMinutesAgo = new Date(Date.now() - 10 * 60 * 1000);
    // Use monotonic ObjectIds where leading 7 candidates are owned, 8th is orphan,
    // 9th..10th are owned, and 11th is a second orphan.
    const orderedIds = Array.from({ length: 11 }, (_, idx) => {
      const suffix = idx.toString(16).padStart(4, '0');
      return new mongoose.Types.ObjectId(`675f0000000000000001${suffix}`);
    });

    for (let i = 0; i < orderedIds.length; i += 1) {
      const gridFsId = orderedIds[i];
      storageAdapter.seedFile(gridFsId, `%PDF-1.7\nitem-${i}`, 'application/pdf', {
        uploadDate: tenMinutesAgo,
      });

      const isOrphan = i === 7 || i === 10;
      if (!isOrphan) {
        await service.createResource({
          payload: { courseId: COURSE_A1, type: 'notes', title: `Owned ${i}` },
          file: {
            gridFsId,
            fileHash: `${i.toString(16)}`.repeat(64).slice(0, 64),
            filename: `owned-${i}.pdf`,
            mimeType: 'application/pdf',
            size: 20,
          },
          actor: { userId: STUDENT_A, universityId: UNIV_A, role: ROLES.STUDENT },
        });
      }
    }

    // With batch limit=3 and maxOrphans=1, cursor must advance past the 7 owned candidates
    // across 3 batches and clear the 1st orphan, returning nextCursor for continuation.
    const firstPass = await service.reconcileLibraryStorage({
      graceWindowMs: 60_000,
      limit: 3,
      maxOrphans: 1,
    });
    assert.equal(firstPass.orphansCleared, 1);
    assert.equal(storageAdapter.files.has(String(orderedIds[7])), false);
    assert.equal(storageAdapter.files.has(String(orderedIds[10])), true);
    assert.ok(firstPass.nextCursor);

    const secondPass = await service.reconcileLibraryStorage({
      graceWindowMs: 60_000,
      limit: 3,
      maxOrphans: 1,
      afterId: firstPass.nextCursor,
    });
    assert.equal(secondPass.orphansCleared, 1);
    assert.equal(storageAdapter.files.has(String(orderedIds[10])), false);

    // Third pass confirms cursor advances cleanly to exhaustion (`nextCursor: null`).
    const thirdPass = secondPass.nextCursor
      ? await service.reconcileLibraryStorage({
          graceWindowMs: 60_000,
          limit: 3,
          maxOrphans: 1,
          afterId: secondPass.nextCursor,
        })
      : secondPass;
    assert.equal(thirdPass.orphansCleared, 0);
    assert.equal(thirdPass.nextCursor, null);

    for (let i = 0; i < orderedIds.length; i += 1) {
      if (i !== 7 && i !== 10) {
        assert.equal(storageAdapter.files.has(String(orderedIds[i])), true);
      }
    }
  });

  it('persists durable post-approval delivery outbox state, retries failures idempotently, and prevents duplicate hook execution', async () => {
    const Resource = createMemoryResourceModel();
    const storageAdapter = createMemoryStorage();
    let shouldFailHook = true;
    let hookInvocations = 0;
    let releaseConcurrentHook;
    let concurrentGate = null;

    const service = createLibraryService({
      Resource,
      storageAdapter,
      approvalDeliveryLockTtlMs: 5000,
      hooks: {
        async verifyCourse({ courseId, universityId }) {
          return { _id: courseId, universityId };
        },
        async onResourceApproved() {
          hookInvocations += 1;
          if (concurrentGate) {
            await concurrentGate;
          }
          if (shouldFailHook) {
            throw new Error('AI indexing queue unavailable');
          }
        },
      },
    });

    const gid = new mongoose.Types.ObjectId();
    storageAdapter.seedFile(gid, '%PDF-1.7\napproval-outbox');
    const pending = await service.createResource({
      payload: { courseId: COURSE_A1, type: 'notes', title: 'Outbox Delivery Note' },
      file: {
        gridFsId: gid,
        fileHash: 'o'.repeat(63) + '9',
        filename: 'outbox.pdf',
        mimeType: 'application/pdf',
        size: 25,
      },
      actor: { userId: STUDENT_A, universityId: UNIV_A, role: ROLES.STUDENT },
    });

    // Approval commits even when onResourceApproved fails, leaving durable pending retry state.
    const approved = await service.approveResourceForModeration({
      resourceId: pending.id,
      universityId: UNIV_A,
      actor: { userId: MOD_A, universityId: UNIV_A, role: ROLES.MODERATOR },
    });
    assert.equal(approved.status, 'approved');
    assert.equal(hookInvocations, 1);
    assert.equal(Resource.docs[0].approvalDeliveryPending, true);
    assert.equal(Resource.docs[0].approvalDeliveryState, 'pending');
    assert.equal(Resource.docs[0].approvalDeliveryAttempts, 1);
    assert.match(Resource.docs[0].approvalDeliveryLastError, /AI indexing queue unavailable/);

    // Subsequent approve call rejects without repeating approval transition or delivery.
    await assert.rejects(
      () =>
        service.approveResourceForModeration({
          resourceId: pending.id,
          universityId: UNIV_A,
          actor: { userId: MOD_A, universityId: UNIV_A, role: ROLES.MODERATOR },
        }),
      (err) => err.code === 'INVALID_RESOURCE_STATUS'
    );
    assert.equal(hookInvocations, 1);

    // Concurrent retry + batch reconciliation while hook succeeds only executes the hook once.
    shouldFailHook = false;
    concurrentGate = new Promise((resolve) => {
      releaseConcurrentHook = resolve;
    });
    const retryPromise = service.retryApprovalDelivery({
      resourceId: pending.id,
      universityId: UNIV_A,
      actor: { userId: MOD_A, universityId: UNIV_A, role: ROLES.MODERATOR },
    });
    const batchPromise = service.reconcilePendingApprovalDeliveries({ limit: 10 });
    await Promise.resolve();
    releaseConcurrentHook();
    const [retryRes, batchRes] = await Promise.all([retryPromise, batchPromise]);

    assert.equal(hookInvocations, 2);
    assert.equal(retryRes.approvalDeliveryStatus, 'completed');
    assert.equal(batchRes.succeeded, 0);
    assert.equal(Resource.docs[0].approvalDeliveryPending, false);
    assert.equal(Resource.docs[0].approvalDeliveryState, 'completed');
    assert.ok(Resource.docs[0].approvalDeliveredAt instanceof Date);

    // Repeating retry or batch reconciliation after completion is an idempotent no-op.
    const secondRetry = await service.retryApprovalDelivery({
      resourceId: pending.id,
      universityId: UNIV_A,
      actor: { userId: MOD_A, universityId: UNIV_A, role: ROLES.MODERATOR },
    });
    assert.equal(secondRetry.approvalDeliveryStatus, 'completed');
    const secondBatch = await service.reconcilePendingApprovalDeliveries({ limit: 10 });
    assert.equal(secondBatch.processed, 0);
    assert.equal(hookInvocations, 2);
  });

  it('preserves durable approval when outbox claim or completion persistence fails transiently', async () => {
    const Resource = createMemoryResourceModel();
    const storageAdapter = createMemoryStorage();
    const origFindOneAndUpdate = Resource.findOneAndUpdate.bind(Resource);
    let failMode = null;
    let hookCalls = 0;

    Resource.findOneAndUpdate = async (filter, update, options) => {
      if (failMode === 'claim' && update?.$set?.approvalDeliveryState === 'delivering') {
        throw new Error('Transient claim DB timeout');
      }
      if (failMode === 'complete' && update?.$set?.approvalDeliveryState === 'completed') {
        throw new Error('Transient completion persist error');
      }
      return origFindOneAndUpdate(filter, update, options);
    };

    const service = createLibraryService({
      Resource,
      storageAdapter,
      hooks: {
        async verifyCourse({ courseId, universityId }) {
          return { _id: courseId, universityId };
        },
        async onResourceApproved() {
          hookCalls += 1;
        },
      },
    });

    // Case 1: claim findOneAndUpdate fails during auto-approved upload -> createResource still succeeds.
    failMode = 'claim';
    const gMod = new mongoose.Types.ObjectId();
    storageAdapter.seedFile(gMod, '%PDF-1.7\nclaim-fail-upload');
    const modCreated = await service.createResource({
      payload: { courseId: COURSE_A1, type: 'notes', title: 'Claim Failure Upload' },
      file: {
        gridFsId: gMod,
        fileHash: 'k'.repeat(63) + '1',
        filename: 'claim-fail.pdf',
        mimeType: 'application/pdf',
        size: 25,
      },
      actor: { userId: MOD_A, universityId: UNIV_A, role: ROLES.MODERATOR },
    });
    assert.equal(modCreated.status, 'approved');
    assert.equal(hookCalls, 0);
    assert.equal(Resource.docs[0].approvalDeliveryPending, true);
    assert.equal(Resource.docs[0].approvalDeliveryState, 'pending');

    // Recovery after DB stabilizes succeeds without repeating approval.
    failMode = null;
    const recoveredBatch = await service.reconcilePendingApprovalDeliveries({ limit: 10 });
    assert.equal(recoveredBatch.succeeded, 1);
    assert.equal(hookCalls, 1);
    assert.equal(Resource.docs[0].approvalDeliveryPending, false);
    assert.equal(Resource.docs[0].approvalDeliveryState, 'completed');

    // Case 2: claim fail during approveResourceForModeration, then hook succeeds while completion DB fails.
    const gStud = new mongoose.Types.ObjectId();
    storageAdapter.seedFile(gStud, '%PDF-1.7\ncomplete-fail-approve');
    const studPending = await service.createResource({
      payload: { courseId: COURSE_A1, type: 'notes', title: 'Complete Failure Approve' },
      file: {
        gridFsId: gStud,
        fileHash: 'l'.repeat(63) + '2',
        filename: 'complete-fail.pdf',
        mimeType: 'application/pdf',
        size: 28,
      },
      actor: { userId: STUDENT_A, universityId: UNIV_A, role: ROLES.STUDENT },
    });

    failMode = 'claim';
    const approved = await service.approveResourceForModeration({
      resourceId: studPending.id,
      universityId: UNIV_A,
      actor: { userId: MOD_A, universityId: UNIV_A, role: ROLES.MODERATOR },
    });
    assert.equal(approved.status, 'approved');
    assert.equal(hookCalls, 1);
    assert.equal(Resource.docs[1].approvalDeliveryPending, true);
    assert.equal(Resource.docs[1].approvalDeliveryState, 'pending');

    // Approval transition cannot repeat, and retry hits completion persistence error separately.
    await assert.rejects(
      () =>
        service.approveResourceForModeration({
          resourceId: studPending.id,
          universityId: UNIV_A,
          actor: { userId: MOD_A, universityId: UNIV_A, role: ROLES.MODERATOR },
        }),
      (err) => err.code === 'INVALID_RESOURCE_STATUS'
    );

    failMode = 'complete';
    const persistFailedRetry = await service.retryApprovalDelivery({
      resourceId: studPending.id,
      universityId: UNIV_A,
      actor: { userId: MOD_A, universityId: UNIV_A, role: ROLES.MODERATOR },
    });
    assert.equal(hookCalls, 2);
    assert.equal(persistFailedRetry.approvalDeliveryStatus, 'completion_persist_failed');
    assert.equal(Resource.docs[1].approvalDeliveryPending, true);
    assert.equal(Resource.docs[1].approvalDeliveryState, 'pending');
    // Hook succeeded, so approvalDeliveryLastError was NOT polluted with a hook error.
    assert.equal(Resource.docs[1].approvalDeliveryLastError, undefined);

    // Concurrent final retries converge idempotently once DB persistence succeeds.
    failMode = null;
    const [r1, r2] = await Promise.all([
      service.retryApprovalDelivery({
        resourceId: studPending.id,
        universityId: UNIV_A,
        actor: { userId: MOD_A, universityId: UNIV_A, role: ROLES.MODERATOR },
      }),
      service.reconcilePendingApprovalDeliveries({ limit: 10 }),
    ]);
    assert.equal(hookCalls, 3);
    assert.equal(r1.approvalDeliveryStatus, 'completed');
    assert.equal(r2.succeeded, 0);
    assert.equal(Resource.docs[1].approvalDeliveryState, 'completed');
  });

  it('recovers stale delivering approval locks without head-of-line blocking or stealing active locks', async () => {
    const Resource = createMemoryResourceModel();
    const storageAdapter = createMemoryStorage();
    const deliveredIds = [];
    let releaseSlowHook;
    const slowHookGate = new Promise((resolve) => {
      releaseSlowHook = resolve;
    });
    let pauseOnId = null;

    const service = createLibraryService({
      Resource,
      storageAdapter,
      approvalDeliveryLockTtlMs: 5000,
      hooks: {
        async onResourceApproved({ resource }) {
          deliveredIds.push(String(resource._id));
          if (String(resource._id) === pauseOnId) {
            await slowHookGate;
          }
        },
      },
    });

    const now = Date.now();
    const activeLock1 = new mongoose.Types.ObjectId();
    const activeLock2 = new mongoose.Types.ObjectId();
    const staleLockId = new mongoose.Types.ObjectId();
    const readyPendingId = new mongoose.Types.ObjectId();

    Resource.docs.push(
      {
        _id: activeLock1,
        universityId: UNIV_A,
        courseId: COURSE_A1,
        uploaderId: STUDENT_A,
        type: 'notes',
        title: 'Fresh Lock 1',
        status: 'approved',
        approvalDeliveryPending: true,
        approvalDeliveryState: 'delivering',
        approvalDeliveringAt: new Date(now - 500),
        updatedAt: new Date(now - 10_000),
      },
      {
        _id: activeLock2,
        universityId: UNIV_A,
        courseId: COURSE_A1,
        uploaderId: STUDENT_A,
        type: 'notes',
        title: 'Fresh Lock 2',
        status: 'approved',
        approvalDeliveryPending: true,
        approvalDeliveryState: 'delivering',
        approvalDeliveringAt: new Date(now - 500),
        updatedAt: new Date(now - 9_000),
      },
      {
        _id: staleLockId,
        universityId: UNIV_A,
        courseId: COURSE_A1,
        uploaderId: STUDENT_A,
        type: 'notes',
        title: 'Crashed Worker Lock',
        status: 'approved',
        approvalDeliveryPending: true,
        approvalDeliveryState: 'delivering',
        approvalDeliveringAt: new Date(now - 20_000),
        approvalDeliveryAttempts: 1,
        updatedAt: new Date(now - 8_000),
      },
      {
        _id: readyPendingId,
        universityId: UNIV_A,
        courseId: COURSE_A1,
        uploaderId: STUDENT_A,
        type: 'notes',
        title: 'Pending Behind Active Locks',
        status: 'approved',
        approvalDeliveryPending: true,
        approvalDeliveryState: 'pending',
        updatedAt: new Date(now - 7_000),
      }
    );

    // Run concurrent reconciliation passes on limit: 2 while staleLockId is paused mid-delivery.
    pauseOnId = String(staleLockId);
    const workerA = service.reconcilePendingApprovalDeliveries({ limit: 2 });
    const workerB = service.reconcilePendingApprovalDeliveries({ limit: 2 });
    await Promise.resolve();
    releaseSlowHook();

    const [resA, resB] = await Promise.all([workerA, workerB]);
    assert.equal(resA.succeeded + resB.succeeded, 2);

    // Expired lock and pending item behind unexpired locks both ran once; unexpired locks were untouched.
    assert.deepEqual(deliveredIds.sort(), [String(staleLockId), String(readyPendingId)].sort());
    assert.equal(
      Resource.docs.find((d) => String(d._id) === String(activeLock1)).approvalDeliveryState,
      'delivering'
    );
    assert.equal(
      Resource.docs.find((d) => String(d._id) === String(activeLock2)).approvalDeliveryState,
      'delivering'
    );
    assert.equal(
      Resource.docs.find((d) => String(d._id) === String(staleLockId)).approvalDeliveryState,
      'completed'
    );
    assert.equal(
      Resource.docs.find((d) => String(d._id) === String(readyPendingId)).approvalDeliveryState,
      'completed'
    );
  });

  it('clamps oversized reconciliation limits to 500 and pins nextCursor before transient candidate failures', async () => {
    const Resource = createMemoryResourceModel();
    const storageAdapter = createMemoryStorage();
    const tenMinutesAgo = new Date(Date.now() - 10 * 60 * 1000);

    // 1. Test limit: 600 vs adapter 500-item page cap across 502 aged items (501 owned, last orphan).
    const largeIds = Array.from(
      { length: 502 },
      (_, idx) =>
        new mongoose.Types.ObjectId(`675f0000000000000002${idx.toString(16).padStart(4, '0')}`)
    );
    for (let i = 0; i < largeIds.length; i += 1) {
      const id = largeIds[i];
      storageAdapter.seedFile(id, '%PDF-1.7\ncap-item', 'application/pdf', {
        uploadDate: tenMinutesAgo,
      });
      if (i < 501) {
        Resource.docs.push({
          _id: new mongoose.Types.ObjectId(),
          universityId: UNIV_A,
          courseId: COURSE_A1,
          uploaderId: STUDENT_A,
          type: 'notes',
          title: `Owned Large ${i}`,
          status: 'approved',
          gridFsId: id,
          fileHash: i.toString(16).padStart(64, '0'),
        });
      }
    }

    const baseList = storageAdapter.listUploadCandidatesOlderThan.bind(storageAdapter);
    const service = createLibraryService({
      Resource,
      storageAdapter: {
        ...storageAdapter,
        async listUploadCandidatesOlderThan({ olderThan, afterId, limit = 100 } = {}) {
          return baseList({ olderThan, afterId, limit: Math.min(limit, 500) });
        },
      },
    });

    const cappedPass = await service.reconcileLibraryStorage({ graceWindowMs: 60_000, limit: 600 });
    assert.equal(cappedPass.orphansCleared, 1);
    assert.equal(cappedPass.scannedCandidates, 502);
    assert.equal(cappedPass.nextCursor, null);
    assert.equal(storageAdapter.files.has(String(largeIds[501])), false);

    // 2. Test failed candidate -> later success in same run -> resume cleanly without skipping failed candidate.
    const Resource2 = createMemoryResourceModel();
    const storage2 = createMemoryStorage();
    const seenFindOneGridFs = [];
    const seqIds = Array.from(
      { length: 5 },
      (_, idx) =>
        new mongoose.Types.ObjectId(`675f0000000000000003${idx.toString(16).padStart(4, '0')}`)
    );

    for (let i = 0; i < seqIds.length; i += 1) {
      storage2.seedFile(seqIds[i], `%PDF-1.7\nseq-${i}`, 'application/pdf', {
        uploadDate: tenMinutesAgo,
      });
      if (i === 0 || i === 1 || i === 4) {
        Resource2.docs.push({
          _id: new mongoose.Types.ObjectId(),
          universityId: UNIV_A,
          courseId: COURSE_A1,
          uploaderId: STUDENT_A,
          type: 'notes',
          title: `Owned Seq ${i}`,
          status: 'approved',
          gridFsId: seqIds[i],
          fileHash: (i + 1).toString(16).padStart(64, 'a'),
        });
      }
    }

    const origFindOne = Resource2.findOne.bind(Resource2);
    Resource2.findOne = async (filter) => {
      if (filter?.gridFsId) {
        seenFindOneGridFs.push(String(filter.gridFsId));
      }
      return origFindOne(filter);
    };

    const origDel2 = storage2.deleteFile.bind(storage2);
    let failOnId2 = true;
    storage2.deleteFile = async (id) => {
      if (failOnId2 && String(id) === String(seqIds[2])) {
        throw new Error('Transient delete failure on candidate 2');
      }
      return origDel2(id);
    };

    const service2 = createLibraryService({ Resource: Resource2, storageAdapter: storage2 });
    const pass1 = await service2.reconcileLibraryStorage({ graceWindowMs: 60_000, limit: 10 });
    assert.equal(pass1.failedCandidates, 1);
    assert.equal(pass1.orphansCleared, 1); // Cleared seqIds[3] after seqIds[2] failed.
    assert.equal(storage2.files.has(String(seqIds[2])), true);
    assert.equal(storage2.files.has(String(seqIds[3])), false);
    // Resumable cursor stays pinned at seqIds[1] (right before failed seqIds[2]), preserving progress past 0 and 1.
    assert.equal(String(pass1.nextCursor), String(seqIds[1]));

    seenFindOneGridFs.length = 0;
    failOnId2 = false;
    const pass2 = await service2.reconcileLibraryStorage({
      graceWindowMs: 60_000,
      limit: 10,
      afterId: pass1.nextCursor,
    });
    assert.equal(pass2.failedCandidates, 0);
    assert.equal(pass2.orphansCleared, 1);
    assert.equal(pass2.nextCursor, null);
    assert.equal(storage2.files.has(String(seqIds[2])), false);
    // Candidates 0 and 1 were NOT re-examined; candidate 2 WAS retried cleanly.
    assert.equal(seenFindOneGridFs.includes(String(seqIds[0])), false);
    assert.equal(seenFindOneGridFs.includes(String(seqIds[1])), false);
    assert.equal(seenFindOneGridFs.includes(String(seqIds[2])), true);
  });

  it('prevents superseded stale delivery locks from overwriting newer worker state and handles non-standard rejection values', async () => {
    const Resource = createMemoryResourceModel();
    const storageAdapter = createMemoryStorage();
    let releaseFirstWorker;
    const firstWorkerGate = new Promise((resolve) => {
      releaseFirstWorker = resolve;
    });
    let callNum = 0;

    const service = createLibraryService({
      Resource,
      storageAdapter,
      approvalDeliveryLockTtlMs: 25,
      hooks: {
        async verifyCourse({ courseId, universityId }) {
          return { _id: courseId, universityId };
        },
        async onResourceApproved() {
          callNum += 1;
          if (callNum === 1) {
            await firstWorkerGate;
            return;
          }
          if (callNum === 2) {
            // Worker B fails with a null-prototype object that throws on String(err) coercion.
            const nonStandardErr = Object.create(null);
            throw nonStandardErr;
          }
        },
      },
    });

    const gid = new mongoose.Types.ObjectId();
    storageAdapter.seedFile(gid, '%PDF-1.7\nfenced-lock');
    const pending = await service.createResource({
      payload: { courseId: COURSE_A1, type: 'notes', title: 'Lock Fencing Resource' },
      file: {
        gridFsId: gid,
        fileHash: 'f'.repeat(63) + '7',
        filename: 'fence.pdf',
        mimeType: 'application/pdf',
        size: 18,
      },
      actor: { userId: STUDENT_A, universityId: UNIV_A, role: ROLES.STUDENT },
    });

    // Approve transitions synchronously to approved, while Worker A pauses inside onResourceApproved past TTL.
    const approvePromise = service.approveResourceForModeration({
      resourceId: pending.id,
      universityId: UNIV_A,
      actor: { userId: MOD_A, universityId: UNIV_A, role: ROLES.MODERATOR },
    });
    await new Promise((resolve) => setTimeout(resolve, 40));

    // Worker B steals the expired lock, fails with non-standard rejection, and resets state to pending cleanly.
    const workerB = await service.retryApprovalDelivery({
      resourceId: pending.id,
      universityId: UNIV_A,
      actor: { userId: MOD_A, universityId: UNIV_A, role: ROLES.MODERATOR },
    });
    assert.equal(workerB.approvalDeliveryStatus, 'pending_retry');
    assert.equal(Resource.docs[0].approvalDeliveryState, 'pending');
    assert.equal(Resource.docs[0].approvalDeliveryPending, true);
    assert.equal(Resource.docs[0].approvalDeliveryLastError, 'Unknown error');

    // Now Worker A wakes up and tries Step 2 completion persistence: fence rejects it without overwriting Worker B!
    releaseFirstWorker();
    const approved = await approvePromise;
    assert.equal(approved.status, 'approved');
    assert.equal(Resource.docs[0].approvalDeliveryState, 'pending');
    assert.equal(Resource.docs[0].approvalDeliveryPending, true);

    // Worker C succeeds on next reconciliation retry.
    const workerC = await service.reconcilePendingApprovalDeliveries({ limit: 10 });
    assert.equal(workerC.succeeded, 1);
    assert.equal(Resource.docs[0].approvalDeliveryState, 'completed');
  });

  it('preserves nextCursor when maxOrphans breaks mid-way through a partial GridFS page', async () => {
    const Resource = createMemoryResourceModel();
    const storageAdapter = createMemoryStorage();
    const service = createLibraryService({ Resource, storageAdapter });
    const aged = new Date(Date.now() - 10 * 60 * 1000);

    const ids = Array.from(
      { length: 3 },
      (_, idx) =>
        new mongoose.Types.ObjectId(`675f0000000000000004${idx.toString(16).padStart(4, '0')}`)
    );
    storageAdapter.seedFile(ids[0], '%PDF-1.7\nowned-0', 'application/pdf', { uploadDate: aged });
    Resource.docs.push({
      _id: new mongoose.Types.ObjectId(),
      universityId: UNIV_A,
      courseId: COURSE_A1,
      uploaderId: STUDENT_A,
      type: 'notes',
      title: 'Owned Head',
      status: 'approved',
      gridFsId: ids[0],
      fileHash: '9'.repeat(64),
    });
    storageAdapter.seedFile(ids[1], '%PDF-1.7\norphan-1', 'application/pdf', { uploadDate: aged });
    storageAdapter.seedFile(ids[2], '%PDF-1.7\norphan-2', 'application/pdf', { uploadDate: aged });

    // Page length 3 < batchLimit 10, but maxOrphans: 1 stops at ids[1], leaving ids[2] unexamined.
    const first = await service.reconcileLibraryStorage({
      graceWindowMs: 60_000,
      limit: 10,
      maxOrphans: 1,
    });
    assert.equal(first.orphansCleared, 1);
    assert.equal(storageAdapter.files.has(String(ids[1])), false);
    assert.equal(storageAdapter.files.has(String(ids[2])), true);
    assert.equal(String(first.nextCursor), String(ids[1]));

    const second = await service.reconcileLibraryStorage({
      graceWindowMs: 60_000,
      limit: 10,
      maxOrphans: 1,
      afterId: first.nextCursor,
    });
    assert.equal(second.orphansCleared, 1);
    assert.equal(storageAdapter.files.has(String(ids[2])), false);
    assert.equal(second.nextCursor, null);
  });

  it('bounds examined reconciliation candidates separately across owned batches without re-scanning', async () => {
    const Resource = createMemoryResourceModel();
    const storageAdapter = createMemoryStorage();
    const aged = new Date(Date.now() - 10 * 60 * 1000);
    const seenOwnerLookups = [];

    const origFindOne = Resource.findOne.bind(Resource);
    Resource.findOne = async (filter) => {
      if (filter?.gridFsId) {
        seenOwnerLookups.push(String(filter.gridFsId));
      }
      return origFindOne(filter);
    };

    // Seed 15 owned files followed by 2 orphans (17 total).
    const allIds = Array.from(
      { length: 17 },
      (_, idx) =>
        new mongoose.Types.ObjectId(`675f0000000000000005${idx.toString(16).padStart(4, '0')}`)
    );
    for (let i = 0; i < allIds.length; i += 1) {
      storageAdapter.seedFile(allIds[i], `%PDF-1.7\nbudget-${i}`, 'application/pdf', {
        uploadDate: aged,
      });
      if (i < 15) {
        Resource.docs.push({
          _id: new mongoose.Types.ObjectId(),
          universityId: UNIV_A,
          courseId: COURSE_A1,
          uploaderId: STUDENT_A,
          type: 'notes',
          title: `Owned Budget ${i}`,
          status: 'approved',
          gridFsId: allIds[i],
          fileHash: `e${i.toString(16).padStart(63, '0')}`,
        });
      }
    }

    const service = createLibraryService({ Resource, storageAdapter });
    const pass1 = await service.reconcileLibraryStorage({
      graceWindowMs: 60_000,
      limit: 5,
      maxOrphans: 5,
      maxCandidates: 8,
    });
    assert.equal(pass1.scannedCandidates, 8);
    assert.equal(pass1.orphansCleared, 0);
    assert.equal(String(pass1.nextCursor), String(allIds[7]));
    assert.equal(seenOwnerLookups.length, 8);

    seenOwnerLookups.length = 0;
    const pass2 = await service.reconcileLibraryStorage({
      graceWindowMs: 60_000,
      limit: 5,
      maxOrphans: 5,
      maxCandidates: 12,
      afterId: pass1.nextCursor,
    });
    assert.equal(pass2.scannedCandidates, 9);
    assert.equal(pass2.orphansCleared, 2);
    assert.equal(pass2.nextCursor, null);
    assert.equal(storageAdapter.files.has(String(allIds[15])), false);
    assert.equal(storageAdapter.files.has(String(allIds[16])), false);
    // Owned files from pass1 were never re-examined in pass2.
    for (let i = 0; i < 8; i += 1) {
      assert.equal(seenOwnerLookups.includes(String(allIds[i])), false);
    }

    // Default maxCandidates bounds large all-owned runs even when orphansCleared stays 0.
    const BulkResource = createMemoryResourceModel();
    const bulkStorage = createMemoryStorage();
    for (let i = 0; i < 250; i += 1) {
      const id = new mongoose.Types.ObjectId(
        `675f0000000000000006${i.toString(16).padStart(4, '0')}`
      );
      bulkStorage.seedFile(id, '%PDF-1.7\nbulk', 'application/pdf', { uploadDate: aged });
      BulkResource.docs.push({
        _id: new mongoose.Types.ObjectId(),
        universityId: UNIV_A,
        courseId: COURSE_A1,
        uploaderId: STUDENT_A,
        type: 'notes',
        title: `Bulk Owned ${i}`,
        status: 'approved',
        gridFsId: id,
        fileHash: `d${i.toString(16).padStart(63, '0')}`,
      });
    }
    const bulkService = createLibraryService({
      Resource: BulkResource,
      storageAdapter: bulkStorage,
    });
    const bulkPass1 = await bulkService.reconcileLibraryStorage({
      graceWindowMs: 60_000,
      limit: 50,
    });
    assert.equal(bulkPass1.scannedCandidates, 200);
    assert.equal(bulkPass1.orphansCleared, 0);
    assert.ok(bulkPass1.nextCursor);

    const bulkPass2 = await bulkService.reconcileLibraryStorage({
      graceWindowMs: 60_000,
      limit: 50,
      afterId: bulkPass1.nextCursor,
    });
    assert.equal(bulkPass2.scannedCandidates, 50);
    assert.equal(bulkPass2.nextCursor, null);
  });

  it('returns completed in retryApprovalDelivery when another worker finishes before claim acquisition', async () => {
    const Resource = createMemoryResourceModel();
    const storageAdapter = createMemoryStorage();
    const service = createLibraryService({
      Resource,
      storageAdapter,
      hooks: {
        async verifyCourse({ courseId, universityId }) {
          return { _id: courseId, universityId };
        },
        async onResourceApproved() {},
      },
    });

    const gid = new mongoose.Types.ObjectId();
    storageAdapter.seedFile(gid, '%PDF-1.7\nretry-race');
    const pending = await service.createResource({
      payload: { courseId: COURSE_A1, type: 'notes', title: 'Retry Completion Race' },
      file: {
        gridFsId: gid,
        fileHash: 'r'.repeat(63) + '1',
        filename: 'retry-race.pdf',
        mimeType: 'application/pdf',
        size: 18,
      },
      actor: { userId: STUDENT_A, universityId: UNIV_A, role: ROLES.STUDENT },
    });

    // Simulate failed initial delivery awaiting retry.
    const approved = await Resource.findOneAndUpdate(
      { _id: pending.id, universityId: UNIV_A },
      {
        $set: {
          status: 'approved',
          approvalDeliveryPending: true,
          approvalDeliveryState: 'pending',
          approvalDeliveryAttempts: 1,
        },
      }
    );
    assert.equal(approved.status, 'approved');

    // Race 1: Concurrent worker finishes delivery just before Worker B executes its claim update.
    const origFindOneAndUpdate = Resource.findOneAndUpdate.bind(Resource);
    let injectCompletedOnce = true;
    Resource.findOneAndUpdate = async (filter, update, options) => {
      if (
        injectCompletedOnce &&
        filter?.status === 'approved' &&
        filter?.approvalDeliveryPending === true &&
        update?.$set?.approvalDeliveryState === 'delivering'
      ) {
        injectCompletedOnce = false;
        await origFindOneAndUpdate(
          { _id: pending.id, universityId: UNIV_A },
          {
            $set: {
              approvalDeliveryPending: false,
              approvalDeliveryState: 'completed',
              approvalDeliveredAt: new Date(),
            },
          }
        );
      }
      return origFindOneAndUpdate(filter, update, options);
    };

    const completedRace = await service.retryApprovalDelivery({
      resourceId: pending.id,
      universityId: UNIV_A,
      actor: { userId: MOD_A, universityId: UNIV_A, role: ROLES.MODERATOR },
    });
    assert.equal(completedRace.approvalDeliveryStatus, 'completed');

    // Race 2: Concurrent worker holds an active unexpired 'delivering' claim -> returns 'in_progress'.
    const activeGid = new mongoose.Types.ObjectId();
    storageAdapter.seedFile(activeGid, '%PDF-1.7\nin-progress-race');
    const activePending = await service.createResource({
      payload: { courseId: COURSE_A1, type: 'notes', title: 'Retry Active Race' },
      file: {
        gridFsId: activeGid,
        fileHash: 'r'.repeat(63) + '2',
        filename: 'active-race.pdf',
        mimeType: 'application/pdf',
        size: 20,
      },
      actor: { userId: STUDENT_A, universityId: UNIV_A, role: ROLES.STUDENT },
    });
    await origFindOneAndUpdate(
      { _id: activePending.id, universityId: UNIV_A },
      {
        $set: {
          status: 'approved',
          approvalDeliveryPending: true,
          approvalDeliveryState: 'pending',
        },
      }
    );
    let injectDeliveringOnce = true;
    Resource.findOneAndUpdate = async (filter, update, options) => {
      if (
        injectDeliveringOnce &&
        filter?.status === 'approved' &&
        filter?.approvalDeliveryPending === true &&
        update?.$set?.approvalDeliveryState === 'delivering'
      ) {
        injectDeliveringOnce = false;
        await origFindOneAndUpdate(
          { _id: activePending.id, universityId: UNIV_A },
          {
            $set: {
              approvalDeliveryPending: true,
              approvalDeliveryState: 'delivering',
              approvalDeliveringAt: new Date(),
            },
          }
        );
      }
      return origFindOneAndUpdate(filter, update, options);
    };

    const inProgressRace = await service.retryApprovalDelivery({
      resourceId: activePending.id,
      universityId: UNIV_A,
      actor: { userId: MOD_A, universityId: UNIV_A, role: ROLES.MODERATOR },
    });
    assert.equal(inProgressRace.approvalDeliveryStatus, 'in_progress');
  });

  it('prevents concurrent or zombie post-approval vector writes from surviving unpublish cleanup', async () => {
    const Resource = createMemoryResourceModel();
    const storageAdapter = createMemoryStorage();
    const vectorStore = new Set();
    let releaseFirstApproveHook;
    let firstApproveGate = new Promise((resolve) => {
      releaseFirstApproveHook = resolve;
    });
    let approveCallCount = 0;
    let failCleanupOnce = false;

    const service = createLibraryService({
      Resource,
      storageAdapter,
      approvalDeliveryLockTtlMs: 30,
      hooks: {
        async verifyCourse({ courseId, universityId }) {
          return { _id: courseId, universityId };
        },
        async onResourceApproved({ resource }) {
          approveCallCount += 1;
          if (approveCallCount <= 2) {
            await firstApproveGate;
          }
          vectorStore.add(String(resource._id));
        },
        async onResourceUnpublished({ resource }) {
          if (failCleanupOnce) {
            failCleanupOnce = false;
            throw new Error('Transient vector store outage');
          }
          vectorStore.delete(String(resource._id));
        },
      },
    });

    // Scenario A: Worker 1 is paused in onResourceApproved while Worker 2 unpublishes;
    // Worker 1 then writes vectors late and triggers compensating cleanup without leaving dirty state.
    const gidA = new mongoose.Types.ObjectId();
    storageAdapter.seedFile(gidA, '%PDF-1.7\ncleanup-race-a');
    const resA = await service.createResource({
      payload: { courseId: COURSE_A1, type: 'notes', title: 'Race Cleanup A' },
      file: {
        gridFsId: gidA,
        fileHash: 'c'.repeat(63) + '1',
        filename: 'race-a.pdf',
        mimeType: 'application/pdf',
        size: 19,
      },
      actor: { userId: STUDENT_A, universityId: UNIV_A, role: ROLES.STUDENT },
    });

    const approvePromiseA = service.approveResourceForModeration({
      resourceId: resA.id,
      universityId: UNIV_A,
      actor: { userId: MOD_A, universityId: UNIV_A, role: ROLES.MODERATOR },
    });
    await Promise.resolve();

    const unpublishResA = await service.unpublishResourceForModeration({
      resourceId: resA.id,
      universityId: UNIV_A,
      actor: { userId: MOD_A, universityId: UNIV_A, role: ROLES.MODERATOR },
      reason: 'Copyright claim',
    });
    assert.equal(unpublishResA.status, 'unpublished');
    assert.equal(unpublishResA.vectorCleanupStatus, 'pending_cleanup');
    assert.equal(Resource.docs[0].vectorCleanupPending, true);

    releaseFirstApproveHook();
    await approvePromiseA;

    assert.equal(vectorStore.has(resA.id), false);
    assert.equal(Resource.docs[0].vectorCleanupPending, false);
    assert.equal(Resource.docs[0].approvalDeliveryPending, false);
    assert.equal(Resource.docs[0].approvalDeliveryState, 'not_applicable');

    // Scenario B: Zombie Worker 1 resumes AFTER TTL expiry & reconcilePendingVectorCleanups already ran;
    // compensating cleanup fails once, keeping vectorCleanupPending true until next reconcile retry clears vectors.
    firstApproveGate = new Promise((resolve) => {
      releaseFirstApproveHook = resolve;
    });
    const gidB = new mongoose.Types.ObjectId();
    storageAdapter.seedFile(gidB, '%PDF-1.7\ncleanup-race-b');
    const resB = await service.createResource({
      payload: { courseId: COURSE_A1, type: 'notes', title: 'Race Cleanup B' },
      file: {
        gridFsId: gidB,
        fileHash: 'c'.repeat(63) + '2',
        filename: 'race-b.pdf',
        mimeType: 'application/pdf',
        size: 19,
      },
      actor: { userId: STUDENT_A, universityId: UNIV_A, role: ROLES.STUDENT },
    });

    const approvePromiseB = service.approveResourceForModeration({
      resourceId: resB.id,
      universityId: UNIV_A,
      actor: { userId: MOD_A, universityId: UNIV_A, role: ROLES.MODERATOR },
    });
    await new Promise((resolve) => setTimeout(resolve, 45));

    await service.unpublishResourceForModeration({
      resourceId: resB.id,
      universityId: UNIV_A,
      actor: { userId: MOD_A, universityId: UNIV_A, role: ROLES.MODERATOR },
      reason: 'Delayed cleanup reconcile',
    });
    let docB = Resource.docs.find((d) => String(d._id) === resB.id);
    assert.equal(docB.vectorCleanupPending, false);

    failCleanupOnce = true;
    releaseFirstApproveHook();
    await approvePromiseB;

    docB = Resource.docs.find((d) => String(d._id) === resB.id);
    // Late vector write happened while compensating cleanup failed: durable flag must stay true!
    assert.equal(vectorStore.has(resB.id), true);
    assert.equal(docB.vectorCleanupPending, true);

    const reconB = await service.reconcilePendingVectorCleanups({ limit: 10 });
    assert.equal(reconB.succeeded, 1);
    docB = Resource.docs.find((d) => String(d._id) === resB.id);
    assert.equal(vectorStore.has(resB.id), false);
    assert.equal(docB.vectorCleanupPending, false);

    // Scenario C: Dormant pending delivery is cancelled when unpublished so reconcilePendingApprovalDeliveries skips it.
    const gidC = new mongoose.Types.ObjectId();
    storageAdapter.seedFile(gidC, '%PDF-1.7\ncleanup-race-c');
    const resC = await service.createResource({
      payload: { courseId: COURSE_A1, type: 'notes', title: 'Dormant Delivery Unpublish' },
      file: {
        gridFsId: gidC,
        fileHash: 'c'.repeat(63) + '3',
        filename: 'race-c.pdf',
        mimeType: 'application/pdf',
        size: 19,
      },
      actor: { userId: STUDENT_A, universityId: UNIV_A, role: ROLES.STUDENT },
    });
    await Resource.findOneAndUpdate(
      { _id: resC.id, universityId: UNIV_A },
      {
        $set: {
          status: 'approved',
          approvalDeliveryPending: true,
          approvalDeliveryState: 'pending',
        },
      }
    );
    const prevApproveCalls = approveCallCount;
    await service.unpublishResourceForModeration({
      resourceId: resC.id,
      universityId: UNIV_A,
      actor: { userId: MOD_A, universityId: UNIV_A, role: ROLES.MODERATOR },
    });
    const docC = Resource.docs.find((d) => String(d._id) === resC.id);
    assert.equal(docC.approvalDeliveryPending, false);
    assert.equal(docC.approvalDeliveryState, 'not_applicable');

    const reconApproval = await service.reconcilePendingApprovalDeliveries({ limit: 10 });
    assert.equal(reconApproval.processed, 0);
    assert.equal(approveCallCount, prevApproveCalls);
  });

  it('handles simultaneous unpublish, concurrent cleanup workers, ABA re-arming, active delivery reconcile, and DB/cleanup failures', async () => {
    const Resource = createMemoryResourceModel();
    const storageAdapter = createMemoryStorage();
    const vectorStore = new Set();
    let unpublishHookCount = 0;
    let releasePauseUnpublish;
    let pauseUnpublishGate = null;
    let failCleanupError = false;
    let approveHookGate = null;
    let releaseApproveHook;
    let receivedFencing = null;

    const service = createLibraryService({
      Resource,
      storageAdapter,
      approvalDeliveryLockTtlMs: 25,
      hooks: {
        async verifyCourse({ courseId, universityId }) {
          return { _id: courseId, universityId };
        },
        async onResourceApproved({ resource, fencing }) {
          receivedFencing = fencing;
          if (approveHookGate) {
            await approveHookGate;
          }
          vectorStore.add(String(resource._id));
        },
        async onResourceUnpublished({ resource }) {
          unpublishHookCount += 1;
          if (pauseUnpublishGate) {
            await pauseUnpublishGate;
          }
          if (failCleanupError) {
            throw new Error('Vector cleanup endpoint unreachable');
          }
          vectorStore.delete(String(resource._id));
        },
      },
    });

    // 1. Simultaneous unpublish calls + cleanup hook failure and retry:
    const g1 = new mongoose.Types.ObjectId();
    storageAdapter.seedFile(g1, '%PDF-1.7\nsim-unpub');
    const pending1 = await service.createResource({
      payload: { courseId: COURSE_A1, type: 'notes', title: 'Simultaneous Unpublish' },
      file: {
        gridFsId: g1,
        fileHash: 's'.repeat(63) + '1',
        filename: 'sim-unpub.pdf',
        mimeType: 'application/pdf',
        size: 19,
      },
      actor: { userId: STUDENT_A, universityId: UNIV_A, role: ROLES.STUDENT },
    });
    await service.approveResourceForModeration({
      resourceId: pending1.id,
      universityId: UNIV_A,
      actor: { userId: MOD_A, universityId: UNIV_A, role: ROLES.MODERATOR },
    });
    assert.equal(receivedFencing.approvalDeliveryVersion, 1);
    assert.equal(vectorStore.has(pending1.id), true);

    failCleanupError = true;
    const [uErr1, uErr2] = await Promise.allSettled([
      service.unpublishResourceForModeration({
        resourceId: pending1.id,
        universityId: UNIV_A,
        actor: { userId: MOD_A, universityId: UNIV_A, role: ROLES.MODERATOR },
      }),
      service.unpublishResourceForModeration({
        resourceId: pending1.id,
        universityId: UNIV_A,
        actor: { userId: MOD_A, universityId: UNIV_A, role: ROLES.MODERATOR },
      }),
    ]);
    assert.equal(uErr1.status, 'rejected');
    assert.equal(uErr2.status, 'rejected');
    let d1 = Resource.docs.find((d) => String(d._id) === pending1.id);
    assert.equal(d1.status, 'unpublished');
    assert.equal(d1.vectorCleanupPending, true);
    assert.equal(d1.vectorCleanupVersion, 1);

    // Retry cleanup via two simultaneous reconcilePendingVectorCleanups workers:
    failCleanupError = false;
    const [rec1, rec2] = await Promise.all([
      service.reconcilePendingVectorCleanups({ limit: 10 }),
      service.reconcilePendingVectorCleanups({ limit: 10 }),
    ]);
    assert.equal(rec1.succeeded + rec2.succeeded, 1);
    d1 = Resource.docs.find((d) => String(d._id) === pending1.id);
    assert.equal(d1.vectorCleanupPending, false);
    assert.equal(vectorStore.has(pending1.id), false);

    // Subsequent simultaneous unpublish calls after cleanup already completed stay idempotent:
    const [idemp1, idemp2] = await Promise.all([
      service.unpublishResourceForModeration({
        resourceId: pending1.id,
        universityId: UNIV_A,
        actor: { userId: MOD_A, universityId: UNIV_A, role: ROLES.MODERATOR },
      }),
      service.unpublishResourceForModeration({
        resourceId: pending1.id,
        universityId: UNIV_A,
        actor: { userId: MOD_A, universityId: UNIV_A, role: ROLES.MODERATOR },
      }),
    ]);
    assert.equal(idemp1.vectorCleanupStatus, 'completed');
    assert.equal(idemp2.vectorCleanupStatus, 'completed');

    // 2. ABA lost-update guard: Cleanup Worker 1 runs onResourceUnpublished (v1),
    // pauses while stale Worker A recreates vectors and bumps vectorCleanupVersion -> 2;
    // Cleanup Worker 1 finishing with observed v1 must NOT clear vectorCleanupPending!
    const g2 = new mongoose.Types.ObjectId();
    storageAdapter.seedFile(g2, '%PDF-1.7\naba-guard');
    const pending2 = await service.createResource({
      payload: { courseId: COURSE_A1, type: 'notes', title: 'ABA Vector Guard' },
      file: {
        gridFsId: g2,
        fileHash: 's'.repeat(63) + '2',
        filename: 'aba.pdf',
        mimeType: 'application/pdf',
        size: 19,
      },
      actor: { userId: STUDENT_A, universityId: UNIV_A, role: ROLES.STUDENT },
    });
    approveHookGate = new Promise((resolve) => {
      releaseApproveHook = resolve;
    });
    const slowApprove2 = service.approveResourceForModeration({
      resourceId: pending2.id,
      universityId: UNIV_A,
      actor: { userId: MOD_A, universityId: UNIV_A, role: ROLES.MODERATOR },
    });
    await Promise.resolve();

    // Unpublish transitions status -> unpublished (vectorCleanupVersion: 1),
    // then Worker B pauses inside onResourceUnpublished before trying to finalize.
    pauseUnpublishGate = new Promise((resolve) => {
      releasePauseUnpublish = resolve;
    });
    const stalledUnpub = service.unpublishResourceForModeration({
      resourceId: pending2.id,
      universityId: UNIV_A,
      actor: { userId: MOD_A, universityId: UNIV_A, role: ROLES.MODERATOR },
    });
    await new Promise((resolve) => setTimeout(resolve, 40));

    // Reconcile worker sees vectorCleanupPending: true; let both cleanup hooks pause, then make
    // stale Worker A recreate vectors while compensating cleanup temporarily fails (arms v2):
    const reconcilePromise = service.reconcilePendingVectorCleanups({ limit: 10 });
    await Promise.resolve();

    failCleanupError = true;
    pauseUnpublishGate = null;
    releaseApproveHook();
    await slowApprove2;

    let d2 = Resource.docs.find((d) => String(d._id) === pending2.id);
    assert.equal(d2.vectorCleanupPending, true);
    assert.equal(d2.vectorCleanupVersion, 2);

    // Release earlier cleanup workers holding observedCleanupVersion === 1:
    // Because version is now 2, neither stalled cleanup worker clears vectorCleanupPending!
    failCleanupError = false;
    releasePauseUnpublish();
    const [stalledUnpubRes, reconcileRes] = await Promise.all([stalledUnpub, reconcilePromise]);
    assert.equal(stalledUnpubRes.vectorCleanupStatus, 'pending_cleanup');
    assert.equal(reconcileRes.succeeded, 0);
    d2 = Resource.docs.find((d) => String(d._id) === pending2.id);
    assert.equal(d2.vectorCleanupPending, true);

    // Final retry with version 2 deletes recreated vectors cleanly:
    const finalRecon = await service.reconcilePendingVectorCleanups({ limit: 10 });
    assert.equal(finalRecon.succeeded, 1);
    d2 = Resource.docs.find((d) => String(d._id) === pending2.id);
    assert.equal(d2.vectorCleanupPending, false);
    assert.equal(vectorStore.has(pending2.id), false);

    // 3. Reconciling while unexpired approval delivery is active keeps vectorCleanupPending true:
    const g3 = new mongoose.Types.ObjectId();
    storageAdapter.seedFile(g3, '%PDF-1.7\nactive-recon');
    const serviceLongTtl = createLibraryService({
      Resource,
      storageAdapter,
      approvalDeliveryLockTtlMs: 5000,
      hooks: {
        async verifyCourse({ courseId, universityId }) {
          return { _id: courseId, universityId };
        },
        async onResourceApproved({ resource }) {
          if (approveHookGate) {
            await approveHookGate;
          }
          vectorStore.add(String(resource._id));
        },
        async onResourceUnpublished({ resource }) {
          vectorStore.delete(String(resource._id));
        },
      },
    });
    const pending3 = await serviceLongTtl.createResource({
      payload: { courseId: COURSE_A1, type: 'notes', title: 'Active Delivery Reconcile' },
      file: {
        gridFsId: g3,
        fileHash: 's'.repeat(63) + '3',
        filename: 'active-recon.pdf',
        mimeType: 'application/pdf',
        size: 19,
      },
      actor: { userId: STUDENT_A, universityId: UNIV_A, role: ROLES.STUDENT },
    });
    approveHookGate = new Promise((resolve) => {
      releaseApproveHook = resolve;
    });
    const activeApprove = serviceLongTtl.approveResourceForModeration({
      resourceId: pending3.id,
      universityId: UNIV_A,
      actor: { userId: MOD_A, universityId: UNIV_A, role: ROLES.MODERATOR },
    });
    await Promise.resolve();

    const activeUnpub = await serviceLongTtl.unpublishResourceForModeration({
      resourceId: pending3.id,
      universityId: UNIV_A,
      actor: { userId: MOD_A, universityId: UNIV_A, role: ROLES.MODERATOR },
    });
    assert.equal(activeUnpub.vectorCleanupStatus, 'pending_cleanup');

    const duringActiveRecon = await serviceLongTtl.reconcilePendingVectorCleanups({ limit: 10 });
    assert.equal(duringActiveRecon.succeeded, 0);
    let d3 = Resource.docs.find((d) => String(d._id) === pending3.id);
    assert.equal(d3.vectorCleanupPending, true);
    assert.equal(d3.approvalDeliveryState, 'delivering');

    releaseApproveHook();
    await activeApprove;
    d3 = Resource.docs.find((d) => String(d._id) === pending3.id);
    assert.equal(d3.vectorCleanupPending, false);
    assert.equal(vectorStore.has(pending3.id), false);

    // 4. DB failure on completion update combined with concurrent unpublish:
    const g4 = new mongoose.Types.ObjectId();
    storageAdapter.seedFile(g4, '%PDF-1.7\ndb-fail-unpub');
    const pending4 = await serviceLongTtl.createResource({
      payload: { courseId: COURSE_A1, type: 'notes', title: 'Step2 DB Failure Race' },
      file: {
        gridFsId: g4,
        fileHash: 's'.repeat(63) + '4',
        filename: 'db-fail-unpub.pdf',
        mimeType: 'application/pdf',
        size: 19,
      },
      actor: { userId: STUDENT_A, universityId: UNIV_A, role: ROLES.STUDENT },
    });
    approveHookGate = new Promise((resolve) => {
      releaseApproveHook = resolve;
    });
    const step2FailApprove = serviceLongTtl.approveResourceForModeration({
      resourceId: pending4.id,
      universityId: UNIV_A,
      actor: { userId: MOD_A, universityId: UNIV_A, role: ROLES.MODERATOR },
    });
    await Promise.resolve();

    await serviceLongTtl.unpublishResourceForModeration({
      resourceId: pending4.id,
      universityId: UNIV_A,
      actor: { userId: MOD_A, universityId: UNIV_A, role: ROLES.MODERATOR },
    });

    const origFindOneAndUpdate = Resource.findOneAndUpdate.bind(Resource);
    let failStep2Once = true;
    Resource.findOneAndUpdate = async (filter, update, options) => {
      if (failStep2Once && update?.$set?.approvalDeliveryState === 'completed') {
        failStep2Once = false;
        throw new Error('Primary replica stepdown');
      }
      return origFindOneAndUpdate(filter, update, options);
    };
    releaseApproveHook();
    await step2FailApprove;
    Resource.findOneAndUpdate = origFindOneAndUpdate;

    const d4 = Resource.docs.find((d) => String(d._id) === pending4.id);
    assert.equal(d4.status, 'unpublished');
    assert.equal(d4.vectorCleanupPending, false);
    assert.equal(vectorStore.has(pending4.id), false);
    assert.ok(unpublishHookCount >= 5);
  });
});
