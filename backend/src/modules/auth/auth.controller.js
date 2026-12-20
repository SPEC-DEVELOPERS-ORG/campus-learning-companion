/**
 * AUTH CONTROLLER
 * HTTP request handlers for authentication endpoints.
 *
 * Controllers handle HTTP concerns only:
 * - Extract data from req.body, req.params, req.query
 * - Call service functions (business logic)
 * - Format responses with sendSuccess()
 * - Let error handler middleware catch service errors
 *
 * Note: All async controller functions are wrapped to pass errors to next()
 */

import * as authService from './auth.service.js';
import { sendSuccess } from '../../shared/utils/response.js';
import { HTTP_STATUS } from '../../shared/constants/statusCodes.js';

/**
 * Async handler wrapper to catch errors and pass to Express error handler.
 */
function asyncHandler(fn) {
  return (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

/**
 * POST /auth/register
 * Register a new user account.
 */
export const register = asyncHandler(async (req, res) => {
  const { email, password, fullName, universityId } = req.body;

  const result = await authService.register({
    email,
    password,
    fullName,
    universityId,
  });

  // Note: verificationToken should be sent via email (email adapter not implemented yet)
  // For now, we don't expose it in the response (security: token should only go via email)

  return sendSuccess(
    res,
    {
      user: result.user,
      message: 'Registration successful. Please check your email to verify your account.',
    },
    HTTP_STATUS.CREATED
  );
});

/**
 * POST /auth/verify-email
 * Verify user email with token from email link.
 */
export const verifyEmail = asyncHandler(async (req, res) => {
  const { token } = req.body;

  const user = await authService.verifyEmail(token);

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
  const { email, password, universityId, deviceInfo } = req.body;

  const result = await authService.login({
    email,
    password,
    universityId,
    deviceInfo,
  });

  return sendSuccess(res, result);
});

/**
 * POST /auth/refresh
 * Rotate refresh token and issue new access token.
 */
export const refresh = asyncHandler(async (req, res) => {
  const { refreshToken } = req.body;

  const result = await authService.refresh(refreshToken);

  return sendSuccess(res, result);
});

/**
 * POST /auth/logout
 * Revoke refresh token (logout from current device).
 */
export const logout = asyncHandler(async (req, res) => {
  const { refreshToken } = req.body;

  await authService.logout(refreshToken);

  return sendSuccess(res, {
    message: 'Logged out successfully',
  });
});

/**
 * POST /auth/forgot-password
 * Request password reset token.
 */
export const forgotPassword = asyncHandler(async (req, res) => {
  const { email, universityId } = req.body;

  await authService.forgotPassword({ email, universityId });

  // Note: resetToken should be sent via email (email adapter not implemented yet)
  // Always return success even if user not found (security: don't leak user existence)

  return sendSuccess(res, {
    message: 'If an account with that email exists, password reset instructions have been sent.',
  });
});

/**
 * POST /auth/reset-password
 * Reset password with token from email link.
 */
export const resetPassword = asyncHandler(async (req, res) => {
  const { token, newPassword } = req.body;

  const user = await authService.resetPassword({ token, newPassword });

  return sendSuccess(res, {
    user,
    message: 'Password reset successful. Please log in with your new password.',
  });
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
  const { id } = req.params;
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
  const updates = req.body;

  const user = await authService.updateProfile(userId, updates);

  return sendSuccess(res, { user });
});

export const authController = {
  register,
  verifyEmail,
  login,
  refresh,
  logout,
  forgotPassword,
  resetPassword,
  getCurrentUser,
  getPublicProfile,
  updateProfile,
};
