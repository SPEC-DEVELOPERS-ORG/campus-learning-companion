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
});
