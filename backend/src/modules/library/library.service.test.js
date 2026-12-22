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

  it('supports optional forRequestId with fail-closed verifyRequest hook, isolation, course consistency, serialization, and approval handoff', async () => {
    const REQ_A1 = '675f00000000000000000101';
    const REQ_A2 = '675f00000000000000000102';
    const REQ_OTHER_COURSE = '675f00000000000000000103';
    const REQ_OTHER_UNIV = '675f00000000000000000104';
    const REQ_REMOVED = '675f00000000000000000105';
    const COURSE_A2 = '675f00000000000000000019';

    // 1. Fail closed with 503 INTEGRATION_NOT_READY when verifyRequest is unconfigured.
    const baseHarness = makeHarness();
    const gUnconfigured = new mongoose.Types.ObjectId();
    baseHarness.storageAdapter.seedFile(gUnconfigured, '%PDF-1.7\nunwired-req');
    await assert.rejects(
      () =>
        baseHarness.service.createResource({
          payload: {
            courseId: COURSE_A1,
            type: 'notes',
            title: 'Request Hook Unwired',
            forRequestId: REQ_A1,
          },
          file: {
            gridFsId: gUnconfigured,
            fileHash: 'w'.repeat(63) + '1',
            filename: 'unwired.pdf',
            mimeType: 'application/pdf',
            size: 19,
          },
          actor: { userId: STUDENT_A, universityId: UNIV_A, role: ROLES.STUDENT },
        }),
      (err) => err.statusCode === 503 && err.code === 'INTEGRATION_NOT_READY'
    );
    assert.equal(baseHarness.storageAdapter.files.has(String(gUnconfigured)), false);

    // Omitted and explicit null forRequestId do not require verifyRequest.
    const gOmitted = new mongoose.Types.ObjectId();
    baseHarness.storageAdapter.seedFile(gOmitted, '%PDF-1.7\nomitted-req');
    const createdOmitted = await baseHarness.service.createResource({
      payload: { courseId: COURSE_A1, type: 'notes', title: 'Without Request' },
      file: {
        gridFsId: gOmitted,
        fileHash: 'w'.repeat(63) + '2',
        filename: 'omitted.pdf',
        mimeType: 'application/pdf',
        size: 19,
      },
      actor: { userId: MOD_A, universityId: UNIV_A, role: ROLES.MODERATOR },
    });
    assert.equal(createdOmitted.forRequestId, null);
    assert.equal(baseHarness.approvedNotifications.length, 1);
    assert.equal(baseHarness.approvedNotifications[0].resource.forRequestId, null);

    const gExplicitNull = new mongoose.Types.ObjectId();
    baseHarness.storageAdapter.seedFile(gExplicitNull, '%PDF-1.7\nnull-req');
    const createdNull = await baseHarness.service.createResource({
      payload: {
        courseId: COURSE_A1,
        type: 'notes',
        title: 'Explicit Null Request',
        forRequestId: null,
      },
      file: {
        gridFsId: gExplicitNull,
        fileHash: 'w'.repeat(63) + '3',
        filename: 'null.pdf',
        mimeType: 'application/pdf',
        size: 16,
      },
      actor: { userId: STUDENT_A, universityId: UNIV_A, role: ROLES.STUDENT },
    });
    assert.equal(createdNull.forRequestId, null);

    // 2. Wire verifyRequest via registerHooks and seed request records.
    const Resource = createMemoryResourceModel();
    const storageAdapter = createMemoryStorage();
    const approvedEvents = [];
    const requestsDb = new Map([
      [
        REQ_A1,
        {
          _id: REQ_A1,
          universityId: UNIV_A,
          courseId: COURSE_A1,
          status: 'open',
          isRemoved: false,
        },
      ],
      [
        REQ_A2,
        {
          _id: REQ_A2,
          universityId: UNIV_A,
          courseId: COURSE_A1,
          status: 'open',
          isRemoved: false,
        },
      ],
      [
        REQ_OTHER_COURSE,
        {
          _id: REQ_OTHER_COURSE,
          universityId: UNIV_A,
          courseId: COURSE_A2,
          status: 'open',
          isRemoved: false,
        },
      ],
      [
        REQ_OTHER_UNIV,
        {
          _id: REQ_OTHER_UNIV,
          universityId: UNIV_B,
          courseId: COURSE_A1,
          status: 'open',
          isRemoved: false,
        },
      ],
      [
        REQ_REMOVED,
        {
          _id: REQ_REMOVED,
          universityId: UNIV_A,
          courseId: COURSE_A1,
          status: 'open',
          isRemoved: true,
        },
      ],
    ]);

    const service = createLibraryService({
      Resource,
      storageAdapter,
      hooks: {
        async verifyCourse({ courseId, universityId }) {
          if (String(courseId) === COURSE_A1 && String(universityId) === UNIV_A) {
            return { _id: courseId, universityId };
          }
          const err = new Error('Course not found');
          err.statusCode = 404;
          err.code = 'COURSE_NOT_FOUND';
          throw err;
        },
        async onResourceApproved(event) {
          approvedEvents.push(event);
        },
      },
    });

    const verifyCalls = [];
    service.registerHooks({
      async verifyRequest({ requestId, universityId, courseId }) {
        verifyCalls.push({ requestId, universityId, courseId });
        return requestsDb.get(String(requestId)) || null;
      },
    });

    // Reject invalid ObjectId passed directly to service and clean up staged file.
    const gBadId = new mongoose.Types.ObjectId();
    storageAdapter.seedFile(gBadId, '%PDF-1.7\nbad-req-id');
    await assert.rejects(
      () =>
        service.createResource({
          payload: {
            courseId: COURSE_A1,
            type: 'notes',
            title: 'Bad Request ID',
            forRequestId: 'not-a-valid-object-id',
          },
          file: {
            gridFsId: gBadId,
            fileHash: 'w'.repeat(63) + '4',
            filename: 'bad.pdf',
            mimeType: 'application/pdf',
            size: 18,
          },
          actor: { userId: STUDENT_A, universityId: UNIV_A, role: ROLES.STUDENT },
        }),
      (err) => err.code === 'VALIDATION_ERROR' && err.statusCode === 400
    );
    assert.equal(storageAdapter.files.has(String(gBadId)), false);

    // Reject nonexistent request and removed request.
    for (const missingReqId of ['675f00000000000000009999', REQ_REMOVED]) {
      const gMissing = new mongoose.Types.ObjectId();
      storageAdapter.seedFile(gMissing, '%PDF-1.7\nmissing-req');
      await assert.rejects(
        () =>
          service.createResource({
            payload: {
              courseId: COURSE_A1,
              type: 'notes',
              title: 'Missing Request Target',
              forRequestId: missingReqId,
            },
            file: {
              gridFsId: gMissing,
              fileHash: 'w'.repeat(63) + '5',
              filename: 'missing.pdf',
              mimeType: 'application/pdf',
              size: 19,
            },
            actor: { userId: STUDENT_A, universityId: UNIV_A, role: ROLES.STUDENT },
          }),
        (err) => err.code === 'REQUEST_NOT_FOUND' && err.statusCode === 404
      );
      assert.equal(storageAdapter.files.has(String(gMissing)), false);
    }

    // Reject cross-university request association (ignores any spoofed universityId).
    const gCrossUniv = new mongoose.Types.ObjectId();
    storageAdapter.seedFile(gCrossUniv, '%PDF-1.7\ncross-univ');
    await assert.rejects(
      () =>
        service.createResource({
          payload: {
            universityId: UNIV_B,
            courseId: COURSE_A1,
            type: 'notes',
            title: 'Cross University Request',
            forRequestId: REQ_OTHER_UNIV,
          },
          file: {
            gridFsId: gCrossUniv,
            fileHash: 'w'.repeat(63) + '6',
            filename: 'cross.pdf',
            mimeType: 'application/pdf',
            size: 19,
          },
          actor: { userId: STUDENT_A, universityId: UNIV_A, role: ROLES.STUDENT },
        }),
      (err) => err.code === 'REQUEST_NOT_FOUND' && err.statusCode === 404
    );
    assert.equal(storageAdapter.files.has(String(gCrossUniv)), false);

    // Reject request belonging to a different course.
    const gWrongCourse = new mongoose.Types.ObjectId();
    storageAdapter.seedFile(gWrongCourse, '%PDF-1.7\nwrong-course');
    await assert.rejects(
      () =>
        service.createResource({
          payload: {
            courseId: COURSE_A1,
            type: 'notes',
            title: 'Wrong Course Request',
            forRequestId: REQ_OTHER_COURSE,
          },
          file: {
            gridFsId: gWrongCourse,
            fileHash: 'w'.repeat(63) + '7',
            filename: 'course-mismatch.pdf',
            mimeType: 'application/pdf',
            size: 20,
          },
          actor: { userId: STUDENT_A, universityId: UNIV_A, role: ROLES.STUDENT },
        }),
      (err) => err.code === 'REQUEST_COURSE_MISMATCH' && err.statusCode === 400
    );
    assert.equal(storageAdapter.files.has(String(gWrongCourse)), false);

    // Valid student upload with forRequestId -> persists, visible in moderation queue,
    // preserved during approval, passed to onResourceApproved, and Request status stays untouched by Library.
    const gValid = new mongoose.Types.ObjectId();
    storageAdapter.seedFile(gValid, '%PDF-1.7\nvalid-linked-notes');
    const createdLinked = await service.createResource({
      payload: {
        courseId: COURSE_A1,
        type: 'notes',
        title: 'Linked Request Notes',
        forRequestId: REQ_A1,
      },
      file: {
        gridFsId: gValid,
        fileHash: 'w'.repeat(63) + '8',
        filename: 'linked.pdf',
        mimeType: 'application/pdf',
        size: 27,
      },
      actor: { userId: STUDENT_A, universityId: UNIV_A, role: ROLES.STUDENT },
    });
    assert.equal(createdLinked.status, 'pending');
    assert.equal(createdLinked.forRequestId, REQ_A1);
    assert.equal(String(Resource.docs[0].forRequestId), REQ_A1);

    const queue = await service.listPendingResourcesForModeration({ universityId: UNIV_A });
    assert.equal(queue.items.length, 1);
    assert.equal(queue.items[0].forRequestId, REQ_A1);

    const approvedLinked = await service.approveResourceForModeration({
      resourceId: createdLinked.id,
      universityId: UNIV_A,
      actor: { userId: MOD_A, universityId: UNIV_A, role: ROLES.MODERATOR },
    });
    assert.equal(approvedLinked.status, 'approved');
    assert.equal(approvedLinked.forRequestId, REQ_A1);
    assert.equal(approvedEvents.length, 1);
    assert.equal(String(approvedEvents[0].resource.forRequestId), REQ_A1);
    // Library never mutates Request status directly; Request Center owns fulfillment.
    assert.equal(requestsDb.get(REQ_A1).status, 'open');

    // Valid external video resource with forRequestId (moderator auto-approved).
    const createdVideo = await service.createResource({
      payload: {
        courseId: COURSE_A1,
        type: 'video',
        title: 'Linked Request Video',
        externalUrl: 'https://www.youtube.com/watch?v=linked123',
        forRequestId: REQ_A2,
      },
      actor: { userId: MOD_A, universityId: UNIV_A, role: ROLES.MODERATOR },
    });
    assert.equal(createdVideo.status, 'approved');
    assert.equal(createdVideo.forRequestId, REQ_A2);
    assert.equal(approvedEvents.length, 2);
    assert.equal(String(approvedEvents[1].resource.forRequestId), REQ_A2);

    // Backward compatibility: legacy document missing `forRequestId` field serializes `null`.
    Resource.docs.push({
      _id: new mongoose.Types.ObjectId(),
      universityId: UNIV_A,
      courseId: COURSE_A1,
      uploaderId: MOD_A,
      type: 'slides',
      title: 'Legacy Doc Without Field',
      fileHash: 'w'.repeat(63) + '9',
      gridFsId: new mongoose.Types.ObjectId(),
      status: 'approved',
      createdAt: new Date(Date.now() - 1000),
      updatedAt: new Date(Date.now() - 1000),
    });

    const listed = await service.listResources({
      query: {},
      actor: { userId: STUDENT_A, universityId: UNIV_A, role: ROLES.STUDENT },
    });
    assert.equal(listed.items.length, 3);
    assert.equal(listed.items.find((r) => r.id === createdLinked.id).forRequestId, REQ_A1);
    assert.equal(listed.items.find((r) => r.id === createdVideo.id).forRequestId, REQ_A2);
    assert.equal(
      listed.items.find((r) => r.title === 'Legacy Doc Without Field').forRequestId,
      null
    );

    const detail = await service.getResourceById({
      resourceId: createdLinked.id,
      actor: { userId: STUDENT_A, universityId: UNIV_A, role: ROLES.STUDENT },
    });
    assert.equal(detail.forRequestId, REQ_A1);

    // Last verifyRequest call received context-derived universityId (never client-spoofed UNIV_B).
    assert.ok(verifyCalls.every((c) => c.universityId === UNIV_A));
  });
});
