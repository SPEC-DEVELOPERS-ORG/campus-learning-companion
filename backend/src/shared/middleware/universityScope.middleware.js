import { AppError } from '../errors/AppError.js';
import { HTTP_STATUS } from '../constants/statusCodes.js';

/**
 * Centralized university isolation middleware.
 * Derives universityId strictly from the verified Module 1 req.user context,
 * fails closed if missing, and strips any client-supplied universityId from
 * req.body and req.query so tenants cannot be spoofed.
 *
 * Expected req.user contract (populated by Module 1 authMiddleware):
 * { userId: string, role: 'student' | 'moderator' | 'admin', universityId: string }
 */
export function universityScopeMiddleware(req, _res, next) {
  if (!req.user || !req.user.userId) {
    return next(
      new AppError('Authentication required', HTTP_STATUS.UNAUTHORIZED, 'UNAUTHENTICATED')
    );
  }

  if (!req.user.universityId) {
    return next(
      new AppError('University scope is required', HTTP_STATUS.FORBIDDEN, 'UNIVERSITY_SCOPE_REQUIRED')
    );
  }

  req.universityId = String(req.user.universityId);

  if (req.body && typeof req.body === 'object' && 'universityId' in req.body) {
    delete req.body.universityId;
  }

  if (req.query && typeof req.query === 'object' && 'universityId' in req.query) {
    delete req.query.universityId;
  }

  return next();
}
