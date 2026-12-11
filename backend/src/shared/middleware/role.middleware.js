// Placeholder for role-based authorization guard.

export function requireRole(..._allowedRoles) {
  return (_req, _res, next) => {
    next();
  };
}
