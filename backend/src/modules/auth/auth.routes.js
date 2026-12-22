import { Router } from 'express';
import { authController } from './auth.controller.js';
import { authValidation } from './auth.validation.js';
import { validate } from '../../shared/middleware/validate.middleware.js';
import { authMiddleware } from '../../shared/middleware/auth.middleware.js';
import {
  loginRateLimiter,
  registerRateLimiter,
  refreshRateLimiter,
  verifyEmailRateLimiter,
  resendVerificationRateLimiter,
  forgotPasswordRateLimiter,
  resetPasswordRateLimiter,
  checkEmailRateLimiter,
} from '../../shared/middleware/rateLimit.middleware.js';

const router = Router();

/**
 * PUBLIC ROUTES (no authentication required)
 */

// POST /auth/check-email - Check if email exists and get universities
router.post(
  '/check-email',
  checkEmailRateLimiter,
  validate(authValidation.checkEmail),
  authController.checkEmail
);

// POST /auth/register - Register new user
router.post(
  '/register',
  registerRateLimiter,
  validate(authValidation.register),
  authController.register
);

// POST /auth/verify-email - Verify email with token
router.post(
  '/verify-email',
  verifyEmailRateLimiter,
  validate(authValidation.verifyEmail),
  authController.verifyEmail
);

// POST /auth/resend-verification - Resend verification email
router.post(
  '/resend-verification',
  resendVerificationRateLimiter,
  validate(authValidation.resendVerification),
  authController.resendVerificationEmail
);

// POST /auth/login - Authenticate and get tokens
router.post(
  '/login',
  loginRateLimiter,
  validate(authValidation.login),
  authController.login
);

// POST /auth/refresh - Rotate refresh token
router.post(
  '/refresh',
  refreshRateLimiter,
  validate(authValidation.refresh),
  authController.refresh
);

// POST /auth/logout - Revoke refresh token
router.post(
  '/logout',
  validate(authValidation.logout),
  authController.logout
);

// POST /auth/forgot-password - Request password reset
router.post(
  '/forgot-password',
  forgotPasswordRateLimiter,
  validate(authValidation.forgotPassword),
  authController.forgotPassword
);

// POST /auth/reset-password - Reset password with token
router.post(
  '/reset-password',
  resetPasswordRateLimiter,
  validate(authValidation.resetPassword),
  authController.resetPassword
);

/**
 * PROTECTED ROUTES (authentication required)
 */

// GET /auth/me - Get current user profile
router.get(
  '/me',
  authMiddleware,
  authController.getCurrentUser
);

// GET /users/:id/profile - Get public profile for a user
router.get(
  '/users/:id/profile',
  authMiddleware,
  validate(authValidation.getPublicProfile),
  authController.getPublicProfile
);

// PATCH /auth/profile - Update current user profile
router.patch(
  '/profile',
  authMiddleware,
  validate(authValidation.updateProfile),
  authController.updateProfile
);

export default router;
