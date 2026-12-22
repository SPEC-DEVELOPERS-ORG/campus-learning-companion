import { z } from 'zod';

/**
 * Zod validation schemas for Authentication endpoints.
 *
 * Password requirements:
 * - Minimum 8 characters
 * - At least one uppercase letter
 * - At least one lowercase letter
 * - At least one number
 * - At least one special character
 */

const passwordSchema = z
  .string()
  .min(8, 'Password must be at least 8 characters')
  .regex(/[A-Z]/, 'Password must contain at least one uppercase letter')
  .regex(/[a-z]/, 'Password must contain at least one lowercase letter')
  .regex(/[0-9]/, 'Password must contain at least one number')
  .regex(/[^A-Za-z0-9]/, 'Password must contain at least one special character');

const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .email('Please provide a valid email address');

const objectIdSchema = z
  .string()
  .trim()
  .regex(/^[a-fA-F0-9]{24}$/, 'Invalid ObjectId format');

const tokenSchema = z
  .string()
  .trim()
  .min(1, 'Token is required');

export const authValidation = {
  checkEmail: z.object({
    body: z.object({
      email: emailSchema,
    }),
  }),

  register: z.object({
    body: z.object({
      email: emailSchema,
      password: passwordSchema,
      fullName: z
        .string()
        .trim()
        .min(2, 'Full name must be at least 2 characters')
        .max(100, 'Full name cannot exceed 100 characters'),
      universityId: objectIdSchema,
    }),
  }),

  verifyEmail: z.object({
    body: z.object({
      token: tokenSchema,
    }),
  }),

  resendVerification: z.object({
    body: z.object({
      email: emailSchema,
      universityId: objectIdSchema,
    }),
  }),

  login: z.object({
    body: z.object({
      email: emailSchema,
      password: z.string().min(1, 'Password is required'),
      universityId: objectIdSchema,
      deviceInfo: z.string().trim().optional(),
    }),
  }),

  refresh: z.object({
    body: z.object({
      refreshToken: tokenSchema,
    }),
  }),

  logout: z.object({
    body: z.object({
      refreshToken: tokenSchema,
    }),
  }),

  forgotPassword: z.object({
    body: z.object({
      email: emailSchema,
      universityId: objectIdSchema,
    }),
  }),

  resetPassword: z.object({
    body: z.object({
      token: tokenSchema,
      newPassword: passwordSchema,
    }),
  }),

  updateProfile: z.object({
    body: z
      .object({
        fullName: z
          .string()
          .trim()
          .min(2, 'Full name must be at least 2 characters')
          .max(100, 'Full name cannot exceed 100 characters')
          .optional(),
        profileVisibility: z.boolean().optional(),
      })
      .refine((data) => Object.keys(data).length > 0, {
        message: 'At least one field must be provided for update',
      }),
  }),

  getPublicProfile: z.object({
    params: z.object({
      id: objectIdSchema,
    }),
  }),
};
