import { z } from 'zod';
import { PROJECT_PROGRESS_STATES } from './project.model.js';

const objectIdSchema = z
  .string()
  .trim()
  .regex(/^[a-fA-F0-9]{24}$/, 'Invalid ObjectId format');

// Matches the Project model's HTTPS GitHub repository URL rule (or empty string to clear).
const githubRepoUrlRegex =
  /^https:\/\/(www\.)?github\.com\/[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+(\.git)?\/?$/;

const githubUrlSchema = z
  .string()
  .trim()
  .refine((value) => value === '' || githubRepoUrlRegex.test(value), {
    message: 'githubUrl must be a valid GitHub repository URL (https://github.com/<owner>/<repo>)',
  });

const paginationQuerySchema = {
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(10),
  order: z.enum(['asc', 'desc']).default('desc'),
};

export const buildlabValidation = {
  listSuggestions: z.object({
    query: z
      .object({
        ...paginationQuerySchema,
        courseId: objectIdSchema.optional(),
        termId: objectIdSchema.optional(),
        sortBy: z.enum(['createdAt', 'updatedAt']).optional(),
      })
      .strict(),
  }),

  createProject: z.object({
    body: z
      .object({
        suggestionId: objectIdSchema,
        progress: z.enum(PROJECT_PROGRESS_STATES).optional(),
        githubUrl: githubUrlSchema.optional(),
      })
      .strict(),
  }),

  listMyProjects: z.object({
    query: z
      .object({
        ...paginationQuerySchema,
        progress: z.enum(PROJECT_PROGRESS_STATES).optional(),
        sortBy: z.enum(['createdAt', 'updatedAt', 'progress']).optional(),
      })
      .strict(),
  }),

  updateProject: z.object({
    params: z.object({
      id: objectIdSchema,
    }),
    body: z
      .object({
        progress: z.enum(PROJECT_PROGRESS_STATES).optional(),
        githubUrl: githubUrlSchema.optional(),
      })
      .strict()
      .refine((data) => Object.keys(data).length > 0, {
        message: 'At least one field must be provided for update',
      }),
  }),
};
