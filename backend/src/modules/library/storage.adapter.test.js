import crypto from 'node:crypto';
import { PassThrough, Readable, Writable } from 'node:stream';
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import mongoose from 'mongoose';
import { createStorageAdapter, sanitizeFileName } from './storage.adapter.js';
import { createUploadStreamValidator, inspectUploadedFileHeader } from './library.validation.js';

function createMockGridFsBucket() {
  const files = new Map();
  let abortedIds = [];
  let deletedIds = [];

  return {
    files,
    abortedIds,
    deletedIds,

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
            const buffer = Buffer.concat(chunks);
            files.set(String(id), {
              _id: id,
              filename,
              length: buffer.length,
              metadata: options.metadata || {},
              buffer,
            });
          }
          cb();
        },
      });

      writable.id = id;
      writable.abort = async () => {
        aborted = true;
        abortedIds.push(String(id));
        files.delete(String(id));
        writable.destroy();
      };

      return writable;
    },

    find(query) {
      const match = query?._id ? files.get(String(query._id)) : undefined;
      const list = match ? [match] : [];
      return {
        limit() {
          return {
            async toArray() {
              return list;
            },
          };
        },
      };
    },

    openDownloadStream(id) {
      const entry = files.get(String(id));
      if (!entry) {
        const stream = new PassThrough();
        process.nextTick(() => stream.destroy(new Error('FileNotFound')));
        return stream;
      }
      return Readable.from([entry.buffer]);
    },

    async delete(id) {
      const key = String(id);
      if (!files.has(key)) {
        const err = new Error(`FileNotFound: ${key}`);
        err.code = 'ENOENT';
        throw err;
      }
      files.delete(key);
      deletedIds.push(key);
    },
  };
}

describe('GridFS storage adapter', () => {
  it('streams chunks into GridFS, computes SHA-256, and streams downloads back', async () => {
    const bucket = createMockGridFsBucket();
    const adapter = createStorageAdapter({ getBucket: () => bucket });

    const part1 = Buffer.from('%PDF-1.7\n' + 'A'.repeat(120));
    const part2 = Buffer.from('\n%%EOF');
    const fullBuffer = Buffer.concat([part1, part2]);
    const expectedHash = crypto.createHash('sha256').update(fullBuffer).digest('hex');

    const source = Readable.from([part1, part2]);
    const uploaded = await adapter.uploadFromStream({
      stream: source,
      filename: '../../evil\r\n/lecture-notes.pdf',
      mimeType: 'application/pdf',
      metadata: { universityId: 'univ-1' },
      inspectHeader: (header) => inspectUploadedFileHeader('application/pdf', header),
    });

    assert.equal(uploaded.fileHash, expectedHash);
    assert.equal(uploaded.size, fullBuffer.length);
    assert.equal(uploaded.filename, 'lecture-notes.pdf');
    assert.equal(bucket.files.size, 1);

    const { stream, fileDoc } = await adapter.openDownloadStream(uploaded.gridFsId);
    assert.equal(fileDoc.metadata.mimeType, 'application/pdf');

    const downloadedChunks = [];
    for await (const chunk of stream) {
      downloadedChunks.push(chunk);
    }
    assert.deepEqual(Buffer.concat(downloadedChunks), fullBuffer);

    const deletion = await adapter.deleteFile(uploaded.gridFsId);
    assert.equal(deletion.deleted, true);
    assert.equal(bucket.files.size, 0);

    // Deleting an already-removed file is idempotent.
    const secondDeletion = await adapter.deleteFile(uploaded.gridFsId);
    assert.equal(secondDeletion.deleted, false);
  });

  it('rejects empty streams and invalid magic bytes before opening a GridFS upload', async () => {
    const bucket = createMockGridFsBucket();
    const adapter = createStorageAdapter({ getBucket: () => bucket });

    await assert.rejects(
      () =>
        adapter.uploadFromStream({
          stream: Readable.from([]),
          filename: 'empty.pdf',
          mimeType: 'application/pdf',
          inspectHeader: (header) => inspectUploadedFileHeader('application/pdf', header),
        }),
      (err) => err.code === 'EMPTY_FILE'
    );
    assert.equal(bucket.files.size, 0);

    await assert.rejects(
      () =>
        adapter.uploadFromStream({
          stream: Readable.from([Buffer.from('MZ\x90\x00not-a-pdf')]),
          filename: 'spoof.pdf',
          mimeType: 'application/pdf',
          inspectHeader: (header) => inspectUploadedFileHeader('application/pdf', header),
        }),
      (err) => err.code === 'INVALID_FILE_CONTENT'
    );
    assert.equal(bucket.files.size, 0);
  });

  it('aborts and removes partial GridFS uploads when stream exceeds maxBytes', async () => {
    const bucket = createMockGridFsBucket();
    const adapter = createStorageAdapter({ getBucket: () => bucket });

    const oversized = Readable.from([
      Buffer.from('%PDF-1.7\n' + 'x'.repeat(100)),
      Buffer.from('y'.repeat(100)),
    ]);

    await assert.rejects(
      () =>
        adapter.uploadFromStream({
          stream: oversized,
          filename: 'big.pdf',
          mimeType: 'application/pdf',
          maxBytes: 120,
          inspectHeader: (header) => inspectUploadedFileHeader('application/pdf', header),
        }),
      (err) => err.code === 'FILE_TOO_LARGE'
    );

    assert.equal(bucket.files.size, 0);
    assert.equal(bucket.abortedIds.length, 1);
  });

  it('handles multer limit event cleanly without leaving orphaned files', async () => {
    const bucket = createMockGridFsBucket();
    const adapter = createStorageAdapter({ getBucket: () => bucket });

    const stream = new PassThrough();

    const uploadPromise = adapter.uploadFromStream({
      stream,
      filename: 'cut.pdf',
      mimeType: 'application/pdf',
      maxBytes: 500,
      inspectHeader: (header) => inspectUploadedFileHeader('application/pdf', header),
    });

    stream.write(Buffer.from('%PDF-1.7\n' + 'z'.repeat(80)));
    stream.emit('limit');

    await assert.rejects(
      () => uploadPromise,
      (err) => err.code === 'FILE_TOO_LARGE'
    );
    assert.equal(bucket.files.size, 0);
  });

  it('preserves validated file extension when shortening overly long filenames', () => {
    const longName = `${'chapter-notes-'.repeat(20)}.pdf`;
    const safe = sanitizeFileName(longName);
    assert.ok(safe.length <= 180);
    assert.ok(safe.endsWith('.pdf'));
  });

  it('aborts unfinished GridFS upload when source stream closes before EOF or signal aborts', async () => {
    const bucket = createMockGridFsBucket();
    const adapter = createStorageAdapter({ getBucket: () => bucket });

    // Premature close after header inspection without emitting 'end'
    const stream = new PassThrough();
    const uploadPromise = adapter.uploadFromStream({
      stream,
      filename: 'interrupted.pdf',
      mimeType: 'application/pdf',
      inspectHeader: (header) => inspectUploadedFileHeader('application/pdf', header),
    });

    stream.write(Buffer.from('%PDF-1.7\n' + 'x'.repeat(80)));
    await new Promise((resolve) => setImmediate(resolve));
    stream.destroy();

    await assert.rejects(
      () => uploadPromise,
      (err) => err.code === 'UPLOAD_INTERRUPTED'
    );
    assert.equal(bucket.files.size, 0);

    // AbortSignal cancellation mid-stream
    const ac = new AbortController();
    const stream2 = new PassThrough();
    const uploadPromise2 = adapter.uploadFromStream({
      stream: stream2,
      filename: 'aborted.pdf',
      mimeType: 'application/pdf',
      inspectHeader: (header) => inspectUploadedFileHeader('application/pdf', header),
      signal: ac.signal,
    });

    stream2.write(Buffer.from('%PDF-1.7\n' + 'y'.repeat(80)));
    await new Promise((resolve) => setImmediate(resolve));
    ac.abort();

    await assert.rejects(
      () => uploadPromise2,
      (err) => err.code === 'UPLOAD_INTERRUPTED'
    );
    assert.equal(bucket.files.size, 0);
  });

  it('validates UTF-8 multi-byte text streams across 64-byte header boundary and rejects late NUL bytes', async () => {
    const bucket = createMockGridFsBucket();
    const adapter = createStorageAdapter({ getBucket: () => bucket });

    // Valid UTF-8 char 'é' (0xC3 0xA9) spanning byte 63..64 across small chunks
    const validText = Buffer.concat([
      Buffer.from('a'.repeat(63)),
      Buffer.from([0xc3, 0xa9]),
      Buffer.from(' end'),
    ]);
    const chunks = [];
    for (let i = 0; i < validText.length; i += 5) {
      chunks.push(validText.subarray(i, i + 5));
    }

    const uploaded = await adapter.uploadFromStream({
      stream: Readable.from(chunks),
      filename: 'utf8.txt',
      mimeType: 'text/plain',
      inspectHeader: (header) => inspectUploadedFileHeader('text/plain', header),
      createStreamValidator: () => createUploadStreamValidator('text/plain'),
    });
    assert.equal(uploaded.size, validText.length);
    assert.equal(bucket.files.size, 1);

    // Late NUL byte after 80 valid ASCII bytes must abort and remove GridFS upload
    const badText = Readable.from([Buffer.from('A'.repeat(80)), Buffer.from('bad\x00byte')]);
    await assert.rejects(
      () =>
        adapter.uploadFromStream({
          stream: badText,
          filename: 'late-null.txt',
          mimeType: 'text/plain',
          inspectHeader: (header) => inspectUploadedFileHeader('text/plain', header),
          createStreamValidator: () => createUploadStreamValidator('text/plain'),
        }),
      (err) => err.code === 'INVALID_FILE_CONTENT'
    );
    assert.equal(bucket.files.size, 1);
  });
});
