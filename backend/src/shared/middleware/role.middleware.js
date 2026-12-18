import { AppError } from '../errors/AppError.js';
import { HTTP_STATUS } from '../constants/statusCodes.js';

/**
 * Role-based authorization middleware.
 *
 * Checks if the authenticated user (req.user.role) has one of the allowed roles.
 * Must be used AFTER authMiddleware.
 *
 * @param {...string} allowedRoles - One or more role strings (e.g., 'admin', 'moderator')
 * @returns {Function} Express middleware
 * @throws {AppError} 403 - If user role is not in allowedRoles
 *
 * @example
 * router.delete('/users/:id', authMiddleware, requireRole('admin'), deleteUser);
 */
export function requireRole(...allowedRoles) {
  return (req, _res, next) => {
    if (!req.user) {
      // authMiddleware should have set req.user
      throw new AppError(
        'Authentication required',
        HTTP_STATUS.UNAUTHORIZED,
        'AUTHENTICATION_REQUIRED'
      );
    }

    if (!allowedRoles.includes(req.user.role)) {
      throw new AppError(
        'You do not have permission to perform this action',
        HTTP_STATUS.FORBIDDEN,
        'FORBIDDEN'
      );
    }

    next();
  };
}
