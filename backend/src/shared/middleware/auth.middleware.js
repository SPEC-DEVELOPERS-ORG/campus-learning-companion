// Placeholder for centralized JWT authentication middleware.
// Will verify access token and attach { userId, role, universityId } to req.user.

export function authMiddleware(_req, _res, next) {
  next();
}
