import path from 'node:path';
import { z } from 'zod';
import { AppError } from '../../shared/errors/AppError.js';
import { HTTP_STATUS } from '../../shared/constants/statusCodes.js';
import { RESOURCE_TYPES } from './resource.model.js';

export const REPORT_CATEGORIES = Object.freeze([
  'inappropriate',
  'copyright',
  'wrong_course',
  'corrupted',
  'duplicate',
  'other',
]);

const OBJECT_ID_REGEX = /^[a-fA-F0-9]{24}$/;
const MIN_EXAM_YEAR = 1990;
const MAX_EXAM_YEAR = 2100;

const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46, 0x2d]; // %PDF-
const ZIP_MAGIC = [0x50, 0x4b, 0x03, 0x04]; // PK\x03\x04 (OOXML)
const OLE2_MAGIC = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]; // DOC/PPT/XLS
const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const JPEG_MAGIC = [0xff, 0xd8, 0xff];
const RIFF_MAGIC = [0x52, 0x49, 0x46, 0x46]; // RIFF
const WEBP_MAGIC = [0x57, 0x45, 0x42, 0x50]; // WEBP at offset 8

function hasMagicAt(buffer, bytes, offset = 0) {
  if (!Buffer.isBuffer(buffer) || buffer.length < offset + bytes.length) {
    return false;
  }
  for (let i = 0; i < bytes.length; i += 1) {
    if (buffer[offset + i] !== bytes[i]) {
      return false;
    }
  }
  return true;
}

function isSafeUtf8Text(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) {
    return false;
  }
  // Reject NUL bytes (binary content disguised as text) and common binary headers.
  if (buffer.includes(0x00)) {
    return false;
  }
  if (
    hasMagicAt(buffer, [0x4d, 0x5a]) || // MZ (PE/EXE)
    hasMagicAt(buffer, [0x7f, 0x45, 0x4c, 0x46]) || // ELF
    hasMagicAt(buffer, PDF_MAGIC) ||
    hasMagicAt(buffer, ZIP_MAGIC)
  ) {
    return false;
  }

  const sample = buffer.toString('utf8').trimStart();
  if (/^(#!|<\?php|<script\b|<!doctype\s+html|<html\b)/i.test(sample)) {
    return false;
  }
  return true;
}

export const ALLOWED_FILE_RULES = Object.freeze({
  'application/pdf': {
    extensions: ['.pdf'],
    verifyHeader: (buf) => hasMagicAt(buf, PDF_MAGIC),
  },
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': {
    extensions: ['.docx'],
    verifyHeader: (buf) => hasMagicAt(buf, ZIP_MAGIC),
  },
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': {
    extensions: ['.pptx'],
    verifyHeader: (buf) => hasMagicAt(buf, ZIP_MAGIC),
  },
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': {
    extensions: ['.xlsx'],
    verifyHeader: (buf) => hasMagicAt(buf, ZIP_MAGIC),
  },
  'application/msword': {
    extensions: ['.doc'],
    verifyHeader: (buf) => hasMagicAt(buf, OLE2_MAGIC),
  },
  'application/vnd.ms-powerpoint': {
    extensions: ['.ppt'],
    verifyHeader: (buf) => hasMagicAt(buf, OLE2_MAGIC),
  },
  'application/vnd.ms-excel': {
    extensions: ['.xls'],
    verifyHeader: (buf) => hasMagicAt(buf, OLE2_MAGIC),
  },
  'text/plain': {
    extensions: ['.txt', '.md'],
    verifyHeader: isSafeUtf8Text,
  },
  'text/markdown': {
    extensions: ['.md'],
    verifyHeader: isSafeUtf8Text,
  },
  'text/x-markdown': {
    extensions: ['.md'],
    verifyHeader: isSafeUtf8Text,
  },
  'image/png': {
    extensions: ['.png'],
    verifyHeader: (buf) => hasMagicAt(buf, PNG_MAGIC),
  },
  'image/jpeg': {
    extensions: ['.jpg', '.jpeg'],
    verifyHeader: (buf) => hasMagicAt(buf, JPEG_MAGIC),
  },
  'image/webp': {
    extensions: ['.webp'],
    verifyHeader: (buf) => hasMagicAt(buf, RIFF_MAGIC, 0) && hasMagicAt(buf, WEBP_MAGIC, 8),
  },
});

/**
 * Validate declared upload MIME type and matching file extension before streaming.
 * Rejects video files (LIB-04), HTML/SVG, executables, and mismatched extensions.
 */
export function validateDeclaredUploadFile({ mimetype, originalname } = {}) {
  const normalizedMime = String(mimetype || '')
    .split(';')[0]
    .trim()
    .toLowerCase();

  if (normalizedMime.startsWith('video/')) {
    throw new AppError(
      'Video resources must be external URLs rather than uploaded video files',
      HTTP_STATUS.BAD_REQUEST,
      'VIDEO_FILE_NOT_ALLOWED'
    );
  }

  const rule = ALLOWED_FILE_RULES[normalizedMime];
  if (!rule) {
    throw new AppError(
      'Unsupported file type. Only approved documents and images are allowed.',
      HTTP_STATUS.BAD_REQUEST,
      'INVALID_FILE_TYPE'
    );
  }

  const ext = path.extname(String(originalname || '')).toLowerCase();
  if (ext && !rule.extensions.includes(ext)) {
    throw new AppError(
      'File extension does not match the declared file MIME type',
      HTTP_STATUS.BAD_REQUEST,
      'FILE_EXTENSION_MISMATCH'
    );
  }

  return normalizedMime;
}

/**
 * Verify the leading file bytes match the expected signature for the declared MIME type.
 * Ensures disguised executables or spoofed MIME headers are rejected before storage.
 */
export function inspectUploadedFileHeader(mimeType, headerBuffer) {
  const normalizedMime = String(mimeType || '')
    .split(';')[0]
    .trim()
    .toLowerCase();
  const rule = ALLOWED_FILE_RULES[normalizedMime];
  if (!rule || !rule.verifyHeader(headerBuffer)) {
    throw new AppError(
      'Uploaded file content does not match its declared file type',
      HTTP_STATUS.BAD_REQUEST,
      'INVALID_FILE_CONTENT'
    );
  }
}

export function isValidExternalVideoUrl(value) {
  if (typeof value !== 'string') {
    return false;
  }
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > 2048 || /\s/.test(trimmed)) {
    return false;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return false;
    }
    if (parsed.username || parsed.password) {
      return false;
    }
    if (!parsed.hostname || !parsed.hostname.includes('.')) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

const objectIdSchema = z.string().trim().regex(OBJECT_ID_REGEX, 'Invalid ObjectId format');

const optionalObjectIdSchema = z.preprocess((value) => {
  if (value === undefined || value === null || value === '') {
    return undefined;
  }
  return value;
}, objectIdSchema.optional());

const optionalTrimmedStringSchema = z.preprocess((value) => {
  if (value === undefined || value === null) {
    return undefined;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed === '' ? undefined : trimmed;
  }
  return value;
}, z.string().optional());

const optionalExamYearSchema = z.preprocess(
  (value) => {
    if (value === undefined || value === null || value === '') {
      return undefined;
    }
    if (typeof value === 'string') {
      const trimmed = value.trim();
      if (trimmed === '') {
        return undefined;
      }
      if (/^\d+$/.test(trimmed)) {
        return Number(trimmed);
      }
      return value;
    }
    return value;
  },
  z
    .number({ invalid_type_error: 'examYear must be an integer' })
    .int('examYear must be an integer')
    .min(MIN_EXAM_YEAR, `examYear must be ${MIN_EXAM_YEAR} or later`)
    .max(MAX_EXAM_YEAR, `examYear must be ${MAX_EXAM_YEAR} or earlier`)
    .optional()
);

function positiveIntQuerySchema(defaultValue, maxValue) {
  return z.preprocess(
    (value) => {
      if (value === undefined || value === null || value === '') {
        return defaultValue;
      }
      if (typeof value === 'string') {
        const trimmed = value.trim();
        if (trimmed === '') {
          return defaultValue;
        }
        if (/^\d+$/.test(trimmed)) {
          return Number(trimmed);
        }
        return value;
      }
      return value;
    },
    z
      .number({ invalid_type_error: 'Must be a positive integer' })
      .int('Must be an integer')
      .min(1, 'Must be at least 1')
      .max(maxValue, `Must be at most ${maxValue}`)
  );
}

const optionalSearchSchema = z.preprocess((value) => {
  if (value === undefined || value === null) {
    return undefined;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed === '' ? undefined : trimmed;
  }
  return value;
}, z.string().max(100, 'Search query cannot exceed 100 characters').optional());

const optionalTypeFilterSchema = z.preprocess((value) => {
  if (value === undefined || value === null || value === '') {
    return undefined;
  }
  return typeof value === 'string' ? value.trim() : value;
}, z.enum(RESOURCE_TYPES).optional());

const createResourceBodySchema = z
  .object({
    courseId: objectIdSchema,
    type: z.enum(RESOURCE_TYPES),
    title: z
      .string({ required_error: 'Title is required' })
      .trim()
      .min(2, 'Title must be at least 2 characters')
      .max(200, 'Title cannot exceed 200 characters'),
    description: z
      .string()
      .trim()
      .max(2000, 'Description cannot exceed 2000 characters')
      .optional()
      .default(''),
    externalUrl: optionalTrimmedStringSchema,
    examYear: optionalExamYearSchema,
  })
  .superRefine((data, ctx) => {
    if (data.type === 'video') {
      if (!data.externalUrl) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['externalUrl'],
          message: 'Video resources require an externalUrl',
        });
      } else if (!isValidExternalVideoUrl(data.externalUrl)) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['externalUrl'],
          message: 'externalUrl must be a valid http or https URL',
        });
      }
      if (data.examYear !== undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['examYear'],
          message: 'examYear is only supported for exam resources',
        });
      }
      return;
    }

    if (data.externalUrl !== undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['externalUrl'],
        message: 'externalUrl is only supported for video resources',
      });
    }

    if (data.type !== 'exam' && data.examYear !== undefined) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['examYear'],
        message: 'examYear is only supported for exam resources',
      });
    }
  });

export const libraryValidation = {
  createResource: z.object({
    body: createResourceBodySchema,
  }),

  listResources: z.object({
    query: z.object({
      courseId: optionalObjectIdSchema,
      type: optionalTypeFilterSchema,
      examYear: optionalExamYearSchema,
      search: optionalSearchSchema,
      page: positiveIntQuerySchema(1, 10000),
      limit: positiveIntQuerySchema(20, 100),
    }),
  }),

  resourceIdParam: z.object({
    params: z.object({
      id: objectIdSchema,
    }),
  }),

  reportResource: z.object({
    params: z.object({
      id: objectIdSchema,
    }),
    body: z.object({
      reason: z
        .string({ required_error: 'Report reason is required' })
        .trim()
        .min(5, 'Report reason must be at least 5 characters')
        .max(1000, 'Report reason cannot exceed 1000 characters'),
      category: z.enum(REPORT_CATEGORIES).optional().default('other'),
    }),
  }),
};

/**
 * Parse `{ body, query, params }` with a Zod schema, producing consistent
 * `VALIDATION_ERROR` AppErrors even when shared `validate` middleware is a stub.
 */
export function parseLibraryRequest(schema, req) {
  try {
    return schema.parse({
      body: req.body || {},
      query: req.query || {},
      params: req.params || {},
    });
  } catch (err) {
    if (err?.name === 'ZodError') {
      const details = err.errors.map((issue) => `${issue.path.join('.')}: ${issue.message}`);
      throw new AppError(details.join(', '), HTTP_STATUS.BAD_REQUEST, 'VALIDATION_ERROR');
    }
    throw err;
  }
}
