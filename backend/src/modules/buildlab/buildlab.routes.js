import { Router } from 'express';
import { buildlabController } from './buildlab.controller.js';
import { buildlabValidation } from './buildlab.validation.js';
import { authMiddleware } from '../../shared/middleware/auth.middleware.js';
import { universityScopeMiddleware } from '../../shared/middleware/universityScope.middleware.js';
import { requireRole } from '../../shared/middleware/role.middleware.js';
import { validate } from '../../shared/middleware/validate.middleware.js';
import { ROLES } from '../../shared/constants/roles.js';
import { AppError } from '../../shared/errors/AppError.js';
import { HTTP_STATUS } from '../../shared/constants/statusCodes.js';

/**
 * BuildLab strictness guard: reject client-supplied `universityId` or `studentId`
 * in the raw body or query before shared scope middleware strips `universityId`.
 * Runs after authMiddleware so unauthenticated requests still fail closed with 401.
 */
export function rejectClientIdentityFields(req, _res, next) {
  if (!req.user || !req.user.userId) {
    return next();
  }

  const hasOwn = (value, key) =>
    value && typeof value === 'object' && Object.prototype.hasOwnProperty.call(value, key);

  for (const field of ['universityId', 'studentId']) {
    if (hasOwn(req.body, field) || hasOwn(req.query, field)) {
      return next(
        new AppError(
          `Validation failed at ${field}: ${field} is not allowed in request input`,
          HTTP_STATUS.BAD_REQUEST,
          'VALIDATION_ERROR'
        )
      );
    }
  }

  return next();
}

/**
 * Create the BuildLab router (mounted at /api/v1/buildlab).
 *
 * Documented MVP endpoints (docs/finalDoc.pdf §9.3):
 * - GET   /suggestions
 * - POST  /projects
 * - GET   /projects/me
 * - PATCH /projects/:id
 */
export function createBuildLabRouter(controller = buildlabController) {
  const router = Router();

  router.use(
    authMiddleware,
    rejectClientIdentityFields,
    universityScopeMiddleware,
    requireRole(ROLES.STUDENT, ROLES.MODERATOR, ROLES.ADMIN)
  );

  router.get(
    '/suggestions',
    validate(buildlabValidation.listSuggestions),
    controller.listSuggestions
  );

  router.post('/projects', validate(buildlabValidation.createProject), controller.startProject);

  router.get(
    '/projects/me',
    validate(buildlabValidation.listMyProjects),
    controller.listMyProjects
  );

  router.patch(
    '/projects/:id',
    validate(buildlabValidation.updateProject),
    controller.updateProject
  );

  return router;
}

export default createBuildLabRouter();
