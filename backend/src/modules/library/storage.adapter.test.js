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
              uploadDate: new Date(),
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

    find(query = {}) {
      let list = [...files.values()].filter((entry) => {
        if (query._id) {
          if (typeof query._id === 'object' && query._id.$gt) {
            if (String(entry._id) <= String(query._id.$gt)) {
              return false;
            }
          } else if (String(entry._id) !== String(query._id)) {
            return false;
          }
        }
        if (query.uploadDate?.$lt instanceof Date) {
          return (entry.uploadDate || new Date(0)).getTime() < query.uploadDate.$lt.getTime();
        }
        if (query.uploadDate?.$lte instanceof Date) {
          return (entry.uploadDate || new Date(0)).getTime() <= query.uploadDate.$lte.getTime();
        }
        return true;
      });
      const cursor = {
        sort(spec = {}) {
          if (spec.uploadDate) {
            const dir = spec.uploadDate;
            list = [...list].sort(
              (a, b) =>
                ((a.uploadDate || new Date(0)).getTime() -
                  (b.uploadDate || new Date(0)).getTime()) *
                dir
            );
          } else if (spec._id) {
            const dir = spec._id;
            list = [...list].sort((a, b) => String(a._id).localeCompare(String(b._id)) * dir);
          }
          return cursor;
        },
        limit(count) {
          list = list.slice(0, count);
          return cursor;
        },
        async toArray() {
          return list;
        },
      };
      return cursor;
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

  it('preserves validated file extension and UTF-16 surrogate pairs when shortening long filenames', () => {
    const longName = `${'chapter-notes-'.repeat(20)}.pdf`;
    const safe = sanitizeFileName(longName);
    assert.ok(safe.length <= 180);
    assert.ok(safe.endsWith('.pdf'));

    // 175 ASCII chars + 2-unit emoji + 'b' + '.pdf': stemMax=176 would bisect '😀' at index 175.
    const splitPairName = `${'a'.repeat(175)}😀b.pdf`;
    const safeSplit = sanitizeFileName(splitPairName);
    assert.ok(safeSplit.length <= 180);
    assert.ok(safeSplit.endsWith('.pdf'));
    assert.equal(safeSplit, `${'a'.repeat(175)}.pdf`);
    assert.doesNotThrow(() => encodeURIComponent(safeSplit));

    // 174 ASCII chars + 2-unit emoji + 'b' + '.pdf': full emoji fits inside stemMax=176.
    const intactPairName = `${'a'.repeat(174)}😀b.pdf`;
    const safeIntact = sanitizeFileName(intactPairName);
    assert.equal(safeIntact, `${'a'.repeat(174)}😀.pdf`);
    assert.doesNotThrow(() => encodeURIComponent(safeIntact));

    // Extensionless supplementary Unicode name truncated cleanly without lone surrogates.
    const noExtEmoji = '😀'.repeat(100);
    const safeNoExt = sanitizeFileName(noExtEmoji);
    assert.ok(safeNoExt.length <= 180);
    assert.doesNotThrow(() => encodeURIComponent(safeNoExt));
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

    // Valid UTF-8 char 'é' (0xC3 0xA9) split cleanly at offset 64:
    // chunk 1 ends at byte 64 with 0xC3, chunk 2 starts with 0xA9.
    const firstChunk = Buffer.concat([Buffer.from('a'.repeat(63)), Buffer.from([0xc3])]);
    const secondChunk = Buffer.concat([Buffer.from([0xa9]), Buffer.from(' end')]);
    assert.equal(firstChunk.length, 64);

    const uploaded = await adapter.uploadFromStream({
      stream: Readable.from([firstChunk, secondChunk]),
      filename: 'utf8.txt',
      mimeType: 'text/plain',
      inspectHeader: (header) => inspectUploadedFileHeader('text/plain', header),
      createStreamValidator: () => createUploadStreamValidator('text/plain'),
    });
    assert.equal(uploaded.size, firstChunk.length + secondChunk.length);
    assert.equal(bucket.files.size, 1);

    // 57 leading spaces + "<script" at header boundary 64 followed by "ure..." passes EOF check.
    const validWordStream = Readable.from([
      Buffer.from(`${' '.repeat(57)}<script`),
      Buffer.from('ure is a word'),
    ]);
    const wordUploaded = await adapter.uploadFromStream({
      stream: validWordStream,
      filename: 'scripture.txt',
      mimeType: 'text/plain',
      inspectHeader: (header) => inspectUploadedFileHeader('text/plain', header),
      createStreamValidator: () => createUploadStreamValidator('text/plain'),
    });
    assert.equal(wordUploaded.size, 77);
    assert.equal(bucket.files.size, 2);

    // Standalone 57 spaces + "<script" ending at EOF still rejects at onEnd() and cleans up GridFS.
    const eofForbidden = Readable.from([Buffer.from(`${' '.repeat(57)}<script`)]);
    await assert.rejects(
      () =>
        adapter.uploadFromStream({
          stream: eofForbidden,
          filename: 'eof-script.txt',
          mimeType: 'text/plain',
          inspectHeader: (header) => inspectUploadedFileHeader('text/plain', header),
          createStreamValidator: () => createUploadStreamValidator('text/plain'),
        }),
      (err) => err.code === 'INVALID_FILE_CONTENT'
    );
    assert.equal(bucket.files.size, 2);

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
    assert.equal(bucket.files.size, 2);
  });

  it('rejects source streams that are already ended or destroyed before opening GridFS upload', async () => {
    const baseBucket = createMockGridFsBucket();
    let openCalls = 0;
    const bucket = {
      ...baseBucket,
      openUploadStream(...args) {
        openCalls += 1;
        return baseBucket.openUploadStream(...args);
      },
    };
    const adapter = createStorageAdapter({ getBucket: () => bucket });

    const destroyedStream = new PassThrough();
    destroyedStream.destroy();
    await assert.rejects(
      () =>
        adapter.uploadFromStream({
          stream: destroyedStream,
          filename: 'destroyed.pdf',
          mimeType: 'application/pdf',
          inspectHeader: (header) => inspectUploadedFileHeader('application/pdf', header),
        }),
      (err) => err.code === 'UPLOAD_INTERRUPTED'
    );

    const endedStream = Readable.from([Buffer.from('%PDF-1.7\nhello')]);
    endedStream.resume();
    await new Promise((resolve) => endedStream.once('end', resolve));
    assert.equal(endedStream.readableEnded, true);
    await assert.rejects(
      () =>
        adapter.uploadFromStream({
          stream: endedStream,
          filename: 'ended.pdf',
          mimeType: 'application/pdf',
          inspectHeader: (header) => inspectUploadedFileHeader('application/pdf', header),
        }),
      (err) => err.code === 'UPLOAD_INTERRUPTED'
    );

    assert.equal(openCalls, 0);
    assert.equal(baseBucket.files.size, 0);
  });

  it('aborts and cleans up GridFS upload when source stream stalls past inactivityTimeoutMs', async () => {
    const bucket = createMockGridFsBucket();
    const adapter = createStorageAdapter({ getBucket: () => bucket });
    const stalled = new PassThrough();

    const uploadPromise = adapter.uploadFromStream({
      stream: stalled,
      filename: 'stalled.pdf',
      mimeType: 'application/pdf',
      inactivityTimeoutMs: 25,
      inspectHeader: (header) => inspectUploadedFileHeader('application/pdf', header),
    });

    stalled.write(Buffer.from('%PDF-1.7\n' + 'A'.repeat(80)));

    await assert.rejects(
      () => uploadPromise,
      (err) => err.code === 'UPLOAD_STALLED'
    );
    assert.equal(bucket.files.size, 0);
    assert.equal(bucket.abortedIds.length, 1);
  });

  it('aborts partial upload when GridFS uploadStream emits an error mid-stream', async () => {
    const baseBucket = createMockGridFsBucket();
    const failingBucket = {
      ...baseBucket,
      openUploadStream(filename, options) {
        const writable = baseBucket.openUploadStream(filename, options);
        const origWrite = writable.write.bind(writable);
        let writeCount = 0;
        writable.write = (chunk, encoding, cb) => {
          writeCount += 1;
          if (writeCount >= 2) {
            process.nextTick(() => writable.destroy(new Error('GridFS chunk write failed')));
            return false;
          }
          return origWrite(chunk, encoding, cb);
        };
        return writable;
      },
    };
    const adapter = createStorageAdapter({ getBucket: () => failingBucket });

    const source = Readable.from([
      Buffer.from('%PDF-1.7\n' + 'A'.repeat(64)),
      Buffer.from('B'.repeat(64)),
    ]);

    await assert.rejects(
      () =>
        adapter.uploadFromStream({
          stream: source,
          filename: 'chunk-fail.pdf',
          mimeType: 'application/pdf',
          inspectHeader: (header) => inspectUploadedFileHeader('application/pdf', header),
        }),
      (err) => err.code === 'STORAGE_UPLOAD_FAILED'
    );
    assert.equal(baseBucket.files.size, 0);
    assert.equal(baseBucket.abortedIds.length, 1);
  });

  it('lists GridFS upload candidates older than the reconciliation cutoff', async () => {
    const bucket = createMockGridFsBucket();
    const adapter = createStorageAdapter({ getBucket: () => bucket });

    const aged = await adapter.uploadFromStream({
      stream: Readable.from([Buffer.from('%PDF-1.7\nAged file content')]),
      filename: 'aged.pdf',
      mimeType: 'application/pdf',
      metadata: { universityId: 'univ-1', uploaderId: 'user-1' },
      inspectHeader: (header) => inspectUploadedFileHeader('application/pdf', header),
    });
    const fresh = await adapter.uploadFromStream({
      stream: Readable.from([Buffer.from('%PDF-1.7\nFresh file content')]),
      filename: 'fresh.pdf',
      mimeType: 'application/pdf',
      metadata: { universityId: 'univ-1', uploaderId: 'user-1' },
      inspectHeader: (header) => inspectUploadedFileHeader('application/pdf', header),
    });

    const tenMinutesAgo = new Date(Date.now() - 10 * 60 * 1000);
    bucket.files.get(String(aged.gridFsId)).uploadDate = tenMinutesAgo;

    const candidates = await adapter.listUploadCandidatesOlderThan({
      olderThan: new Date(Date.now() - 60 * 1000),
      limit: 10,
    });
    assert.equal(candidates.length, 1);
    assert.equal(String(candidates[0]._id), String(aged.gridFsId));
    assert.notEqual(String(candidates[0]._id), String(fresh.gridFsId));
  });

  it('invokes onStreamOpen with gridFsId, tags staged claim metadata, and supports _id cursor pagination', async () => {
    const bucket = createMockGridFsBucket();
    const adapter = createStorageAdapter({ getBucket: () => bucket });
    const openedIds = [];
    const tenMinutesAgo = new Date(Date.now() - 10 * 60 * 1000);
    const createdIds = [];

    for (let i = 0; i < 5; i += 1) {
      const uploaded = await adapter.uploadFromStream({
        stream: Readable.from([Buffer.from(`%PDF-1.7\nCandidate-${i}`)]),
        filename: `candidate-${i}.pdf`,
        mimeType: 'application/pdf',
        metadata: { universityId: 'univ-1', uploaderId: 'user-1' },
        inspectHeader: (header) => inspectUploadedFileHeader('application/pdf', header),
        onStreamOpen: (id) => openedIds.push(String(id)),
      });
      createdIds.push(String(uploaded.gridFsId));
      const storedDoc = bucket.files.get(String(uploaded.gridFsId));
      storedDoc.uploadDate = tenMinutesAgo;
      assert.equal(storedDoc.metadata.uploadState, 'staged');
      assert.ok(storedDoc.metadata.uploadClaimId);
    }

    assert.deepEqual(openedIds, createdIds);

    const cutoff = new Date(Date.now() - 60 * 1000);
    const page1 = await adapter.listUploadCandidatesOlderThan({ olderThan: cutoff, limit: 2 });
    const page2 = await adapter.listUploadCandidatesOlderThan({
      olderThan: cutoff,
      afterId: page1[page1.length - 1]._id,
      limit: 2,
    });
    const page3 = await adapter.listUploadCandidatesOlderThan({
      olderThan: cutoff,
      afterId: page2[page2.length - 1]._id,
      limit: 2,
    });

    assert.equal(page1.length, 2);
    assert.equal(page2.length, 2);
    assert.equal(page3.length, 1);

    const pagedIds = [...page1, ...page2, ...page3].map((d) => String(d._id));
    assert.deepEqual(pagedIds, [...createdIds].sort());
  });
});
