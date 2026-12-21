import { z } from 'zod';
import { AppError } from '../../shared/errors/AppError.js';
import { HTTP_STATUS } from '../../shared/constants/statusCodes.js';
import {
  REPORT_CATEGORIES,
  REPORT_STATUSES,
  REPORT_TARGET_TYPES,
  RESOLUTION_ACTIONS,
  RESOLUTION_OUTCOMES,
} from './report.model.js';

const OBJECT_ID_REGEX = /^[a-fA-F0-9]{24}$/;
export const MAX_MODERATION_PAGE = 10000;
const REPORT_STATUS_VALUES = Object.freeze(Object.values(REPORT_STATUSES));

const FORBIDDEN_OWNERSHIP_FIELDS = Object.freeze([
  'universityId',
  'reporterId',
  'userId',
  'actorId',
  'moderatorId',
  'resolvedBy',
]);

export const objectIdSchema = z
  .string({ required_error: 'ID is required', invalid_type_error: 'ID must be a string' })
  .trim()
  .regex(OBJECT_ID_REGEX, 'Must be a valid MongoDB ObjectId');

const optionalObjectIdSchema = z.preprocess((value) => {
  if (value === undefined || value === null || value === '') {
    return undefined;
  }
  return typeof value === 'string' ? value.trim() : value;
}, objectIdSchema.optional());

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

function optionalBoundedStringSchema(minLength, maxLength, label) {
  return z.preprocess(
    (value) => {
      if (value === undefined || value === null) {
        return undefined;
      }
      if (typeof value === 'string') {
        const trimmed = value.trim();
        return trimmed === '' ? undefined : trimmed;
      }
      return value;
    },
    z
      .string({ invalid_type_error: `${label} must be a string` })
      .min(minLength, `${label} must be at least ${minLength} characters`)
      .max(maxLength, `${label} cannot exceed ${maxLength} characters`)
      .optional()
  );
}

const optionalStatusFilterSchema = z.preprocess((value) => {
  if (value === undefined || value === null || value === '') {
    return undefined;
  }
  return typeof value === 'string' ? value.trim() : value;
}, z.enum(REPORT_STATUS_VALUES).optional());

const optionalTargetTypeFilterSchema = z.preprocess((value) => {
  if (value === undefined || value === null || value === '') {
    return undefined;
  }
  return typeof value === 'string' ? value.trim() : value;
}, z.enum(REPORT_TARGET_TYPES).optional());

const suggestionEditsSchema = z
  .object({
    title: optionalBoundedStringSchema(2, 200, 'Edit title'),
    summary: optionalBoundedStringSchema(2, 1000, 'Edit summary'),
    content: optionalBoundedStringSchema(5, 5000, 'Edit content'),
  })
  .strict()
  .refine(
    (edits) =>
      edits.title !== undefined || edits.summary !== undefined || edits.content !== undefined,
    'Edits must include at least one of title, summary, or content'
  );

const resourceActionBodySchema = z
  .object({
    reason: optionalBoundedStringSchema(3, 1000, 'Moderation reason'),
  })
  .strict()
  .optional()
  .default({});

const resolveReportBodySchema = z
  .object({
    outcome: z.enum(RESOLUTION_OUTCOMES, {
      required_error: 'Resolution outcome is required',
    }),
    action: z.enum(RESOLUTION_ACTIONS).optional(),
    note: optionalBoundedStringSchema(3, 1000, 'Resolution note'),
    edits: suggestionEditsSchema.optional(),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (data.outcome === 'dismiss') {
      if (data.action !== undefined && data.action !== 'none') {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['action'],
          message: 'Dismissed reports cannot specify a target moderation action',
        });
      }
      if (data.edits !== undefined) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['edits'],
          message: 'Dismissed reports cannot include edits',
        });
      }
      return;
    }

    if (!data.action || data.action === 'none') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['action'],
        message: 'action_taken requires a specific target moderation action',
      });
    }

    if (data.edits !== undefined && data.action !== 'edit_suggestion') {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['edits'],
        message: 'edits are only valid for edit_suggestion actions',
      });
    }

    if (data.action === 'edit_suggestion' && !data.edits) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['edits'],
        message: 'edit_suggestion action requires an edits object',
      });
    }
  });

/**
 * Reject client-supplied identity or tenant ownership fields if passed directly
 * outside Zod-parsed HTTP envelopes.
 */
export function assertNoClientOwnershipFields(input) {
  if (!input || typeof input !== 'object') {
    return;
  }
  const forbidden = FORBIDDEN_OWNERSHIP_FIELDS.filter((field) =>
    Object.prototype.hasOwnProperty.call(input, field)
  );
  if (forbidden.length > 0) {
    throw new AppError(
      `Client-supplied ownership fields are not allowed: ${forbidden.join(', ')}`,
      HTTP_STATUS.BAD_REQUEST,
      'VALIDATION_ERROR'
    );
  }
}

export const moderationValidation = {
  listPending: z.object({
    query: z
      .object({
        page: positiveIntQuerySchema(1, MAX_MODERATION_PAGE),
        limit: positiveIntQuerySchema(20, 100),
      })
      .strict(),
  }),

  resourceAction: z.object({
    params: z
      .object({
        id: objectIdSchema,
      })
      .strict(),
    body: resourceActionBodySchema,
  }),

  createReport: z.object({
    body: z
      .object({
        targetType: z.enum(REPORT_TARGET_TYPES, {
          required_error: 'targetType is required',
        }),
        targetId: objectIdSchema,
        category: z.enum(REPORT_CATEGORIES).optional().default('other'),
        reason: z
          .string({ required_error: 'Report reason is required' })
          .trim()
          .min(5, 'Report reason must be at least 5 characters')
          .max(1000, 'Report reason cannot exceed 1000 characters'),
      })
      .strict(),
  }),

  listReports: z.object({
    query: z
      .object({
        status: optionalStatusFilterSchema,
        targetType: optionalTargetTypeFilterSchema,
        targetId: optionalObjectIdSchema,
        page: positiveIntQuerySchema(1, MAX_MODERATION_PAGE),
        limit: positiveIntQuerySchema(20, 100),
      })
      .strict(),
  }),

  resolveReport: z.object({
    params: z
      .object({
        id: objectIdSchema,
      })
      .strict(),
    body: resolveReportBodySchema,
  }),
};

/**
 * Parse `{ body, query, params }` with a Zod schema, producing consistent
 * `VALIDATION_ERROR` AppErrors even when shared `validate` middleware is a stub.
 */
export function parseModerationRequest(schema, req) {
  try {
    return schema.parse({
      body: req?.body || {},
      query: req?.query || {},
      params: req?.params || {},
    });
  } catch (err) {
    if (err?.name === 'ZodError') {
      const details = err.errors.map((issue) => `${issue.path.join('.')}: ${issue.message}`);
      throw new AppError(details.join(', '), HTTP_STATUS.BAD_REQUEST, 'VALIDATION_ERROR');
    }
    throw err;
  }
}
