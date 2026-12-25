import { verifyAccessToken } from '../../modules/auth/auth.service.js';
import { AppError } from '../errors/AppError.js';
import { HTTP_STATUS } from '../constants/statusCodes.js';

/**
 * JWT authentication middleware.
 *
 * Verifies the access token from the Authorization header and attaches
 * the decoded user data to req.user.
 *
 * Token format: "Bearer <token>"
 *
 * On success, attaches:
 * - req.user.userId (string)
 * - req.user.role (string)
 * - req.user.universityId (string)
 *
 * @throws {AppError} 401 - If token is missing, invalid, or expired
 */
export async function authMiddleware(req, _res, next) {
  try {
    // Extract token from Authorization header
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      throw new AppError(
        'Access token is required',
        HTTP_STATUS.UNAUTHORIZED,
        'MISSING_ACCESS_TOKEN'
      );
    }

    const token = authHeader.substring(7); // Remove 'Bearer ' prefix

    // Verify token and decode payload
    const payload = await verifyAccessToken(token);

    // Attach user data to request
    req.user = {
      userId: payload.userId,
      role: payload.role,
      universityId: payload.universityId,
    };

    next();
  } catch (err) {
    if (err instanceof AppError) {
      next(err);
      return;
    }

    next(
      new AppError(
        'Authentication is temporarily unavailable',
        HTTP_STATUS.SERVICE_UNAVAILABLE,
        'AUTH_SERVICE_UNAVAILABLE'
      )
    );
  }
}

/**
 * Optional JWT authentication middleware.
 *
 * When an Authorization header is present, it is verified exactly like
 * authMiddleware. When absent, the request continues unauthenticated so a
 * route can accept another credential (for example, an MFA temp token).
 *
 * @param {Object} req - Express request
 * @param {Object} _res - Express response
 * @param {Function} next - Express next function
 */
export async function optionalAuthMiddleware(req, _res, next) {
  if (!req.headers.authorization) {
    next();
    return;
  }
  return authMiddleware(req, _res, next);
}
