import crypto from 'node:crypto';
import http from 'node:http';
import { PassThrough, Readable, Writable } from 'node:stream';
import { after, before, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import express from 'express';
import mongoose from 'mongoose';
import { createLibraryController } from './library.controller.js';
import { createLibraryRouter } from './library.routes.js';
import { createLibraryService } from './library.service.js';
import { createStorageAdapter } from './storage.adapter.js';
import { errorHandler } from '../../shared/errors/errorHandler.js';
import { ROLES } from '../../shared/constants/roles.js';

const UNIV_A = '675f00000000000000000001';
const UNIV_B = '675f00000000000000000002';
const COURSE_A = '675f00000000000000000011';
const COURSE_B = '675f00000000000000000012';
const STUDENT_A = '675f00000000000000000021';
const MOD_A = '675f00000000000000000022';
const STUDENT_B = '675f00000000000000000023';

function createInMemoryBucket() {
  const files = new Map();
  return {
    files,
    openUploadStream(filename, options = {}) {
      const id = new mongoose.Types.ObjectId();
      const chunks = [];
      let aborted = false;
      const writable = new Writable({
        write(chunk, _enc, cb) {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
          cb();
        },
        final(cb) {
          if (!aborted) {
            const buf = Buffer.concat(chunks);
            files.set(String(id), {
              _id: id,
              filename,
              length: buf.length,
              metadata: options.metadata || {},
              buffer: buf,
            });
          }
          cb();
        },
      });
      writable.id = id;
      writable.abort = async () => {
        aborted = true;
        files.delete(String(id));
        writable.destroy();
      };
      return writable;
    },
    find(query) {
      const doc = query?._id ? files.get(String(query._id)) : undefined;
      return {
        limit() {
          return {
            async toArray() {
              return doc ? [doc] : [];
            },
          };
        },
      };
    },
    openDownloadStream(id) {
      const entry = files.get(String(id));
      if (!entry) {
        const s = new PassThrough();
        process.nextTick(() => s.destroy(new Error('FileNotFound')));
        return s;
      }
      return Readable.from([entry.buffer]);
    },
    async delete(id) {
      files.delete(String(id));
    },
  };
}

function createInMemoryResourceModel() {
  const docs = [];
  function matches(doc, filter = {}) {
    return Object.entries(filter).every(([k, v]) => {
      if (k === '$or') return v.some((c) => matches(doc, c));
      if (v instanceof RegExp) return v.test(String(doc[k] || ''));
      if (v && typeof v === 'object' && Array.isArray(v.$in)) return v.$in.includes(doc[k]);
      return String(doc[k]) === String(v);
    });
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
        const err = new Error('Duplicate');
        err.code = 11000;
        throw err;
      }
      const now = new Date();
      const doc = { _id: new mongoose.Types.ObjectId(), ...input, createdAt: now, updatedAt: now };
      docs.push(doc);
      return doc;
    },
    async findOne(filter) {
      return docs.find((d) => matches(d, filter)) || null;
    },
    find(filter) {
      let list = docs.filter((d) => matches(d, filter));
      return {
        sort(spec) {
          const [[field, dir]] = Object.entries(spec);
          list = [...list].sort((a, b) => (a[field] - b[field]) * dir);
          return this;
        },
        skip(n) {
          list = list.slice(n);
          return this;
        },
        limit(n) {
          return Promise.resolve(list.slice(0, n));
        },
      };
    },
    async countDocuments(filter) {
      return docs.filter((d) => matches(d, filter)).length;
    },
  };
}

function testAuthFromHeaders(req, _res, next) {
  const userId = req.headers['x-test-user-id'];
  const universityId = req.headers['x-test-university-id'];
  const role = req.headers['x-test-role'];
  const emailVerified = req.headers['x-test-email-verified'];
  if (userId && universityId && role) {
    req.user = {
      userId: String(userId),
      universityId: String(universityId),
      role: String(role),
      ...(emailVerified !== undefined ? { emailVerified: emailVerified === 'true' } : {}),
    };
  }
  next();
}

describe('Library HTTP routes', () => {
  let server;
  let baseUrl;
  const bucket = createInMemoryBucket();
  const Resource = createInMemoryResourceModel();
  const reports = [];

  before(async () => {
    const storageAdapter = createStorageAdapter({ getBucket: () => bucket });
    const courses = new Map([
      [COURSE_A, UNIV_A],
      [COURSE_B, UNIV_B],
    ]);
    const service = createLibraryService({
      Resource,
      storageAdapter,
      hooks: {
        async verifyCourse({ courseId, universityId }) {
          if (courses.get(String(courseId)) !== String(universityId)) {
            const err = new Error('Course not found');
            err.statusCode = 404;
            err.code = 'COURSE_NOT_FOUND';
            throw err;
          }
          return { _id: courseId };
        },
        async reportResource(payload) {
          const r = { id: `report-${reports.length + 1}`, status: 'open', ...payload };
          reports.push(r);
          return r;
        },
      },
    });

    const app = express();
    app.use(express.json());
    app.use(
      '/api/v1/library',
      createLibraryRouter({
        service,
        storageAdapter,
        authMiddleware: testAuthFromHeaders,
        maxFileSizeBytes: 512,
      })
    );
    app.use(errorHandler);

    server = await new Promise((resolve) => {
      const instance = app.listen(0, '127.0.0.1', () => resolve(instance));
    });
    baseUrl = `http://127.0.0.1:${server.address().port}/api/v1/library`;
  });

  after(async () => {
    if (server) {
      await new Promise((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve()))
      );
    }
  });

  it('fails closed with 401 when auth middleware leaves req.user unset', async () => {
    const res = await fetch(`${baseUrl}/resources`);
    const body = await res.json();
    assert.equal(res.status, 401);
    assert.equal(body.success, false);
    assert.equal(body.error.code, 'AUTHENTICATION_REQUIRED');
  });

  it('streams multipart upload, prevents spoofed/oversized/duplicate files, and downloads approved resources', async () => {
    // 1. Spoofed PDF rejected before GridFS storage
    const spoofForm = new FormData();
    spoofForm.append('courseId', COURSE_A);
    spoofForm.append('type', 'notes');
    spoofForm.append('title', 'Spoofed PDF');
    spoofForm.append(
      'file',
      new Blob(['MZ\x90\x00not-pdf'], { type: 'application/pdf' }),
      'evil.pdf'
    );

    const spoofRes = await fetch(`${baseUrl}/resources`, {
      method: 'POST',
      headers: {
        'x-test-user-id': STUDENT_A,
        'x-test-university-id': UNIV_A,
        'x-test-role': ROLES.STUDENT,
      },
      body: spoofForm,
    });
    assert.equal(spoofRes.status, 400);
    assert.equal((await spoofRes.json()).error.code, 'INVALID_FILE_CONTENT');
    assert.equal(bucket.files.size, 0);

    // 2. Oversized file rejected and cleaned up
    const bigForm = new FormData();
    bigForm.append('courseId', COURSE_A);
    bigForm.append('type', 'notes');
    bigForm.append('title', 'Oversized PDF');
    bigForm.append(
      'file',
      new Blob([`%PDF-1.7\n${'A'.repeat(700)}`], { type: 'application/pdf' }),
      'big.pdf'
    );
    const bigRes = await fetch(`${baseUrl}/resources`, {
      method: 'POST',
      headers: {
        'x-test-user-id': STUDENT_A,
        'x-test-university-id': UNIV_A,
        'x-test-role': ROLES.STUDENT,
      },
      body: bigForm,
    });
    assert.equal(bigRes.status, 400);
    assert.equal((await bigRes.json()).error.code, 'FILE_TOO_LARGE');
    assert.equal(bucket.files.size, 0);

    // 3. Valid student upload -> pending, cannot be downloaded
    const pdfPayload = `%PDF-1.7\n${crypto.randomBytes(32).toString('hex')}`;
    const studentForm = new FormData();
    studentForm.append('universityId', UNIV_B); // Forged universityId must be ignored
    studentForm.append('courseId', COURSE_A);
    studentForm.append('type', 'notes');
    studentForm.append('title', 'Student Pending Notes');
    studentForm.append('file', new Blob([pdfPayload], { type: 'application/pdf' }), 'notes.pdf');

    const studentUpload = await fetch(`${baseUrl}/resources`, {
      method: 'POST',
      headers: {
        'x-test-user-id': STUDENT_A,
        'x-test-university-id': UNIV_A,
        'x-test-role': ROLES.STUDENT,
      },
      body: studentForm,
    });
    const studentBody = await studentUpload.json();
    assert.equal(studentUpload.status, 201);
    assert.equal(studentBody.data.resource.status, 'pending');
    assert.equal(studentBody.data.resource.universityId, UNIV_A);
    assert.equal(studentBody.data.resource.gridFsId, undefined);

    const pendingDl = await fetch(`${baseUrl}/resources/${studentBody.data.resource.id}/download`, {
      headers: {
        'x-test-user-id': STUDENT_A,
        'x-test-university-id': UNIV_A,
        'x-test-role': ROLES.STUDENT,
      },
    });
    assert.equal(pendingDl.status, 403);

    // 4. Duplicate upload by same university -> 400 and rollback
    const dupForm = new FormData();
    dupForm.append('courseId', COURSE_A);
    dupForm.append('type', 'notes');
    dupForm.append('title', 'Duplicate');
    dupForm.append('file', new Blob([pdfPayload], { type: 'application/pdf' }), 'dup.pdf');

    const dupRes = await fetch(`${baseUrl}/resources`, {
      method: 'POST',
      headers: {
        'x-test-user-id': MOD_A,
        'x-test-university-id': UNIV_A,
        'x-test-role': ROLES.MODERATOR,
      },
      body: dupForm,
    });
    assert.equal(dupRes.status, 400);
    assert.equal((await dupRes.json()).error.code, 'DUPLICATE_RESOURCE_FILE');
    assert.equal(bucket.files.size, 1);

    // 5. Moderator uploads distinct exam -> auto-approved, downloadable, reportable, isolated
    const examBytes = '%PDF-1.7\nFinal Exam 2025 Content';
    const modForm = new FormData();
    modForm.append('courseId', COURSE_A);
    modForm.append('type', 'exam');
    modForm.append('title', 'CS Final Exam');
    modForm.append('examYear', '2025');
    modForm.append('file', new Blob([examBytes], { type: 'application/pdf' }), 'exam\r\n_2025.pdf');

    const modUpload = await fetch(`${baseUrl}/resources`, {
      method: 'POST',
      headers: {
        'x-test-user-id': MOD_A,
        'x-test-university-id': UNIV_A,
        'x-test-role': ROLES.MODERATOR,
      },
      body: modForm,
    });
    const modBody = await modUpload.json();
    assert.equal(modUpload.status, 201);
    assert.equal(modBody.data.resource.status, 'approved');
    assert.equal(modBody.data.resource.examYear, 2025);

    const examId = modBody.data.resource.id;
    const dlRes = await fetch(`${baseUrl}/resources/${examId}/download`, {
      headers: {
        'x-test-user-id': STUDENT_A,
        'x-test-university-id': UNIV_A,
        'x-test-role': ROLES.STUDENT,
      },
    });
    assert.equal(dlRes.status, 200);
    assert.equal(dlRes.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(dlRes.headers.get('content-type'), 'application/pdf');
    assert.ok(!dlRes.headers.get('content-disposition').includes('\r'));
    assert.equal(await dlRes.text(), examBytes);

    // Cross-university student cannot see or download Univ A exam
    const crossList = await fetch(`${baseUrl}/resources?universityId=${UNIV_A}`, {
      headers: {
        'x-test-user-id': STUDENT_B,
        'x-test-university-id': UNIV_B,
        'x-test-role': ROLES.STUDENT,
      },
    });
    assert.equal((await crossList.json()).data.items.length, 0);

    const crossDl = await fetch(`${baseUrl}/resources/${examId}/download`, {
      headers: {
        'x-test-user-id': STUDENT_B,
        'x-test-university-id': UNIV_B,
        'x-test-role': ROLES.STUDENT,
      },
    });
    assert.equal(crossDl.status, 404);

    // Report approved resource
    const reportRes = await fetch(`${baseUrl}/resources/${examId}/report`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-test-user-id': STUDENT_A,
        'x-test-university-id': UNIV_A,
        'x-test-role': ROLES.STUDENT,
      },
      body: JSON.stringify({ reason: 'Missing page 3 in exam scan', category: 'corrupted' }),
    });
    assert.equal(reportRes.status, 201);
    assert.equal(reports.length, 1);
  });

  it('registers external video links via JSON and rejects invalid URLs or attached files', async () => {
    const res = await fetch(`${baseUrl}/resources`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-test-user-id': MOD_A,
        'x-test-university-id': UNIV_A,
        'x-test-role': ROLES.MODERATOR,
      },
      body: JSON.stringify({
        courseId: COURSE_A,
        type: 'video',
        title: 'OS Scheduling Lecture',
        externalUrl: 'https://www.youtube.com/watch?v=os-101',
      }),
    });
    const body = await res.json();
    assert.equal(res.status, 201);
    assert.equal(body.data.resource.type, 'video');
    assert.equal(body.data.resource.externalUrl, 'https://www.youtube.com/watch?v=os-101');

    const badUrlRes = await fetch(`${baseUrl}/resources`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-test-user-id': MOD_A,
        'x-test-university-id': UNIV_A,
        'x-test-role': ROLES.MODERATOR,
      },
      body: JSON.stringify({
        courseId: COURSE_A,
        type: 'video',
        title: 'Bad URL',
        externalUrl: 'javascript:alert(1)',
      }),
    });
    assert.equal(badUrlRes.status, 400);

    const fileCountBefore = bucket.files.size;
    const videoWithFile = new FormData();
    videoWithFile.append('courseId', COURSE_A);
    videoWithFile.append('type', 'video');
    videoWithFile.append('title', 'Video With File');
    videoWithFile.append('externalUrl', 'https://www.youtube.com/watch?v=os-102');
    videoWithFile.append(
      'file',
      new Blob(['%PDF-1.7\nhello'], { type: 'application/pdf' }),
      'x.pdf'
    );

    const videoFileRes = await fetch(`${baseUrl}/resources`, {
      method: 'POST',
      headers: {
        'x-test-user-id': MOD_A,
        'x-test-university-id': UNIV_A,
        'x-test-role': ROLES.MODERATOR,
      },
      body: videoWithFile,
    });
    assert.equal(videoFileRes.status, 400);
    assert.equal(bucket.files.size, fileCountBefore);
  });

  it('rejects unverified users and checks GET /resources/:id visibility', async () => {
    const unverified = await fetch(`${baseUrl}/resources`, {
      headers: {
        'x-test-user-id': STUDENT_A,
        'x-test-university-id': UNIV_A,
        'x-test-role': ROLES.STUDENT,
        'x-test-email-verified': 'false',
      },
    });
    assert.equal(unverified.status, 403);
    assert.equal((await unverified.json()).error.code, 'EMAIL_NOT_VERIFIED');

    const approvedList = await (
      await fetch(`${baseUrl}/resources`, {
        headers: {
          'x-test-user-id': STUDENT_A,
          'x-test-university-id': UNIV_A,
          'x-test-role': ROLES.STUDENT,
        },
      })
    ).json();
    const approvedId = approvedList.data.items[0].id;

    const detailRes = await fetch(`${baseUrl}/resources/${approvedId}`, {
      headers: {
        'x-test-user-id': STUDENT_A,
        'x-test-university-id': UNIV_A,
        'x-test-role': ROLES.STUDENT,
      },
    });
    assert.equal(detailRes.status, 200);
    assert.equal((await detailRes.json()).data.resource.id, approvedId);
  });

  it('enforces inclusive maxFileSizeBytes boundary (accepts 512 bytes, rejects 513 bytes)', async () => {
    const prefix = Buffer.from('%PDF-1.7\n');
    const exact512 = Buffer.concat([prefix, Buffer.alloc(512 - prefix.length, 0x41)]);
    assert.equal(exact512.length, 512);

    const exactForm = new FormData();
    exactForm.append('courseId', COURSE_A);
    exactForm.append('type', 'notes');
    exactForm.append('title', 'Exact 512 Bytes');
    exactForm.append('file', new Blob([exact512], { type: 'application/pdf' }), 'exact512.pdf');

    const exactRes = await fetch(`${baseUrl}/resources`, {
      method: 'POST',
      headers: {
        'x-test-user-id': MOD_A,
        'x-test-university-id': UNIV_A,
        'x-test-role': ROLES.MODERATOR,
      },
      body: exactForm,
    });
    const exactBody = await exactRes.json();
    assert.equal(exactRes.status, 201);
    assert.equal(exactBody.data.resource.fileSize, 512);

    const filesBeforeOver = bucket.files.size;
    const over513 = Buffer.concat([prefix, Buffer.alloc(513 - prefix.length, 0x42)]);
    assert.equal(over513.length, 513);

    const overForm = new FormData();
    overForm.append('courseId', COURSE_A);
    overForm.append('type', 'notes');
    overForm.append('title', 'Over 513 Bytes');
    overForm.append('file', new Blob([over513], { type: 'application/pdf' }), 'over513.pdf');

    const overRes = await fetch(`${baseUrl}/resources`, {
      method: 'POST',
      headers: {
        'x-test-user-id': MOD_A,
        'x-test-university-id': UNIV_A,
        'x-test-role': ROLES.MODERATOR,
      },
      body: overForm,
    });
    const overBody = await overRes.json();
    assert.equal(overRes.status, 400);
    assert.equal(overBody.error.code, 'FILE_TOO_LARGE');
    assert.equal(bucket.files.size, filesBeforeOver);
  });

  it('aborts and cleans up GridFS upload when HTTP client disconnects mid-request', async () => {
    const filesBefore = bucket.files.size;
    const port = server.address().port;
    const boundary = '----LibraryAbortTestBoundary';

    await new Promise((resolve) => {
      const req = http.request({
        hostname: '127.0.0.1',
        port,
        path: '/api/v1/library/resources',
        method: 'POST',
        headers: {
          'Content-Type': `multipart/form-data; boundary=${boundary}`,
          'x-test-user-id': STUDENT_A,
          'x-test-university-id': UNIV_A,
          'x-test-role': ROLES.STUDENT,
        },
      });

      req.on('error', () => {
        resolve();
      });

      const headerPart =
        `--${boundary}\r\n` +
        `Content-Disposition: form-data; name="courseId"\r\n\r\n${COURSE_A}\r\n` +
        `--${boundary}\r\n` +
        `Content-Disposition: form-data; name="type"\r\n\r\nnotes\r\n` +
        `--${boundary}\r\n` +
        `Content-Disposition: form-data; name="title"\r\n\r\nAborted Upload\r\n` +
        `--${boundary}\r\n` +
        `Content-Disposition: form-data; name="file"; filename="aborted.pdf"\r\n` +
        `Content-Type: application/pdf\r\n\r\n%PDF-1.7\n` +
        'x'.repeat(100);

      req.write(headerPart);
      setTimeout(() => {
        req.destroy();
        setTimeout(resolve, 40);
      }, 20);
    });

    assert.equal(bucket.files.size, filesBefore);
  });

  it('validates UTF-8 text uploads over multipart HTTP regardless of chunking', async () => {
    const filesBefore = bucket.files.size;
    const badTextForm = new FormData();
    badTextForm.append('courseId', COURSE_A);
    badTextForm.append('type', 'notes');
    badTextForm.append('title', 'Padded Script Text');
    badTextForm.append(
      'file',
      new Blob([`${' '.repeat(80)}<script>alert(1)</script>`], { type: 'text/plain' }),
      'notes.txt'
    );

    const badRes = await fetch(`${baseUrl}/resources`, {
      method: 'POST',
      headers: {
        'x-test-user-id': STUDENT_A,
        'x-test-university-id': UNIV_A,
        'x-test-role': ROLES.STUDENT,
      },
      body: badTextForm,
    });
    assert.equal(badRes.status, 400);
    assert.equal((await badRes.json()).error.code, 'INVALID_FILE_CONTENT');
    assert.equal(bucket.files.size, filesBefore);
  });

  it('removes file headers before JSON error when download stream fails before first byte', async () => {
    const validId = '675f00000000000000000099';

    const errApp = express();
    errApp.use(
      '/api/v1/library',
      createLibraryRouter({
        service: {
          async getDownloadStream() {
            const failingStream = new Readable({
              read() {
                this.destroy(new Error('Chunk checksum error'));
              },
            });
            return {
              stream: failingStream,
              fileName: 'lecture.pdf',
              mimeType: 'application/pdf',
              fileSize: 1234,
            };
          },
        },
        authMiddleware: testAuthFromHeaders,
      })
    );
    errApp.use(errorHandler);

    const errServer = await new Promise((resolve) => {
      const s = errApp.listen(0, '127.0.0.1', () => resolve(s));
    });

    try {
      const errUrl = `http://127.0.0.1:${errServer.address().port}/api/v1/library/resources/${validId}/download`;
      const res = await fetch(errUrl, {
        headers: {
          'x-test-user-id': STUDENT_A,
          'x-test-university-id': UNIV_A,
          'x-test-role': ROLES.STUDENT,
        },
      });
      const body = await res.json();
      assert.equal(res.status, 500);
      assert.equal(body.success, false);
      assert.equal(body.error.code, 'STORAGE_DOWNLOAD_FAILED');
      assert.match(res.headers.get('content-type') || '', /application\/json/i);
      assert.equal(res.headers.get('content-disposition'), null);
      assert.equal(res.headers.get('content-length'), String(JSON.stringify(body).length));
    } finally {
      errServer.closeAllConnections?.();
      await new Promise((resolve) => errServer.close(resolve));
    }
  });

  it('destroys download stream immediately when response is already destroyed after await', async () => {
    let streamDestroyed = false;
    const mockStream = new PassThrough();
    const originalDestroy = mockStream.destroy.bind(mockStream);
    mockStream.destroy = (...args) => {
      streamDestroyed = true;
      return originalDestroy(...args);
    };

    const controller = createLibraryController({
      service: {
        async getDownloadStream() {
          res.destroyed = true;
          return {
            stream: mockStream,
            fileName: 'notes.pdf',
            mimeType: 'application/pdf',
            fileSize: 100,
          };
        },
      },
    });

    const headers = {};
    const res = {
      destroyed: false,
      setHeader(name, value) {
        headers[name] = value;
      },
      on() {},
    };
    const req = {
      params: { id: '675f00000000000000000099' },
      user: { userId: STUDENT_A, universityId: UNIV_A, role: ROLES.STUDENT },
      destroyed: false,
    };

    let nextCalled = false;
    await controller.downloadResource(req, res, () => {
      nextCalled = true;
    });
    assert.equal(streamDestroyed, true);
    assert.equal(Object.keys(headers).length, 0);
    assert.equal(nextCalled, false);
  });

  it('rejects page query above 10000 over HTTP', async () => {
    const res = await fetch(`${baseUrl}/resources?limit=1&page=10001`, {
      headers: {
        'x-test-user-id': STUDENT_A,
        'x-test-university-id': UNIV_A,
        'x-test-role': ROLES.STUDENT,
      },
    });
    const body = await res.json();
    assert.equal(res.status, 400);
    assert.equal(body.error.code, 'VALIDATION_ERROR');
  });

  it('calls stream.abort() on destroyed download responses and detaches close listeners cleanly', async () => {
    const { EventEmitter } = await import('node:events');
    let abortCalled = false;
    let destroyCalled = false;
    const abortableStream = new PassThrough();
    abortableStream.abort = async () => {
      abortCalled = true;
      abortableStream.destroy();
    };
    const origDestroy = abortableStream.destroy.bind(abortableStream);
    abortableStream.destroy = (...args) => {
      destroyCalled = true;
      return origDestroy(...args);
    };

    const controller = createLibraryController({
      service: {
        async getDownloadStream() {
          res.destroyed = true;
          return {
            stream: abortableStream,
            fileName: 'lecture.pdf',
            mimeType: 'application/pdf',
            fileSize: 64,
          };
        },
      },
    });

    const res = new EventEmitter();
    res.destroyed = false;
    res.setHeader = () => {};
    await controller.downloadResource(
      {
        params: { id: '675f00000000000000000099' },
        user: { userId: STUDENT_A, universityId: UNIV_A, role: ROLES.STUDENT },
        destroyed: false,
      },
      res,
      () => {}
    );
    assert.equal(abortCalled, true);
    assert.equal(destroyCalled, true);

    // Also verify close listener registered on healthy response is detached on stream close.
    const liveStream = new PassThrough();
    const resLive = new EventEmitter();
    const registeredCloseListeners = [];
    const origOn = resLive.on.bind(resLive);
    resLive.on = (event, listener) => {
      if (event === 'close') {
        registeredCloseListeners.push(listener);
      }
      return origOn(event, listener);
    };
    resLive.destroyed = false;
    resLive.headersSent = false;
    resLive.setHeader = () => {};
    resLive.once = resLive.once.bind(resLive);
    resLive.write = () => true;
    resLive.end = () => resLive;
    const controller2 = createLibraryController({
      service: {
        async getDownloadStream() {
          return {
            stream: liveStream,
            fileName: 'lecture.pdf',
            mimeType: 'application/pdf',
            fileSize: 64,
          };
        },
      },
    });
    await controller2.downloadResource(
      {
        params: { id: '675f00000000000000000098' },
        user: { userId: STUDENT_A, universityId: UNIV_A, role: ROLES.STUDENT },
        destroyed: false,
      },
      resLive,
      () => {}
    );
    const controllerCloseListener = registeredCloseListeners[0];
    assert.ok(controllerCloseListener);
    assert.equal(resLive.listeners('close').includes(controllerCloseListener), true);
    liveStream.destroy();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(resLive.listeners('close').includes(controllerCloseListener), false);
  });

  it('destroys active download stream without corrupting headers when error occurs mid-body', async () => {
    const midStream = new PassThrough();
    const streamApp = express();
    const validId = '675f00000000000000000077';
    streamApp.use(
      '/api/v1/library',
      createLibraryRouter({
        service: {
          async getDownloadStream() {
            setTimeout(() => {
              midStream.write(Buffer.from('%PDF-1.7\nfirst-chunk\n'));
              setTimeout(() => {
                midStream.destroy(new Error('Mid-stream read error'));
              }, 10);
            }, 10);
            return {
              stream: midStream,
              fileName: 'mid-error.pdf',
              mimeType: 'application/pdf',
              fileSize: 2048,
            };
          },
        },
        authMiddleware: testAuthFromHeaders,
      })
    );
    streamApp.use(errorHandler);

    const streamServer = await new Promise((resolve) => {
      const s = streamApp.listen(0, '127.0.0.1', () => resolve(s));
    });

    try {
      const targetUrl = `http://127.0.0.1:${streamServer.address().port}/api/v1/library/resources/${validId}/download`;
      const result = await new Promise((resolve, reject) => {
        const chunks = [];
        const req = http.get(
          targetUrl,
          {
            headers: {
              'x-test-user-id': STUDENT_A,
              'x-test-university-id': UNIV_A,
              'x-test-role': ROLES.STUDENT,
            },
          },
          (res) => {
            res.on('data', (c) => chunks.push(c));
            res.on('aborted', () =>
              resolve({
                aborted: true,
                status: res.statusCode,
                body: Buffer.concat(chunks).toString('utf8'),
              })
            );
            res.on('close', () =>
              resolve({
                aborted: !res.complete,
                status: res.statusCode,
                body: Buffer.concat(chunks).toString('utf8'),
              })
            );
            res.on('end', () =>
              resolve({
                aborted: false,
                status: res.statusCode,
                body: Buffer.concat(chunks).toString('utf8'),
              })
            );
          }
        );
        req.on('error', reject);
      });
      assert.equal(result.status, 200);
      assert.equal(result.aborted, true);
      assert.match(result.body, /first-chunk/);
    } finally {
      midStream.destroy();
      streamServer.closeAllConnections?.();
      await new Promise((resolve) => streamServer.close(resolve));
    }
  });

  it('rejects generic ZIP uploaded as .docx over HTTP and leaves zero orphaned GridFS files', async () => {
    const nameBuf = Buffer.from('plain.txt', 'utf8');
    const dataBuf = Buffer.from('not an office document', 'utf8');
    const lfh = Buffer.alloc(30);
    lfh.writeUInt32LE(0x04034b50, 0);
    lfh.writeUInt16LE(20, 4);
    lfh.writeUInt16LE(0, 8);
    lfh.writeUInt32LE(dataBuf.length, 18);
    lfh.writeUInt32LE(dataBuf.length, 22);
    lfh.writeUInt16LE(nameBuf.length, 26);
    const eocd = Buffer.alloc(22);
    eocd.writeUInt32LE(0x06054b50, 0);
    const genericZip = Buffer.concat([lfh, nameBuf, dataBuf, eocd]);

    const filesBefore = bucket.files.size;
    const docsBefore = Resource.docs.length;
    const form = new FormData();
    form.set('courseId', COURSE_A);
    form.set('type', 'notes');
    form.set('title', 'Spoofed Word Doc');
    form.set(
      'file',
      new Blob([genericZip], {
        type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      }),
      'spoofed.docx'
    );

    const res = await fetch(`${baseUrl}/resources`, {
      method: 'POST',
      headers: {
        'x-test-user-id': STUDENT_A,
        'x-test-university-id': UNIV_A,
        'x-test-role': ROLES.STUDENT,
      },
      body: form,
    });
    const body = await res.json();
    assert.equal(res.status, 400);
    assert.equal(body.error.code, 'INVALID_FILE_CONTENT');
    assert.equal(bucket.files.size, filesBefore);
    assert.equal(Resource.docs.length, docsBefore);
  });
});
