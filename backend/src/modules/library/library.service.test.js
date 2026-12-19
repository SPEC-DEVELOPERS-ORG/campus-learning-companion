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
      if (value && typeof value === 'object' && !Array.isArray(value)) {
        if (value instanceof RegExp) {
          return value.test(String(doc[key] || ''));
        }
        if (Array.isArray(value.$in)) {
          return value.$in.includes(doc[key]);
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
    seedFile(id, content, mimeType = 'application/pdf') {
      files.set(String(id), { buffer: Buffer.from(content), mimeType, filename: 'file.pdf' });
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
});
