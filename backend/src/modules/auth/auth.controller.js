/**
 * AUTH CONTROLLER
 * HTTP request handlers for authentication endpoints.
 *
 * Controllers handle HTTP concerns only:
 * - Extract data from req.validated (populated by validate middleware)
 * - Call service functions (business logic)
 * - Format responses with sendSuccess()
 * - Let error handler middleware catch service errors
 *
 * Note: All async controller functions are wrapped to pass errors to next()
 * Note: req.validated is populated by the validate middleware
 */

import * as authService from './auth.service.js';
import * as emailService from '../../shared/services/email.service.js';
import { sendSuccess } from '../../shared/utils/response.js';
import { logger } from '../../shared/utils/logger.js';
import { HTTP_STATUS } from '../../shared/constants/statusCodes.js';
import { AppError } from '../../shared/errors/AppError.js';
import {
  ACTIVITY_ACTIONS,
  getActivityContext,
  recordActivity,
} from '../../shared/services/activityLog.service.js';
import { ensureCsrfToken } from '../../shared/middleware/csrf.middleware.js';
import { University } from '../academic/university.model.js';
import {
  REFRESH_COOKIE_NAME,
  clearCsrfCookie,
  clearRefreshCookie,
  setRefreshCookie,
} from './auth.cookies.js';

/**
 * Async handler wrapper to catch errors and pass to Express error handler.
 */
function asyncHandler(fn) {
  return (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

/**
 * POST /auth/check-email
 * Check if email exists and return associated universities.
 * Used for simplified authentication flow.
 */
export const checkEmail = asyncHandler(async (req, res) => {
  const { email } = req.validated.body;

  const result = await authService.checkEmail(email);

  return sendSuccess(res, result);
});

/**
 * POST /auth/register
 * Register a new user account.
 */
export const register = asyncHandler(async (req, res) => {
  const { email, password, fullName, universityId } = req.validated.body;

  const result = await authService.register({
    email,
    password,
    fullName,
    universityId,
  });

  // Send verification email (async, don't block response)
  const emailResult = await emailService.sendVerificationEmail({
    email: result.user.email,
    fullName: result.user.fullName,
    verificationToken: result.verificationToken,
  });

  // If email fails, the account still exists but the response must not claim
  // that a verification message was delivered.
  if (!emailResult.success) {
    console.error(`[Auth] Failed to send verification email to ${email}`);
  }

  await recordActivity({
    universityId: result.user.universityId,
    actorId: result.user.id,
    action: ACTIVITY_ACTIONS.USER_REGISTERED,
    entityType: 'User',
    entityId: result.user.id,
    metadata: { role: result.user.role },
    context: getActivityContext(req),
  });

  return sendSuccess(
    res,
    {
      user: result.user,
      emailSent: emailResult.success,
      message: emailResult.success
        ? 'Registration successful. Please check your email to verify your account.'
        : 'Registration successful, but the verification email could not be sent. Please request a new verification email.',
    },
    HTTP_STATUS.CREATED
  );
});

/**
 * POST /auth/verify-email
 * Verify user email with token from email link.
 */
export const verifyEmail = asyncHandler(async (req, res) => {
  const { token, password } = req.validated.body;

  const user = await authService.verifyEmail(token, { password });

  await recordActivity({
    universityId: user.universityId,
    actorId: user.id,
    action: ACTIVITY_ACTIONS.EMAIL_VERIFIED,
    entityType: 'User',
    entityId: user.id,
    context: getActivityContext(req),
  });

  return sendSuccess(res, {
    user,
    message: 'Email verified successfully. You can now log in.',
  });
});

/**
 * POST /auth/login
 * Authenticate user and issue tokens.
 */
export const login = asyncHandler(async (req, res) => {
  const { email, password, universityId, deviceInfo } = req.validated.body;

  let result;
  try {
    result = await authService.login({
      email,
      password,
      universityId,
      deviceInfo,
    });
  } catch (err) {
    if (
      err instanceof AppError &&
      ['INVALID_CREDENTIALS', 'EMAIL_NOT_VERIFIED'].includes(err.code)
    ) {
      const universityExists = await University.exists({ _id: universityId });
      if (universityExists) {
        await recordActivity({
          universityId,
          action: ACTIVITY_ACTIONS.LOGIN_FAILED,
          entityType: 'User',
          metadata: {
            reason: err.code,
            universityAttribution: 'unverified',
          },
          context: getActivityContext(req),
        });
      }
    }
    throw err;
  }

  if (result.mfaRequired || result.mfaEnrollmentRequired) {
    await recordActivity({
      universityId: result.user.universityId,
      actorId: result.user.id,
      action: ACTIVITY_ACTIONS.MFA_CHALLENGE_ISSUED,
      entityType: 'User',
      entityId: result.user.id,
      metadata: {
        mfaRequired: Boolean(result.mfaRequired),
        enrollmentRequired: Boolean(result.mfaEnrollmentRequired),
      },
      context: getActivityContext(req),
    });

    return sendSuccess(res, result);
  }

  await recordActivity({
    universityId: result.user.universityId,
    actorId: result.user.id,
    action: ACTIVITY_ACTIONS.LOGIN_SUCCESS,
    entityType: 'User',
    entityId: result.user.id,
    metadata: { deviceInfo: deviceInfo || 'unknown' },
    context: getActivityContext(req),
  });

  const csrfToken = ensureCsrfToken(req, res, { rotate: true });
  setRefreshCookie(res, result.refreshToken, result.refreshTokenExpiresAt);

  return sendSuccess(res, {
    user: result.user,
    accessToken: result.accessToken,
    refreshTokenExpiresAt: result.refreshTokenExpiresAt,
    csrfToken,
  });
});

/**
 * Only definitive authentication failures should discard the refresh cookie.
 * Transient infrastructure or unexpected 5xx failures must preserve it so a
 * temporary outage does not sign the user out.
 */
function isDefinitiveRefreshFailure(error) {
  return error instanceof AppError && error.statusCode === HTTP_STATUS.UNAUTHORIZED;
}

/**
 * POST /auth/refresh
 * Rotate refresh token and issue new access token.
 */
export const refresh = asyncHandler(async (req, res) => {
  const refreshToken = req.cookies?.[REFRESH_COOKIE_NAME];

  if (!refreshToken) {
    throw new AppError(
      'Refresh token is required',
      HTTP_STATUS.UNAUTHORIZED,
      'MISSING_REFRESH_TOKEN'
    );
  }

  try {
    const result = await authService.refresh(refreshToken, getActivityContext(req));
    const csrfToken = ensureCsrfToken(req, res);
    setRefreshCookie(res, result.refreshToken, result.refreshTokenExpiresAt);

    return sendSuccess(res, {
      accessToken: result.accessToken,
      refreshTokenExpiresAt: result.refreshTokenExpiresAt,
      csrfToken,
    });
  } catch (error) {
    if (isDefinitiveRefreshFailure(error)) {
      clearRefreshCookie(res);
      throw error;
    }

    if (!(error instanceof AppError)) {
      logger.error('Unexpected error while refreshing session', {
        requestId: req.requestId,
        errorName: error?.name,
      });
      throw new AppError(
        'Unable to refresh session',
        HTTP_STATUS.INTERNAL_SERVER_ERROR,
        'INTERNAL_ERROR'
      );
    }

    throw error;
  }
});

/**
 * POST /auth/logout
 * Revoke refresh token (logout from current device).
 */
export const logout = asyncHandler(async (req, res) => {
  const refreshToken = req.cookies?.[REFRESH_COOKIE_NAME];

  try {
    if (refreshToken) {
      await authService.logout(refreshToken, getActivityContext(req));
    }
  } catch (error) {
    // Preserve cookies on transient/unknown failures so the client can retry
    // server-side revocation instead of losing its only refresh credential.
    if (!(error instanceof AppError) || error.statusCode !== HTTP_STATUS.UNAUTHORIZED) {
      throw error;
    }
  }

  clearRefreshCookie(res);
  clearCsrfCookie(res);

  return sendSuccess(res, {
    message: 'Logged out successfully',
  });
});

export const getCsrfToken = asyncHandler(async (req, res) => {
  const csrfToken = ensureCsrfToken(req, res);
  return sendSuccess(res, { csrfToken });
});

/**
 * POST /auth/resend-verification
 * Resend email verification token.
 */
export const resendVerificationEmail = asyncHandler(async (req, res) => {
  const { email, universityId } = req.validated.body;

  const result = await authService.resendVerification({
    email,
    universityId,
    deliver: (payload) => emailService.resendVerificationEmail(payload),
  });

  // Send verification email only if user exists and is unverified
  if (result.user && result.verificationToken) {
    await recordActivity({
      universityId,
      actorId: null,
      action: ACTIVITY_ACTIONS.EMAIL_VERIFICATION_REQUESTED,
      entityType: 'User',
      entityId: result.user.id,
      context: getActivityContext(req),
    });
  } else if (result.deliveryFailed) {
    console.error(`[Auth] Failed to resend verification email to ${email}`);
  }

  // Always return generic success (prevents user enumeration)
  return sendSuccess(res, {
    message:
      'If an unverified account with that email exists, a verification email has been sent. If it does not arrive, you can request another.',
  });
});

/**
 * POST /auth/forgot-password
 * Request password reset token.
 */
export const forgotPassword = asyncHandler(async (req, res) => {
  const { email, universityId } = req.validated.body;

  const result = await authService.forgotPassword({
    email,
    universityId,
    deliver: (payload) => emailService.sendPasswordResetEmail(payload),
  });

  // Send reset email only if user exists
  if (result.user && result.resetToken) {
    await recordActivity({
      universityId,
      actorId: null,
      action: ACTIVITY_ACTIONS.PASSWORD_RESET_REQUESTED,
      entityType: 'User',
      entityId: result.user.id,
      context: getActivityContext(req),
    });
  } else if (result.deliveryFailed) {
    console.error(`[Auth] Failed to send password reset email to ${email}`);
  }

  // Always return generic success (prevents user enumeration)
  return sendSuccess(res, {
    message:
      'If an account with that email exists, password reset instructions have been sent. If they do not arrive, you can request another.',
  });
});

/**
 * POST /auth/reset-password
 * Reset password with token from email link.
 */
export const resetPassword = asyncHandler(async (req, res) => {
  const { token, newPassword } = req.validated.body;

  const user = await authService.resetPassword(
    { token, newPassword },
    getActivityContext(req)
  );

  // Send password changed notification (async, don't block response)
  const emailResult = await emailService.sendPasswordChangedNotification({
    email: user.email,
    fullName: user.fullName,
  });

  // Log email failure but still return success
  if (!emailResult.success) {
    console.error(`[Auth] Failed to send password changed notification to ${user.email}`);
  }

  clearRefreshCookie(res);
  clearCsrfCookie(res);

  return sendSuccess(res, {
    user,
    message: 'Password reset successful. Please log in with your new password.',
  });
});

export const changePassword = asyncHandler(async (req, res) => {
  const { userId } = req.user;
  const { currentPassword, newPassword } = req.validated.body;

  const user = await authService.changePassword(
    { userId, currentPassword, newPassword },
    getActivityContext(req)
  );

  const emailResult = await emailService.sendPasswordChangedNotification({
    email: user.email,
    fullName: user.fullName,
  });

  if (!emailResult.success) {
    console.error(`[Auth] Failed to send password changed notification to ${user.email}`);
  }

  clearRefreshCookie(res);
  clearCsrfCookie(res);

  return sendSuccess(res, {
    message: 'Password changed successfully. Please log in again.',
  });
});

export const requestAccountDeletion = asyncHandler(async (req, res) => {
  const { userId } = req.user;
  const { reason } = req.validated.body;

  const request = await authService.requestAccountDeletion(
    { userId, reason },
    getActivityContext(req)
  );

  return sendSuccess(
    res,
    {
      request,
      message: 'Account deletion request submitted.',
    },
    HTTP_STATUS.CREATED
  );
});

export const getAccountDeletionRequest = asyncHandler(async (req, res) => {
  const { userId } = req.user;

  const request = await authService.getAccountDeletionRequest(userId);

  return sendSuccess(res, { request });
});

export const cancelAccountDeletionRequest = asyncHandler(async (req, res) => {
  const { userId } = req.user;

  const request = await authService.cancelAccountDeletionRequest(
    userId,
    getActivityContext(req)
  );

  return sendSuccess(res, {
    request,
    message: 'Account deletion request cancelled.',
  });
});

export const startMfaEnrollment = asyncHandler(async (req, res) => {
  const { mfaToken } = req.validated.body;

  const result = await authService.startMfaEnrollment(
    { mfaToken },
    getActivityContext(req)
  );

  return sendSuccess(res, result);
});

export const confirmMfaEnrollment = asyncHandler(async (req, res) => {
  const { mfaToken, code, deviceInfo } = req.validated.body;

  const result = await authService.confirmMfaEnrollment(
    { mfaToken, code, deviceInfo },
    getActivityContext(req)
  );

  const csrfToken = ensureCsrfToken(req, res, { rotate: true });
  setRefreshCookie(res, result.refreshToken, result.refreshTokenExpiresAt);

  return sendSuccess(res, {
    user: result.user,
    accessToken: result.accessToken,
    refreshTokenExpiresAt: result.refreshTokenExpiresAt,
    csrfToken,
    recoveryCodes: result.recoveryCodes,
  });
});

export const verifyMfaLogin = asyncHandler(async (req, res) => {
  const { mfaToken, code, recoveryCode, deviceInfo } = req.validated.body;

  const result = await authService.verifyMfaLogin(
    { mfaToken, code, recoveryCode, deviceInfo },
    getActivityContext(req)
  );

  const csrfToken = ensureCsrfToken(req, res, { rotate: true });
  setRefreshCookie(res, result.refreshToken, result.refreshTokenExpiresAt);

  return sendSuccess(res, {
    user: result.user,
    accessToken: result.accessToken,
    refreshTokenExpiresAt: result.refreshTokenExpiresAt,
    csrfToken,
  });
});

export const getMfaStatus = asyncHandler(async (req, res) => {
  const { userId } = req.user;
  const status = await authService.getMfaStatus(userId);
  return sendSuccess(res, status);
});

export const disableMfa = asyncHandler(async (req, res) => {
  const userId = req.user?.userId;
  const { mfaToken, password, code, recoveryCode } = req.validated.body;

  const result = await authService.disableMfa(
    { userId, mfaToken, password, code, recoveryCode },
    getActivityContext(req)
  );

  clearRefreshCookie(res);
  clearCsrfCookie(res);

  return sendSuccess(res, result);
});

export const regenerateMfaRecoveryCodes = asyncHandler(async (req, res) => {
  const { userId } = req.user;
  const { password, code } = req.validated.body;

  const result = await authService.regenerateMfaRecoveryCodes(
    { userId, password, code },
    getActivityContext(req)
  );

  return sendSuccess(res, result);
});

/**
 * GET /auth/me
 * Get current authenticated user profile.
 * Requires: authMiddleware (req.user set)
 */
export const getCurrentUser = asyncHandler(async (req, res) => {
  const { userId } = req.user; // Set by authMiddleware

  const user = await authService.getCurrentUser(userId);

  return sendSuccess(res, { user });
});

/**
 * GET /users/:id/profile
 * Get public profile for a user.
 * Requires: authMiddleware (req.user set)
 */
export const getPublicProfile = asyncHandler(async (req, res) => {
  const { id } = req.validated.params;
  const { universityId } = req.user; // Set by authMiddleware

  const profile = await authService.getPublicProfile(id, universityId);

  return sendSuccess(res, { profile });
});

/**
 * PATCH /auth/profile
 * Update current authenticated user profile.
 * Requires: authMiddleware (req.user set)
 */
export const updateProfile = asyncHandler(async (req, res) => {
  const { userId } = req.user; // Set by authMiddleware
  const updates = req.validated.body;

  const user = await authService.updateProfile(userId, updates);

  return sendSuccess(res, { user });
});

export const authController = {
  checkEmail,
  register,
  verifyEmail,
  resendVerificationEmail,
  login,
  refresh,
  logout,
  getCsrfToken,
  forgotPassword,
  resetPassword,
  changePassword,
  requestAccountDeletion,
  getAccountDeletionRequest,
  cancelAccountDeletionRequest,
  startMfaEnrollment,
  confirmMfaEnrollment,
  verifyMfaLogin,
  getMfaStatus,
  disableMfa,
  regenerateMfaRecoveryCodes,
  getCurrentUser,
  getPublicProfile,
  updateProfile,
};
