// Placeholder for centralized university isolation middleware.
// Will enforce universityId from authenticated token context and ignore client-supplied universityId.

export function universityScopeMiddleware(_req, _res, next) {
  next();
}
