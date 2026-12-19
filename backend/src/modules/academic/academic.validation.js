import { z } from 'zod';

const objectIdSchema = z
  .string()
  .trim()
  .regex(/^[a-fA-F0-9]{24}$/, 'Invalid ObjectId format');

const paginationQuerySchema = {
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(10),
  sortBy: z.string().trim().min(1).optional(),
  order: z.enum(['asc', 'desc']).default('asc'),
};

const idParamSchema = z.object({
  params: z.object({
    id: objectIdSchema,
  }),
});

const domainRegex = /^[a-z0-9.-]+\.[a-z]{2,}$/i;

// API contract timestamps are full ISO 8601 UTC strings. Require the `Z`
// designator (offset: false) and convert to Date only after string validation.
const isoUtcDateTime = z
  .string({
    required_error: 'Date is required',
    invalid_type_error: 'Date must be an ISO 8601 UTC timestamp',
  })
  .datetime({ offset: false, message: 'Date must be an ISO 8601 UTC timestamp' })
  .transform((value) => new Date(value));

export const academicValidation = {
  idParam: idParamSchema,

  listUniversities: z.object({
    query: z.object({
      ...paginationQuerySchema,
      isActive: z.enum(['true', 'false']).optional(),
    }),
  }),

  createUniversity: z.object({
    body: z.object({
      name: z.string().trim().min(1, 'University name is required'),
      emailDomain: z
        .string()
        .trim()
        .toLowerCase()
        .regex(domainRegex, 'Invalid email domain format'),
      requestExpiryDays: z.coerce.number().int().min(1).default(90),
      isActive: z.boolean().default(true),
    }),
  }),

  updateUniversity: z.object({
    params: z.object({ id: objectIdSchema }),
    // D2 (Phase 1): the API contract's PATCH body permits only these fields.
    // The database contract lists emailDomain as mutable, so this is a known
    // contract inconsistency; emailDomain remains immutable through PATCH for now.
    body: z
      .object({
        name: z.string().trim().min(1).optional(),
        requestExpiryDays: z.coerce.number().int().min(1).optional(),
        isActive: z.boolean().optional(),
      })
      .strict()
      .refine((data) => Object.keys(data).length > 0, {
        message: 'At least one field must be provided for update',
      }),
  }),

  listDepartments: z.object({
    query: z.object({
      ...paginationQuerySchema,
      search: z.string().trim().optional(),
    }),
  }),

  createDepartment: z.object({
    body: z.object({
      name: z.string().trim().min(1, 'Department name is required'),
      description: z.string().trim().default(''),
    }),
  }),

  updateDepartment: z.object({
    params: z.object({ id: objectIdSchema }),
    body: z
      .object({
        name: z.string().trim().min(1).optional(),
        description: z.string().trim().optional(),
      })
      .strict()
      .refine((data) => Object.keys(data).length > 0, {
        message: 'At least one field must be provided for update',
      }),
  }),

  listCourses: z.object({
    query: z.object({
      ...paginationQuerySchema,
      search: z.string().trim().optional(),
      hasOutline: z.enum(['true', 'false']).optional(),
    }),
  }),

  createCourse: z.object({
    body: z.object({
      code: z.string().trim().min(1, 'Course code is required'),
      name: z.string().trim().min(1, 'Course name is required'),
      outline: z.string().default(''),
    }),
  }),

  updateCourse: z.object({
    params: z.object({ id: objectIdSchema }),
    body: z
      .object({
        code: z.string().trim().min(1).optional(),
        name: z.string().trim().min(1).optional(),
        outline: z.string().optional(),
      })
      .strict()
      .refine((data) => Object.keys(data).length > 0, {
        message: 'At least one field must be provided for update',
      }),
  }),

  listCurriculums: z.object({
    query: z.object({
      ...paginationQuerySchema,
      departmentId: objectIdSchema.optional(),
      courseId: objectIdSchema.optional(),
      academicYear: z.coerce.number().int().min(1).optional(),
      semester: z.coerce.number().int().min(1).optional(),
    }),
  }),

  createCurriculum: z.object({
    body: z.object({
      departmentId: objectIdSchema,
      courseId: objectIdSchema,
      academicYear: z.coerce.number().int().min(1),
      semester: z.coerce.number().int().min(1),
    }),
  }),

  updateCurriculum: z.object({
    params: z.object({ id: objectIdSchema }),
    // D3 (Phase 1): only academicYear and semester are editable through PATCH.
    body: z
      .object({
        academicYear: z.coerce.number().int().min(1).optional(),
        semester: z.coerce.number().int().min(1).optional(),
      })
      .strict()
      .refine((data) => Object.keys(data).length > 0, {
        message: 'At least one field must be provided for update',
      }),
  }),

  listTerms: z.object({
    query: z.object({
      ...paginationQuerySchema,
      isCurrent: z.enum(['true', 'false']).optional(),
    }),
  }),

  createTerm: z.object({
    body: z
      .object({
        label: z.string().trim().min(1, 'Term label is required'),
        startDate: isoUtcDateTime,
        endDate: isoUtcDateTime,
        isCurrent: z.boolean().default(false),
      })
      .refine((data) => data.startDate < data.endDate, {
        message: 'startDate must be earlier than endDate',
        path: ['startDate'],
      }),
  }),

  updateTerm: z.object({
    params: z.object({ id: objectIdSchema }),
    body: z
      .object({
        label: z.string().trim().min(1).optional(),
        startDate: isoUtcDateTime.optional(),
        endDate: isoUtcDateTime.optional(),
        isCurrent: z.boolean().optional(),
      })
      .refine((data) => Object.keys(data).length > 0, {
        message: 'At least one field must be provided for update',
      }),
  }),
};
