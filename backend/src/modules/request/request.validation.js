import { z } from 'zod';
import { REQUEST_STATUSES, WANTED_RESOURCE_TYPES } from './request.model.js';

const objectIdSchema = z
  .string()
  .trim()
  .regex(/^[a-fA-F0-9]{24}$/, 'Invalid ObjectId format');

export const MAX_REQUEST_PAGE = 1000;
export const MAX_SIMILAR_QUERY_LENGTH = 200;

export const requestValidation = {
  idParam: z.object({
    params: z
      .object({
        id: objectIdSchema,
      })
      .strict(),
  }),

  listRequests: z.object({
    query: z
      .object({
        page: z.coerce
          .number()
          .int()
          .min(1)
          .max(MAX_REQUEST_PAGE, `page must be an integer between 1 and ${MAX_REQUEST_PAGE}`)
          .default(1),
        limit: z.coerce.number().int().min(1).max(100).default(10),
        courseId: objectIdSchema.optional(),
        status: z.enum(REQUEST_STATUSES).optional(),
        wantedType: z.enum(WANTED_RESOURCE_TYPES).optional(),
        sortBy: z.enum(['voteCount', 'createdAt']).default('voteCount'),
        order: z.enum(['asc', 'desc']).default('desc'),
      })
      .strict(),
  }),

  checkSimilar: z.object({
    query: z
      .object({
        q: z
          .string()
          .trim()
          .min(1, 'Search query q is required')
          .max(
            MAX_SIMILAR_QUERY_LENGTH,
            `Search query q must be ${MAX_SIMILAR_QUERY_LENGTH} characters or less`
          ),
        courseId: objectIdSchema.optional(),
        wantedType: z.enum(WANTED_RESOURCE_TYPES).optional(),
      })
      .strict(),
  }),

  createRequest: z.object({
    body: z
      .object({
        courseId: objectIdSchema,
        title: z.string().trim().min(1, 'Request title is required'),
        description: z.string().trim().default(''),
        wantedType: z.enum(WANTED_RESOURCE_TYPES),
      })
      .strict(),
  }),

  // v2.1 DEC-07–13: only title and description are editable after creation (while status = open).
  updateRequest: z.object({
    params: z
      .object({
        id: objectIdSchema,
      })
      .strict(),
    body: z
      .object({
        title: z.string().trim().min(1).optional(),
        description: z.string().trim().optional(),
      })
      .strict()
      .refine((data) => Object.keys(data).length > 0, {
        message: 'At least one of title or description must be provided',
      }),
  }),

  fulfillRequest: z.object({
    params: z
      .object({
        id: objectIdSchema,
      })
      .strict(),
    body: z
      .object({
        resourceId: objectIdSchema,
      })
      .strict(),
  }),
};
