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
});
