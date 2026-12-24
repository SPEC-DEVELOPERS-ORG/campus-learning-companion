import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  createUploadStreamValidator,
  inspectUploadedFileHeader,
  isValidExternalVideoUrl,
  libraryValidation,
  MAX_RESOURCE_PAGE,
  parseLibraryRequest,
  validateDeclaredUploadFile,
} from './library.validation.js';

const VALID_ID = '675f00000000000000000001';

describe('Library validation', () => {
  it('accepts valid document and image MIME/extension pairs and matching magic bytes', () => {
    assert.equal(
      validateDeclaredUploadFile({ mimetype: 'application/pdf', originalname: 'notes.pdf' }),
      'application/pdf'
    );
    assert.equal(
      validateDeclaredUploadFile({ mimetype: 'image/png', originalname: 'diagram.png' }),
      'image/png'
    );

    assert.doesNotThrow(() =>
      inspectUploadedFileHeader('application/pdf', Buffer.from('%PDF-1.7\n...'))
    );
    assert.doesNotThrow(() =>
      inspectUploadedFileHeader(
        'image/png',
        Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00])
      )
    );
    assert.doesNotThrow(() =>
      inspectUploadedFileHeader('image/jpeg', Buffer.from([0xff, 0xd8, 0xff, 0xe0]))
    );
    assert.doesNotThrow(() =>
      inspectUploadedFileHeader('image/webp', Buffer.from('RIFF1234WEBP....'))
    );
    assert.doesNotThrow(() =>
      inspectUploadedFileHeader('text/plain', Buffer.from('Chapter 1: Operating Systems'))
    );
  });

  it('rejects video file uploads (LIB-04), disallowed MIME types, and extension spoofing', () => {
    assert.throws(
      () => validateDeclaredUploadFile({ mimetype: 'video/mp4', originalname: 'lecture.mp4' }),
      (err) => err.code === 'VIDEO_FILE_NOT_ALLOWED'
    );

    assert.throws(
      () =>
        validateDeclaredUploadFile({
          mimetype: 'application/x-msdownload',
          originalname: 'virus.exe',
        }),
      (err) => err.code === 'INVALID_FILE_TYPE'
    );

    assert.throws(
      () =>
        validateDeclaredUploadFile({
          mimetype: 'image/svg+xml',
          originalname: 'xss.svg',
        }),
      (err) => err.code === 'INVALID_FILE_TYPE'
    );

    assert.throws(
      () =>
        validateDeclaredUploadFile({
          mimetype: 'application/pdf',
          originalname: 'malware.exe',
        }),
      (err) => err.code === 'FILE_EXTENSION_MISMATCH'
    );
  });

  it('rejects disguised files whose magic bytes do not match declared MIME type', () => {
    // Windows PE executable renamed to notes.pdf
    assert.throws(
      () => inspectUploadedFileHeader('application/pdf', Buffer.from('MZ\x90\x00\x03\x00')),
      (err) => err.code === 'INVALID_FILE_CONTENT'
    );

    // HTML/script disguised as text/plain
    assert.throws(
      () => inspectUploadedFileHeader('text/plain', Buffer.from('<script>alert(1)</script>')),
      (err) => err.code === 'INVALID_FILE_CONTENT'
    );
  });

  it('validates external video URLs safely', () => {
    assert.equal(isValidExternalVideoUrl('https://www.youtube.com/watch?v=abc123'), true);
    assert.equal(isValidExternalVideoUrl('http://ocw.mit.edu/courses/lecture1'), true);
    assert.equal(isValidExternalVideoUrl('javascript:alert(1)'), false);
    assert.equal(isValidExternalVideoUrl('data:text/html,<script>1</script>'), false);
    assert.equal(isValidExternalVideoUrl('ftp://example.com/file.mp4'), false);
    assert.equal(isValidExternalVideoUrl('https://user:pass@example.com/video'), false);
    assert.equal(isValidExternalVideoUrl('not a url'), false);
  });

  it('strips client-supplied universityId and enforces examYear rules in createResource', () => {
    const parsedExam = parseLibraryRequest(libraryValidation.createResource, {
      body: {
        universityId: '675f00000000000000000099',
        courseId: VALID_ID,
        type: 'exam',
        title: 'Midterm 2023',
        examYear: '2023',
      },
    });
    assert.equal(parsedExam.body.examYear, 2023);
    assert.equal(parsedExam.body.universityId, undefined);

    assert.throws(
      () =>
        parseLibraryRequest(libraryValidation.createResource, {
          body: {
            courseId: VALID_ID,
            type: 'notes',
            title: 'Notes with examYear',
            examYear: '2023',
          },
        }),
      (err) => err.code === 'VALIDATION_ERROR'
    );

    assert.throws(
      () =>
        parseLibraryRequest(libraryValidation.createResource, {
          body: {
            courseId: VALID_ID,
            type: 'video',
            title: 'Missing URL',
          },
        }),
      (err) => err.code === 'VALIDATION_ERROR'
    );
  });

  it('validates UTF-8 text streams consistently across arbitrary chunk boundaries', () => {
    // 1. Valid multi-byte UTF-8 ('é' = 0xC3 0xA9) split across chunks passes onEnd().
    const validValidator = createUploadStreamValidator('text/plain');
    validValidator.onChunk(Buffer.from('a'.repeat(63)));
    validValidator.onChunk(Buffer.from([0xc3]));
    validValidator.onChunk(Buffer.from([0xa9]));
    assert.doesNotThrow(() => validValidator.onEnd());

    // 2. Trailing truncated multi-byte UTF-8 fails at EOF.
    const truncatedValidator = createUploadStreamValidator('text/plain');
    truncatedValidator.onChunk(Buffer.from('Notes '));
    truncatedValidator.onChunk(Buffer.from([0xc3]));
    assert.throws(
      () => truncatedValidator.onEnd(),
      (err) => err.code === 'INVALID_FILE_CONTENT'
    );

    // 3. NUL byte after 64 bytes still fails.
    const lateNullValidator = createUploadStreamValidator('text/plain');
    lateNullValidator.onChunk(Buffer.from('A'.repeat(70)));
    assert.throws(
      () => lateNullValidator.onChunk(Buffer.from('B\x00C')),
      (err) => err.code === 'INVALID_FILE_CONTENT'
    );

    // 4. <script> padded by >64 spaces and split across chunks still fails.
    const splitScriptValidator = createUploadStreamValidator('text/markdown');
    splitScriptValidator.onChunk(Buffer.from(' '.repeat(80)));
    splitScriptValidator.onChunk(Buffer.from('<scr'));
    assert.throws(
      () => splitScriptValidator.onChunk(Buffer.from('ipt>alert(1)</script>')),
      (err) => err.code === 'INVALID_FILE_CONTENT'
    );

    // 5. 64-byte header ending on "<script" followed by "ure..." is valid plain text,
    //    whereas reaching EOF with "<script" still rejects in onEnd().
    const wordContinuation = Buffer.from(`${' '.repeat(57)}<scripture is a word`);
    assert.doesNotThrow(() =>
      inspectUploadedFileHeader('text/plain', wordContinuation.subarray(0, 64))
    );
    const wordStreamValidator = createUploadStreamValidator('text/plain');
    wordStreamValidator.onChunk(wordContinuation.subarray(0, 64));
    wordStreamValidator.onChunk(wordContinuation.subarray(64));
    assert.doesNotThrow(() => wordStreamValidator.onEnd());

    const truncatedScriptOnly = Buffer.from(`${' '.repeat(57)}<script`);
    const eofScriptValidator = createUploadStreamValidator('text/plain');
    eofScriptValidator.onChunk(truncatedScriptOnly);
    assert.throws(
      () => eofScriptValidator.onEnd(),
      (err) => err.code === 'INVALID_FILE_CONTENT'
    );
  });

  it('rejects listResources page numbers above MAX_RESOURCE_PAGE', () => {
    assert.throws(
      () =>
        parseLibraryRequest(libraryValidation.listResources, {
          query: { page: String(MAX_RESOURCE_PAGE + 1), limit: '1' },
        }),
      (err) => err.code === 'VALIDATION_ERROR'
    );
  });

  it('distinguishes OOXML documents (.docx/.pptx/.xlsx) from generic ZIPs and mismatched Office archives', () => {
    function buildZipBuffer(entries) {
      const parts = [];
      for (const [name, content] of entries) {
        const nameBuf = Buffer.from(name, 'utf8');
        const dataBuf = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8');
        const header = Buffer.alloc(30);
        header.writeUInt32LE(0x04034b50, 0);
        header.writeUInt16LE(20, 4);
        header.writeUInt16LE(0, 6);
        header.writeUInt16LE(0, 8);
        header.writeUInt32LE(dataBuf.length, 18);
        header.writeUInt32LE(dataBuf.length, 22);
        header.writeUInt16LE(nameBuf.length, 26);
        header.writeUInt16LE(0, 28);
        parts.push(header, nameBuf, dataBuf);
      }
      const eocd = Buffer.alloc(22);
      eocd.writeUInt32LE(0x06054b50, 0);
      parts.push(eocd);
      return Buffer.concat(parts);
    }

    function runStreamValidator(mimeType, buffer, chunkSize = 11) {
      const validator = createUploadStreamValidator(mimeType);
      for (let i = 0; i < buffer.length; i += chunkSize) {
        validator.onChunk(buffer.subarray(i, i + chunkSize));
      }
      validator.onEnd();
    }

    const docxMime = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    const pptxMime = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
    const xlsxMime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

    const validDocx = buildZipBuffer([
      ['[Content_Types].xml', '<Types></Types>'],
      ['word/document.xml', '<w:document/>'],
    ]);
    const validPptx = buildZipBuffer([
      ['[Content_Types].xml', '<Types></Types>'],
      ['ppt/presentation.xml', '<p:presentation/>'],
    ]);
    const validXlsx = buildZipBuffer([
      ['[Content_Types].xml', '<Types></Types>'],
      ['xl/workbook.xml', '<workbook/>'],
    ]);
    const genericZip = buildZipBuffer([['README.txt', 'just a plain zip archive']]);

    assert.doesNotThrow(() => runStreamValidator(docxMime, validDocx));
    assert.doesNotThrow(() => runStreamValidator(pptxMime, validPptx));
    assert.doesNotThrow(() => runStreamValidator(xlsxMime, validXlsx));

    for (const mime of [docxMime, pptxMime, xlsxMime]) {
      assert.throws(
        () => runStreamValidator(mime, genericZip),
        (err) => err.code === 'INVALID_FILE_CONTENT'
      );
    }

    assert.throws(
      () => runStreamValidator(docxMime, validPptx),
      (err) => err.code === 'INVALID_FILE_CONTENT'
    );
    assert.throws(
      () => runStreamValidator(xlsxMime, validDocx),
      (err) => err.code === 'INVALID_FILE_CONTENT'
    );
  });

  it('distinguishes OLE2 compound Office files (.doc/.ppt/.xls) from generic OLE2 containers and cross-format spoofs', () => {
    function buildOle2Buffer(streamNames, dirSectorIndex = 3) {
      const sectorSize = 512;
      const totalSectors = dirSectorIndex + 1;
      const buf = Buffer.alloc((totalSectors + 1) * sectorSize);

      // MS-CFB v3 header (512 bytes)
      Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]).copy(buf, 0);
      buf.writeUInt16LE(0x003e, 24);
      buf.writeUInt16LE(0x0003, 26);
      buf.writeUInt16LE(0xfffe, 28);
      buf.writeUInt16LE(9, 30);
      buf.writeUInt16LE(6, 32);
      buf.writeUInt32LE(1, 44); // 1 FAT sector
      buf.writeUInt32LE(dirSectorIndex, 48); // Directory sector after intermediate payload sectors
      buf.writeUInt32LE(4096, 56);
      buf.writeUInt32LE(0xfffffffe, 60);
      buf.writeUInt32LE(0xfffffffe, 68);
      buf.writeUInt32LE(0, 76);
      for (let i = 1; i < 109; i += 1) {
        buf.writeUInt32LE(0xffffffff, 76 + i * 4);
      }

      const dirOffset = (dirSectorIndex + 1) * sectorSize;
      streamNames.forEach((name, idx) => {
        if (idx >= 4) return;
        const entryOffset = dirOffset + idx * 128;
        const nameUtf16 = Buffer.from(`${name}\0`, 'utf16le');
        nameUtf16.copy(buf, entryOffset, 0, Math.min(64, nameUtf16.length));
        buf.writeUInt16LE(nameUtf16.length, entryOffset + 64);
        buf.writeUInt8(idx === 0 ? 5 : 2, entryOffset + 66); // Root or Stream
        buf.writeUInt8(1, entryOffset + 67);
      });

      return buf;
    }

    function runOleValidator(mimeType, buffer, chunkSize = 13) {
      const validator = createUploadStreamValidator(mimeType);
      for (let i = 0; i < buffer.length; i += chunkSize) {
        validator.onChunk(buffer.subarray(i, i + chunkSize));
      }
      validator.onEnd();
    }

    const docMime = 'application/msword';
    const pptMime = 'application/vnd.ms-powerpoint';
    const xlsMime = 'application/vnd.ms-excel';

    const validDoc = buildOle2Buffer(['Root Entry', 'WordDocument']);
    const validPpt = buildOle2Buffer(['Root Entry', 'PowerPoint Document']);
    const validXls = buildOle2Buffer(['Root Entry', 'Workbook']);
    const genericOle2 = buildOle2Buffer(['Root Entry', '\u0005SummaryInformation']);

    assert.doesNotThrow(() => runOleValidator(docMime, validDoc));
    assert.doesNotThrow(() => runOleValidator(pptMime, validPpt));
    assert.doesNotThrow(() => runOleValidator(xlsMime, validXls));

    for (const mime of [docMime, pptMime, xlsMime]) {
      assert.throws(
        () => runOleValidator(mime, genericOle2),
        (err) => err.code === 'INVALID_FILE_CONTENT'
      );
    }

    assert.throws(
      () => runOleValidator(docMime, validXls),
      (err) => err.code === 'INVALID_FILE_CONTENT'
    );
    assert.throws(
      () => runOleValidator(pptMime, validDoc),
      (err) => err.code === 'INVALID_FILE_CONTENT'
    );
  });

  it('processes OOXML chunks >32 KiB incrementally and blocks padding/cross-format bypasses', () => {
    function buildZipBuffer(entries) {
      const parts = [];
      for (const [name, content] of entries) {
        const nameBuf = Buffer.from(name, 'utf8');
        const dataBuf = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8');
        const header = Buffer.alloc(30);
        header.writeUInt32LE(0x04034b50, 0);
        header.writeUInt16LE(20, 4);
        header.writeUInt16LE(0, 6);
        header.writeUInt16LE(0, 8);
        header.writeUInt32LE(dataBuf.length, 18);
        header.writeUInt32LE(dataBuf.length, 22);
        header.writeUInt16LE(nameBuf.length, 26);
        header.writeUInt16LE(0, 28);
        parts.push(header, nameBuf, dataBuf);
      }
      const eocd = Buffer.alloc(22);
      eocd.writeUInt32LE(0x06054b50, 0);
      parts.push(eocd);
      return Buffer.concat(parts);
    }

    function runStream(mimeType, buffer, chunkSize) {
      const validator = createUploadStreamValidator(mimeType);
      for (let i = 0; i < buffer.length; i += chunkSize) {
        validator.onChunk(buffer.subarray(i, i + chunkSize));
      }
      validator.onEnd();
    }

    const docxMime = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    const pptxMime = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
    const xlsxMime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

    // Finding D: single incoming chunk > 32 KiB succeeds identically to small chunks
    const largeChunkDocx = buildZipBuffer([
      ['[Content_Types].xml', '<Types/>'],
      ['media/cover.bin', Buffer.alloc(48 * 1024, 0x41)],
      ['word/document.xml', '<w:document/>'],
    ]);
    assert.doesNotThrow(() => runStream(docxMime, largeChunkDocx, largeChunkDocx.length));
    assert.doesNotThrow(() => runStream(docxMime, largeChunkDocx, 19));

    const largeChunkPptx = buildZipBuffer([
      ['[Content_Types].xml', '<Types/>'],
      ['media/slide-bg.bin', Buffer.alloc(44 * 1024, 0x42)],
      ['ppt/presentation.xml', '<p:presentation/>'],
    ]);
    assert.doesNotThrow(() => runStream(pptxMime, largeChunkPptx, largeChunkPptx.length));

    const largeChunkXlsx = buildZipBuffer([
      ['[Content_Types].xml', '<Types/>'],
      ['media/calc.bin', Buffer.alloc(44 * 1024, 0x43)],
      ['xl/workbook.xml', '<workbook/>'],
    ]);
    assert.doesNotThrow(() => runStream(xlsxMime, largeChunkXlsx, largeChunkXlsx.length));

    // Unfinished local file header exceeding 32 KiB limit still fails cleanly
    const oversizedHeader = Buffer.alloc(40 * 1024, 0x41);
    oversizedHeader.writeUInt32LE(0x04034b50, 0);
    oversizedHeader.writeUInt16LE(100, 26); // fileNameLen = 100
    oversizedHeader.writeUInt16LE(40 * 1024, 28); // extraLen > 32 KiB
    assert.throws(
      () => runStream(docxMime, oversizedHeader, 8192),
      (err) => err.code === 'INVALID_FILE_CONTENT'
    );

    // Finding E: [Content_Types].xml + >256 KiB padding + ppt/presentation.xml must be rejected as DOCX
    const paddedCrossFormat = buildZipBuffer([
      ['[Content_Types].xml', '<Types/>'],
      ['junk/padding.bin', Buffer.alloc(270 * 1024, 0x44)],
      ['ppt/presentation.xml', '<p:presentation/>'],
    ]);
    assert.throws(
      () => runStream(docxMime, paddedCrossFormat, 4096),
      (err) => err.code === 'INVALID_FILE_CONTENT'
    );
    assert.throws(
      () => runStream(xlsxMime, paddedCrossFormat, 64 * 1024),
      (err) => err.code === 'INVALID_FILE_CONTENT'
    );

    // Padding + [Content_Types].xml without target Office root dir is also rejected
    const paddedGenericContentTypes = buildZipBuffer([
      ['[Content_Types].xml', '<Types/>'],
      ['junk/padding.bin', Buffer.alloc(270 * 1024, 0x45)],
    ]);
    assert.throws(
      () => runStream(docxMime, paddedGenericContentTypes, 16 * 1024),
      (err) => err.code === 'INVALID_FILE_CONTENT'
    );

    // Valid DOCX with media before word/document.xml passes even beyond 256 KiB payload offset
    const validLargeMediaDocx = buildZipBuffer([
      ['[Content_Types].xml', '<Types/>'],
      ['docProps/thumbnail.bin', Buffer.alloc(270 * 1024, 0x46)],
      ['word/document.xml', '<w:document/>'],
    ]);
    assert.doesNotThrow(() => runStream(docxMime, validLargeMediaDocx, 16 * 1024));

    // Plain ZIP containing a word/ folder without [Content_Types].xml is rejected
    const nonOoxmlWordFolderZip = buildZipBuffer([['word/notes.txt', 'hello']]);
    assert.throws(
      () => runStream(docxMime, nonOoxmlWordFolderZip, 64),
      (err) => err.code === 'INVALID_FILE_CONTENT'
    );
  });

  it('follows MS-CFB FAT directory chains across fragmented non-contiguous OLE2 sectors', () => {
    function buildFragmentedOle2({ dirEntriesSec1, dirEntriesSec5, firstDirSector = 1 }) {
      const S = 512;
      const buf = Buffer.alloc(7 * S, 0);
      Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]).copy(buf, 0);
      buf.writeUInt16LE(0x003e, 24);
      buf.writeUInt16LE(0x0003, 26);
      buf.writeUInt16LE(0xfffe, 28);
      buf.writeUInt16LE(9, 30);
      buf.writeUInt16LE(6, 32);
      buf.writeUInt32LE(1, 44);
      buf.writeUInt32LE(firstDirSector, 48);
      buf.writeUInt32LE(4096, 56);
      buf.writeUInt32LE(0xfffffffe, 60);
      buf.writeUInt32LE(0xfffffffe, 68);
      buf.writeUInt32LE(0, 76);
      for (let i = 1; i < 109; i += 1) {
        buf.writeUInt32LE(0xffffffff, 76 + i * 4);
      }

      const fatOff = 1 * S;
      for (let i = 0; i < 128; i += 1) {
        buf.writeUInt32LE(0xffffffff, fatOff + i * 4);
      }
      buf.writeUInt32LE(0xfffffffd, fatOff + 0 * 4); // FATSECT
      buf.writeUInt32LE(5, fatOff + 1 * 4); // dir sector 1 -> sector 5
      buf.writeUInt32LE(3, fatOff + 2 * 4); // payload sectors 2 -> 3 -> 4
      buf.writeUInt32LE(4, fatOff + 3 * 4);
      buf.writeUInt32LE(0xfffffffe, fatOff + 4 * 4);
      buf.writeUInt32LE(0xfffffffe, fatOff + 5 * 4); // dir ENDOFCHAIN

      const writeEntries = (sec, entries) => {
        entries.forEach(([name, type], idx) => {
          const off = (sec + 1) * S + idx * 128;
          const u = Buffer.from(`${name}\0`, 'utf16le');
          u.copy(buf, off, 0, Math.min(64, u.length));
          buf.writeUInt16LE(u.length, off + 64);
          buf.writeUInt8(type, off + 66);
          buf.writeUInt8(1, off + 67);
        });
      };

      writeEntries(1, dirEntriesSec1);
      buf.fill(0x55, (2 + 1) * S, (5 + 1) * S); // Intermediate non-directory payload sectors
      writeEntries(5, dirEntriesSec5);
      return buf;
    }

    function runOle(mimeType, buffer, chunkSize) {
      const validator = createUploadStreamValidator(mimeType);
      for (let i = 0; i < buffer.length; i += chunkSize) {
        validator.onChunk(buffer.subarray(i, i + chunkSize));
      }
      validator.onEnd();
    }

    const docMime = 'application/msword';
    const pptMime = 'application/vnd.ms-powerpoint';
    const xlsMime = 'application/vnd.ms-excel';

    const fragDoc = buildFragmentedOle2({
      dirEntriesSec1: [
        ['Root Entry', 5],
        ['\x01CompObj', 2],
        ['1Table', 2],
        ['\x05SummaryInformation', 2],
      ],
      dirEntriesSec5: [['WordDocument', 2]],
    });
    const fragPpt = buildFragmentedOle2({
      dirEntriesSec1: [
        ['Root Entry', 5],
        ['\x01CompObj', 2],
        ['Current User', 2],
        ['Pictures', 2],
      ],
      dirEntriesSec5: [['PowerPoint Document', 2]],
    });
    const fragXls = buildFragmentedOle2({
      dirEntriesSec1: [
        ['Root Entry', 5],
        ['\x01CompObj', 2],
        ['\x05SummaryInformation', 2],
        ['\x05DocumentSummaryInformation', 2],
      ],
      dirEntriesSec5: [['Workbook', 2]],
    });

    for (const chunkSize of [13, 64, 512, 4096]) {
      assert.doesNotThrow(() => runOle(docMime, fragDoc, chunkSize));
      assert.doesNotThrow(() => runOle(pptMime, fragPpt, chunkSize));
      assert.doesNotThrow(() => runOle(xlsMime, fragXls, chunkSize));
    }

    // Fragmented cross-format spoof (PowerPoint Document in chained sector 5 uploaded as .doc) rejects
    assert.throws(
      () => runOle(docMime, fragPpt, 64),
      (err) => err.code === 'INVALID_FILE_CONTENT'
    );
    assert.throws(
      () => runOle(xlsMime, fragDoc, 128),
      (err) => err.code === 'INVALID_FILE_CONTENT'
    );
  });

  it('rejects trailing forbidden OOXML entries and encrypted OOXML packages consistently', () => {
    function buildZipBuffer(entries) {
      const parts = [];
      for (const [name, content, flags = 0] of entries) {
        const nameBuf = Buffer.from(name, 'utf8');
        const dataBuf = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8');
        const header = Buffer.alloc(30);
        header.writeUInt32LE(0x04034b50, 0);
        header.writeUInt16LE(20, 4);
        header.writeUInt16LE(flags, 6);
        header.writeUInt16LE(0, 8);
        header.writeUInt32LE(flags & 0x0008 ? 0 : dataBuf.length, 18);
        header.writeUInt32LE(flags & 0x0008 ? 0 : dataBuf.length, 22);
        header.writeUInt16LE(nameBuf.length, 26);
        header.writeUInt16LE(0, 28);
        parts.push(header, nameBuf, dataBuf);
        if (flags & 0x0008) {
          const dd = Buffer.alloc(16);
          dd.writeUInt32LE(0x08074b50, 0);
          dd.writeUInt32LE(0, 4);
          dd.writeUInt32LE(dataBuf.length, 8);
          dd.writeUInt32LE(dataBuf.length, 12);
          parts.push(dd);
        }
      }
      const cd = Buffer.alloc(46);
      cd.writeUInt32LE(0x02014b50, 0);
      parts.push(cd);
      return Buffer.concat(parts);
    }

    function runStream(mimeType, buffer, chunkSize = 37) {
      const validator = createUploadStreamValidator(mimeType);
      for (let i = 0; i < buffer.length; i += chunkSize) {
        validator.onChunk(buffer.subarray(i, i + chunkSize));
      }
      validator.onEnd();
    }

    const docxMime = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
    const pptxMime = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
    const xlsxMime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

    // Trailing forbidden entry placed AFTER both [Content_Types].xml and word/document.xml
    const trailingForbiddenDocx = buildZipBuffer([
      ['[Content_Types].xml', '<Types/>'],
      ['word/document.xml', '<w:document/>'],
      ['ppt/presentation.xml', '<p:presentation/>'],
    ]);
    assert.throws(
      () => runStream(docxMime, trailingForbiddenDocx, 17),
      (err) => err.code === 'INVALID_FILE_CONTENT'
    );

    // Valid large .docx exceeding 512 entries once positive proof exists still passes in bounded work
    const manyEntries = [
      ['[Content_Types].xml', '<Types/>'],
      ['word/document.xml', '<w:document/>'],
    ];
    for (let i = 0; i < 550; i += 1) {
      manyEntries.push([`word/media/img-${i}.bin`, 'x']);
    }
    const largeValidDocx = buildZipBuffer(manyEntries);
    assert.doesNotThrow(() => runStream(docxMime, largeValidDocx, 1024));

    // OOXML bit-3 (0x0008) data descriptor fixtures: valid multi-chunk split across PK\x03\x04
    const dataDescDocx = buildZipBuffer([
      ['[Content_Types].xml', '<Types></Types>', 0x0008],
      ['word/document.xml', '<w:document>notes</w:document>', 0x0008],
      ['word/media/chart.bin', Buffer.from([0x50, 0x4b, 0x03, 0x04, 0, 0]), 0x0008],
    ]);
    assert.doesNotThrow(() => runStream(docxMime, dataDescDocx, 7));

    // Bit-3 data descriptor trailing forbidden entry after positive proof still rejects
    const trailingDataDescForbidden = buildZipBuffer([
      ['[Content_Types].xml', '<Types></Types>', 0x0008],
      ['word/document.xml', '<w:document>ok</w:document>', 0x0008],
      ['word/media/chart.bin', Buffer.from([0x50, 0x4b, 0x03, 0x04, 0, 0]), 0x0008],
      ['ppt/presentation.xml', '<p:presentation/>', 0x0008],
    ]);
    assert.throws(
      () => runStream(docxMime, trailingDataDescForbidden, 13),
      (err) => err.code === 'INVALID_FILE_CONTENT'
    );

    const trailingDataDescEncrypted = buildZipBuffer([
      ['[Content_Types].xml', '<Types></Types>', 0x0008],
      ['word/document.xml', '<w:document>ok</w:document>', 0x0008],
      ['EncryptedPackage', 'cipher', 0x0008],
    ]);
    assert.throws(
      () => runStream(docxMime, trailingDataDescEncrypted, 11),
      (err) => err.code === 'INVALID_FILE_CONTENT'
    );

    // Trailing forbidden entry hidden only in Central Directory (PK\x01\x02) also rejects
    const cdForbiddenName = Buffer.from('EncryptionInfo', 'utf8');
    const cdForbiddenRecord = Buffer.alloc(46 + cdForbiddenName.length);
    cdForbiddenRecord.writeUInt32LE(0x02014b50, 0);
    cdForbiddenRecord.writeUInt16LE(20, 4);
    cdForbiddenRecord.writeUInt16LE(20, 6);
    cdForbiddenRecord.writeUInt16LE(0x0008, 8);
    cdForbiddenRecord.writeUInt16LE(0, 10);
    cdForbiddenRecord.writeUInt16LE(cdForbiddenName.length, 28);
    cdForbiddenName.copy(cdForbiddenRecord, 46);
    const bit3WithCdForbidden = Buffer.concat([
      buildZipBuffer([
        ['[Content_Types].xml', '<Types></Types>', 0x0008],
        ['word/document.xml', '<w:document>ok</w:document>', 0x0008],
      ]),
      cdForbiddenRecord,
    ]);
    assert.throws(
      () => runStream(docxMime, bit3WithCdForbidden, 9),
      (err) => err.code === 'INVALID_FILE_CONTENT'
    );

    // Bit-3 forbidden entry with huge extraLen (>32 KiB) must still inspect filename and reject
    const bigExtraName = Buffer.from('ppt/presentation.xml', 'utf8');
    const bigExtraLen = 40000;
    const bigExtraHeader = Buffer.alloc(30);
    bigExtraHeader.writeUInt32LE(0x04034b50, 0);
    bigExtraHeader.writeUInt16LE(20, 4);
    bigExtraHeader.writeUInt16LE(0x0008, 6);
    bigExtraHeader.writeUInt16LE(0, 8);
    bigExtraHeader.writeUInt16LE(bigExtraName.length, 26);
    bigExtraHeader.writeUInt16LE(bigExtraLen, 28);
    const bit3BigExtraForbidden = Buffer.concat([
      buildZipBuffer([
        ['[Content_Types].xml', '<Types></Types>', 0x0008],
        ['word/document.xml', '<w:document>ok</w:document>', 0x0008],
      ]),
      bigExtraHeader,
      bigExtraName,
      Buffer.alloc(bigExtraLen, 0x41),
    ]);
    assert.throws(
      () => runStream(docxMime, bit3BigExtraForbidden, 4096),
      (err) => err.code === 'INVALID_FILE_CONTENT'
    );

    // Trailing forbidden entry placed AFTER MAX_OOXML_ENTRIES (512) rejects
    const overEntryLimitForbidden = [
      ['[Content_Types].xml', '<Types/>'],
      ['word/document.xml', '<w:document/>'],
    ];
    for (let i = 0; i < 512; i += 1) {
      overEntryLimitForbidden.push([`word/media/ok-${i}.bin`, 'x']);
    }
    overEntryLimitForbidden.push(['ppt/presentation.xml', '<p:presentation/>']);
    assert.throws(
      () => runStream(docxMime, buildZipBuffer(overEntryLimitForbidden), 1024),
      (err) => err.code === 'INVALID_FILE_CONTENT'
    );

    // Trailing forbidden entry placed AFTER MAX_OOXML_HEADER_BYTES (256 KiB) rejects
    function buildZipBufferWithExtra(entries) {
      const parts = [];
      for (const [name, content, extraLen = 0] of entries) {
        const nameBuf = Buffer.from(name, 'utf8');
        const dataBuf = Buffer.isBuffer(content) ? content : Buffer.from(content, 'utf8');
        const header = Buffer.alloc(30 + extraLen);
        header.writeUInt32LE(0x04034b50, 0);
        header.writeUInt16LE(20, 4);
        header.writeUInt32LE(dataBuf.length, 18);
        header.writeUInt32LE(dataBuf.length, 22);
        header.writeUInt16LE(nameBuf.length, 26);
        header.writeUInt16LE(extraLen, 28);
        parts.push(header.subarray(0, 30), nameBuf, header.subarray(30), dataBuf);
      }
      const cd = Buffer.alloc(46);
      cd.writeUInt32LE(0x02014b50, 0);
      parts.push(cd);
      return Buffer.concat(parts);
    }

    const hugeMetadataEntries = [
      ['[Content_Types].xml', '<Types/>'],
      ['word/document.xml', '<w:document/>'],
    ];
    for (let i = 0; i < 18; i += 1) {
      hugeMetadataEntries.push([`word/meta-${i}.bin`, 'x', 16000]);
    }
    const hugeValidDocx = buildZipBufferWithExtra(hugeMetadataEntries);
    assert.doesNotThrow(() => runStream(docxMime, hugeValidDocx, 8192));

    hugeMetadataEntries.push(['xl/workbook.xml', '<workbook/>', 0]);
    assert.throws(
      () => runStream(docxMime, buildZipBufferWithExtra(hugeMetadataEntries), 8192),
      (err) => err.code === 'INVALID_FILE_CONTENT'
    );

    // Malformed / cross-format bit-3 data descriptor ZIP rejects cleanly
    const badDataDescZip = buildZipBuffer([
      ['[Content_Types].xml', '<Types></Types>', 0x0008],
      ['ppt/presentation.xml', '<p:presentation/>', 0x0008],
    ]);
    assert.throws(
      () => runStream(docxMime, badDataDescZip, 11),
      (err) => err.code === 'INVALID_FILE_CONTENT'
    );

    // Encrypted OOXML: standard MS-OFFCRYPTO OLE2 container rejected at header inspection
    const oleEncryptedHeader = Buffer.alloc(64);
    Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]).copy(oleEncryptedHeader, 0);
    for (const mime of [docxMime, pptxMime, xlsxMime]) {
      assert.throws(
        () => inspectUploadedFileHeader(mime, oleEncryptedHeader),
        (err) => err.code === 'INVALID_FILE_CONTENT'
      );
    }

    // Encrypted OOXML entries wrapped in ZIP are also rejected explicitly
    const zipEncrypted = buildZipBuffer([
      ['EncryptionInfo', 'enc-info'],
      ['EncryptedPackage', 'cipher-bytes'],
      ['[Content_Types].xml', '<Types/>'],
      ['word/document.xml', '<w:document/>'],
    ]);
    assert.throws(
      () => runStream(docxMime, zipEncrypted, 13),
      (err) => err.code === 'INVALID_FILE_CONTENT'
    );
  });

  it('supports MS-CFB continuation DIFAT sectors and documents single-pass FAT/directory ordering', () => {
    const S = 512;
    const totalSectors = 14010; // >7.1 MiB -> requires continuation DIFAT for FAT[109] (sectors 13952..14079)
    const buf = Buffer.alloc((totalSectors + 1) * S, 0);
    Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]).copy(buf, 0);
    buf.writeUInt16LE(0x003e, 24);
    buf.writeUInt16LE(0x0003, 26);
    buf.writeUInt16LE(0xfffe, 28);
    buf.writeUInt16LE(9, 30);
    buf.writeUInt16LE(6, 32);
    buf.writeUInt32LE(110, 44); // numFatSectors = 110 (> 109 header slots)
    buf.writeUInt32LE(2, 48); // firstDirSector = 2 (chaining via FAT[0] -> 14000, then FAT[109] -> 14005)
    buf.writeUInt32LE(4096, 56);
    buf.writeUInt32LE(0xfffffffe, 60);
    buf.writeUInt32LE(0, 68); // firstDifatSector = 0
    buf.writeUInt32LE(1, 72); // numDifatSectors = 1
    buf.writeUInt32LE(1, 76); // header DIFAT[0] = physical sector 1 (FAT[0])
    for (let i = 1; i < 109; i += 1) {
      buf.writeUInt32LE(0xffffffff, 76 + i * 4);
    }

    // Continuation DIFAT sector at physical sector 0: entry 0 = FAT[109] at physical sector 3; tail = ENDOFCHAIN
    const difat0Off = (0 + 1) * S;
    buf.fill(0xff, difat0Off, difat0Off + S);
    buf.writeUInt32LE(3, difat0Off + 0 * 4); // FAT[109] = physical sector 3
    buf.writeUInt32LE(0xfffffffe, difat0Off + 127 * 4);

    // FAT[0] at physical sector 1: directory sector 2 -> 14000 (covered by FAT[109])
    const fat0Off = (1 + 1) * S;
    buf.fill(0xff, fat0Off, fat0Off + S);
    buf.writeUInt32LE(14000, fat0Off + 2 * 4);

    // FAT[109] at physical sector 3 (covers sectors 13952..14079): slot (14000 - 13952 = 48) -> 14005 -> ENDOFCHAIN
    const fat109Off = (3 + 1) * S;
    buf.fill(0xff, fat109Off, fat109Off + S);
    buf.writeUInt32LE(14005, fat109Off + (14000 - 13952) * 4);
    buf.writeUInt32LE(0xfffffffe, fat109Off + (14005 - 13952) * 4);

    const writeDirEntries = (sec, entries) => {
      entries.forEach(([name, type], idx) => {
        const off = (sec + 1) * S + idx * 128;
        const u = Buffer.from(`${name}\0`, 'utf16le');
        u.copy(buf, off, 0, Math.min(64, u.length));
        buf.writeUInt16LE(u.length, off + 64);
        buf.writeUInt8(type, off + 66);
        buf.writeUInt8(1, off + 67);
      });
    };

    writeDirEntries(2, [['Root Entry', 5]]);
    writeDirEntries(14000, [['1Table', 2]]);
    writeDirEntries(14005, [['WordDocument', 2]]);

    const runOle = (mime, data, chunkSize = 64 * 1024) => {
      const validator = createUploadStreamValidator(mime);
      for (let i = 0; i < data.length; i += chunkSize) {
        validator.onChunk(data.subarray(i, i + chunkSize));
      }
      validator.onEnd();
    };

    const docMime = 'application/msword';
    const pptMime = 'application/vnd.ms-powerpoint';
    assert.doesNotThrow(() => runOle(docMime, buf, 64 * 1024));
    assert.throws(
      () => runOle(pptMime, buf, 64 * 1024),
      (err) => err.code === 'INVALID_FILE_CONTENT'
    );

    // Cyclic continuation DIFAT sector without WordDocument rejects without infinite loop
    const cyclic = Buffer.alloc(4 * S, 0);
    buf.subarray(0, 512).copy(cyclic, 0);
    cyclic.writeUInt32LE(2, 72); // numDifatSectors = 2
    cyclic.writeUInt32LE(2, 48); // firstDirSector = 2
    writeDirEntries(2, [['Root Entry', 5]]);
    cyclic.writeUInt32LE(0, (0 + 1) * S + 127 * 4); // DIFAT sector 0 points back to itself (cycle)
    assert.throws(
      () => runOle(docMime, cyclic, 512),
      (err) => err.code === 'INVALID_FILE_CONTENT'
    );

    // Ordering flexibility: both Dir1 after FAT0 and Dir1 physically before FAT0 are valid MS-CFB layouts.
    const makeOrderedOle = ({ dir0, dir1, fat0 }) => {
      const small = Buffer.alloc(5 * S, 0);
      Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]).copy(small, 0);
      small.writeUInt16LE(0x003e, 24);
      small.writeUInt16LE(0x0003, 26);
      small.writeUInt16LE(0xfffe, 28);
      small.writeUInt16LE(9, 30);
      small.writeUInt16LE(6, 32);
      small.writeUInt32LE(1, 44);
      small.writeUInt32LE(dir0, 48);
      small.writeUInt32LE(4096, 56);
      small.writeUInt32LE(0xfffffffe, 60);
      small.writeUInt32LE(0xfffffffe, 68);
      small.writeUInt32LE(fat0, 76);
      for (let i = 1; i < 109; i += 1) small.writeUInt32LE(0xffffffff, 76 + i * 4);

      const writeSmallDir = (sec, entries) => {
        entries.forEach(([name, type], idx) => {
          const off = (sec + 1) * S + idx * 128;
          const u = Buffer.from(`${name}\0`, 'utf16le');
          u.copy(small, off, 0, Math.min(64, u.length));
          small.writeUInt16LE(u.length, off + 64);
          small.writeUInt8(type, off + 66);
          small.writeUInt8(1, off + 67);
        });
      };

      const fatOff = (fat0 + 1) * S;
      small.fill(0xff, fatOff, fatOff + S);
      small.writeUInt32LE(dir1, fatOff + dir0 * 4);
      small.writeUInt32LE(0xfffffffe, fatOff + dir1 * 4);
      writeSmallDir(dir0, [['Root Entry', 5]]);
      writeSmallDir(dir1, [['WordDocument', 2]]);
      return small;
    };

    const dir0BeforeFatDir1After = makeOrderedOle({ dir0: 0, fat0: 1, dir1: 3 });
    assert.doesNotThrow(() => runOle(docMime, dir0BeforeFatDir1After, 64));

    const dir1BeforeFat = makeOrderedOle({ dir0: 0, dir1: 1, fat0: 3 });
    assert.doesNotThrow(() => runOle(docMime, dir1BeforeFat, 64));
    assert.doesNotThrow(() => runOle(docMime, dir1BeforeFat, 13));
    assert.throws(
      () => runOle(pptMime, dir1BeforeFat, 64),
      (err) => err.code === 'INVALID_FILE_CONTENT'
    );

    // Chained late-discovered directory sectors dir0 -> dir1 -> dir2 appearing before fat0 preserve logical order.
    const makeThreeDirBeforeFat = ({ dir0Entries, dir1Entries, dir2Entries }) => {
      const small = Buffer.alloc(5 * S, 0);
      Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]).copy(small, 0);
      small.writeUInt16LE(0x003e, 24);
      small.writeUInt16LE(0x0003, 26);
      small.writeUInt16LE(0xfffe, 28);
      small.writeUInt16LE(9, 30);
      small.writeUInt16LE(6, 32);
      small.writeUInt32LE(1, 44);
      small.writeUInt32LE(0, 48); // dir0 = 0
      small.writeUInt32LE(4096, 56);
      small.writeUInt32LE(0xfffffffe, 60);
      small.writeUInt32LE(0xfffffffe, 68);
      small.writeUInt32LE(3, 76); // fat0 = 3
      for (let i = 1; i < 109; i += 1) small.writeUInt32LE(0xffffffff, 76 + i * 4);

      const writeSmallDir = (sec, entries) => {
        entries.forEach(([name, type], idx) => {
          const off = (sec + 1) * S + idx * 128;
          const u = Buffer.from(`${name}\0`, 'utf16le');
          u.copy(small, off, 0, Math.min(64, u.length));
          small.writeUInt16LE(u.length, off + 64);
          small.writeUInt8(type, off + 66);
          small.writeUInt8(1, off + 67);
        });
      };

      const fatOff = (3 + 1) * S;
      small.fill(0xff, fatOff, fatOff + S);
      small.writeUInt32LE(1, fatOff + 0 * 4); // dir0 (0) -> dir1 (1)
      small.writeUInt32LE(2, fatOff + 1 * 4); // dir1 (1) -> dir2 (2)
      small.writeUInt32LE(0xfffffffe, fatOff + 2 * 4);
      writeSmallDir(0, dir0Entries);
      writeSmallDir(1, dir1Entries);
      writeSmallDir(2, dir2Entries);
      return small;
    };

    const validThreeDir = makeThreeDirBeforeFat({
      dir0Entries: [['Root Entry', 5]],
      dir1Entries: [['1Table', 2]],
      dir2Entries: [['WordDocument', 2]],
    });
    assert.doesNotThrow(() => runOle(docMime, validThreeDir, 128));

    const spoofBeforeExpectedThreeDir = makeThreeDirBeforeFat({
      dir0Entries: [['Root Entry', 5]],
      dir1Entries: [['PowerPoint Document', 2]],
      dir2Entries: [['WordDocument', 2]],
    });
    assert.throws(
      () => runOle(docMime, spoofBeforeExpectedThreeDir, 128),
      (err) => err.code === 'INVALID_FILE_CONTENT'
    );
  });
});
