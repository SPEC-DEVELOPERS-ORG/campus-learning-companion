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

  changePassword: z.object({
    body: z.object({
      currentPassword: z.string().min(1, 'Current password is required'),
      newPassword: passwordSchema,
    }),
  }),

  startMfaEnrollment: z.object({
    body: z.object({
      mfaToken: tokenSchema,
    }),
  }),

  confirmMfaEnrollment: z.object({
    body: z.object({
      mfaToken: tokenSchema,
      code: z.string().trim().regex(/^\d{6}$/, 'MFA code must be 6 digits'),
      deviceInfo: z.string().trim().optional(),
    }),
  }),

  verifyMfaLogin: z.object({
    body: z
      .object({
        mfaToken: tokenSchema,
        code: z.string().trim().regex(/^\d{6}$/, 'MFA code must be 6 digits').optional(),
        recoveryCode: z.string().trim().min(1, 'Recovery code is required').optional(),
        deviceInfo: z.string().trim().optional(),
      })
      .refine((data) => Boolean(data.code || data.recoveryCode), {
        message: 'Either code or recoveryCode is required',
      }),
  }),

  disableMfa: z.object({
    body: z
      .object({
        password: z.string().min(1, 'Password is required'),
        code: z.string().trim().regex(/^\d{6}$/, 'MFA code must be 6 digits').optional(),
        recoveryCode: z.string().trim().min(1, 'Recovery code is required').optional(),
      })
      .refine((data) => Boolean(data.code || data.recoveryCode), {
        message: 'Either code or recoveryCode is required',
      }),
  }),

  regenerateMfaRecoveryCodes: z.object({
    body: z
      .object({
        password: z.string().min(1, 'Password is required'),
        code: z.string().trim().regex(/^\d{6}$/, 'MFA code must be 6 digits').optional(),
        recoveryCode: z.string().trim().min(1, 'Recovery code is required').optional(),
      })
      .refine((data) => Boolean(data.code || data.recoveryCode), {
        message: 'Either code or recoveryCode is required',
      }),
  }),

  requestAccountDeletion: z.object({
    body: z.object({
      confirmation: z
        .string()
        .trim()
        .refine((value) => value === 'DELETE_MY_ACCOUNT', {
          message: 'Confirmation must be DELETE_MY_ACCOUNT',
        }),
      reason: z
        .string()
        .trim()
        .max(500, 'Reason cannot exceed 500 characters')
        .optional(),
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
