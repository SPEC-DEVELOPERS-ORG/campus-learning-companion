import { AppError } from '../errors/AppError.js';
import { HTTP_STATUS } from '../constants/statusCodes.js';
import { ROLES } from '../constants/roles.js';

export const ROLE_HIERARCHY = Object.freeze({
  [ROLES.STUDENT]: Object.freeze([ROLES.STUDENT]),
  [ROLES.MODERATOR]: Object.freeze([ROLES.MODERATOR]),
  [ROLES.ADMIN]: Object.freeze([ROLES.ADMIN, ROLES.MODERATOR]),
});

export function getEffectiveRoles(role) {
  return ROLE_HIERARCHY[role] || [];
}

/**
 * Role-based authorization middleware.
 *
 * Checks if the authenticated user (req.user.role) has one of the allowed roles.
 * Admin inherits Moderator permissions per architecture decision DEC-02/03/16.
 * Must be used AFTER authMiddleware.
 *
 * Expected verified user context attached by Module 1 authMiddleware:
 * req.user = { userId: string, role: 'student' | 'moderator' | 'admin', universityId: string }
 *
 * Fails closed if req.user is missing or incomplete.
 *
 * @param {...string} allowedRoles - One or more role strings (e.g., 'admin', 'moderator')
 * @returns {Function} Express middleware
 * @throws {AppError} 401 - If authentication context is missing
 * @throws {AppError} 403 - If user role is not authorized
 *
 * @example
 * router.delete('/users/:id', authMiddleware, requireRole('admin'), deleteUser);
 */
export function requireRole(...allowedRoles) {
  const normalizedAllowedRoles = new Set(allowedRoles);

  return (req, _res, next) => {
    // Fail closed: require complete auth context
    if (!req.user || !req.user.userId || !req.user.role) {
      return next(
        new AppError(
          'Authentication required',
          HTTP_STATUS.UNAUTHORIZED,
          'UNAUTHENTICATED'
        )
      );
    }

    const effectiveRoles = getEffectiveRoles(req.user.role);
    const isAuthorized =
      normalizedAllowedRoles.size > 0 &&
      effectiveRoles.some((role) => normalizedAllowedRoles.has(role));

    if (!isAuthorized) {
      return next(
        new AppError(
          'Insufficient permissions',
          HTTP_STATUS.FORBIDDEN,
          'FORBIDDEN'
        )
      );
    }

    return next();
  };
}
