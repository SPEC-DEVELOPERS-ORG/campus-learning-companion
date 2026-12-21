import { AppError } from '../errors/AppError.js';
import { HTTP_STATUS } from '../constants/statusCodes.js';

/**
 * Expected verified user context attached by Module 1 authMiddleware:
 * req.user = { userId: string, role: 'student' | 'moderator' | 'admin', universityId: string }
 *
 * Role-based authorization guard. Fails closed if req.user is missing.
 *
 * @param {...string} allowedRoles
 */
export function requireRole(...allowedRoles) {
  return (req, _res, next) => {
    if (!req.user || !req.user.userId || !req.user.role) {
      return next(
        new AppError('Authentication required', HTTP_STATUS.UNAUTHORIZED, 'UNAUTHENTICATED')
      );
    }

    if (!allowedRoles.includes(req.user.role)) {
      return next(
        new AppError('Insufficient permissions', HTTP_STATUS.FORBIDDEN, 'FORBIDDEN')
      );
    }

    return next();
  };
}
