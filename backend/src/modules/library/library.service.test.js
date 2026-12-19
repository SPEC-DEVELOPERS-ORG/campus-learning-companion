import { Readable } from 'node:stream';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { createLibraryService } from './library.service.js';
import { ROLES } from '../../shared/constants/roles.js';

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
          if ('$gte' in value) {
            const actual = doc[key] instanceof Date ? doc[key].getTime() : Number(doc[key]);
            const bound = value.$gte instanceof Date ? value.$gte.getTime() : Number(value.$gte);
            if (!(actual >= bound)) {
              return false;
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
    async listUploadCandidatesOlderThan({ olderThan, limit = 100 } = {}) {
      return [...files.entries()]
        .filter(([, entry]) => entry.uploadDate.getTime() <= olderThan.getTime())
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

    // Case C: Insert fails and ownership check confirms no Resource -> clean up staged GridFS binary.
    Resource.findOne = origFindOne;
    const gConfirmedMissing = new mongoose.Types.ObjectId();
    storageAdapter.seedFile(gConfirmedMissing, '%PDF-1.7\ncleanup');

    await assert.rejects(
      () =>
        service.createResource({
          payload: { courseId: COURSE_A1, type: 'notes', title: 'Missing Note' },
          file: {
            gridFsId: gConfirmedMissing,
            fileHash: 'm'.repeat(64),
            filename: 'missing.pdf',
            mimeType: 'application/pdf',
            size: 16,
          },
          actor: { userId: STUDENT_A, universityId: UNIV_A, role: ROLES.STUDENT },
        }),
      /Write concern timeout/
    );
    assert.equal(storageAdapter.files.has(String(gConfirmedMissing)), false);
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
});
