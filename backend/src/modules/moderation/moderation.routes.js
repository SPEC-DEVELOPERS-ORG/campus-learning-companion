import { Router } from 'express';
import { createModerationController } from './moderation.controller.js';
import { assertModeratorContext, moderationService } from './moderation.service.js';
import { moderationValidation, parseModerationRequest } from './moderation.validation.js';
import { AppError } from '../../shared/errors/AppError.js';
import { ROLES } from '../../shared/constants/roles.js';
import { authMiddleware } from '../../shared/middleware/auth.middleware.js';
import { requireRole } from '../../shared/middleware/role.middleware.js';
import { universityScopeMiddleware } from '../../shared/middleware/universityScope.middleware.js';
import { validate } from '../../shared/middleware/validate.middleware.js';

/**
 * Fail closed if upstream shared authentication, role, or university-scope middlewares
 * are still stubs or failed to verify a moderator's identity and university context.
 */
export function ensureModeratorContext(req, _res, next) {
  try {
    req.moderatorContext = assertModeratorContext(req.user);
    next();
  } catch (err) {
    next(err);
  }
}

function createRequestValidator(schema, externalValidate) {
  const upstreamValidator =
    typeof externalValidate === 'function' ? externalValidate(schema) : null;

  return (req, res, next) => {
    const runSchemaValidation = () => {
      try {
        req.validated = parseModerationRequest(schema, req);
        next();
      } catch (err) {
        next(err);
      }
    };

    if (typeof upstreamValidator === 'function') {
      upstreamValidator(req, res, (err) => {
        if (err) {
          next(err);
          return;
        }
        runSchemaValidation();
      });
      return;
    }

    runSchemaValidation();
  };
}

/**
 * Create the Moderation module Express router (`/api/v1/moderation`).
 * Restricts every endpoint to verified moderators within their own university.
 */
export function createModerationRouter(deps = {}) {
  const hasExplicitService = Object.prototype.hasOwnProperty.call(deps, 'service');
  const service = hasExplicitService ? deps.service : moderationService;
  const controller = deps.controller || (service ? createModerationController({ service }) : null);
  const auth = deps.authMiddleware || authMiddleware;
  const roleGuard = deps.requireRole || requireRole;
  const universityScope = deps.universityScopeMiddleware || universityScopeMiddleware;
  const validateMiddleware = deps.validate || validate;

  const verifyModerator = (req, _res, next) => {
    try {
      const checkModerator =
        typeof service?.assertModeratorContext === 'function'
          ? (actor) => service.assertModeratorContext(actor)
          : assertModeratorContext;
      req.moderatorContext = checkModerator(req.user);
      next();
    } catch (err) {
      next(err);
    }
  };

  const router = Router();

  router.use(auth, roleGuard(ROLES.MODERATOR), universityScope, verifyModerator);

  if (!service) {
    router.use((_req, _res, next) => {
      next(
        new AppError('Moderation service is currently unavailable', 503, 'INTEGRATION_NOT_READY')
      );
    });
    return router;
  }

  // GET /api/v1/moderation/pending (query-based pending resources queue)
  router.get(
    '/pending',
    createRequestValidator(moderationValidation.listPending, validateMiddleware),
    controller.listPendingResources
  );

  // POST /api/v1/moderation/resources/:id/approve
  router.post(
    '/resources/:id/approve',
    createRequestValidator(moderationValidation.resourceAction, validateMiddleware),
    controller.approveResource
  );

  // POST /api/v1/moderation/resources/:id/reject
  router.post(
    '/resources/:id/reject',
    createRequestValidator(moderationValidation.resourceAction, validateMiddleware),
    controller.rejectResource
  );

  // POST /api/v1/moderation/resources/:id/unpublish
  router.post(
    '/resources/:id/unpublish',
    createRequestValidator(moderationValidation.resourceAction, validateMiddleware),
    controller.unpublishResource
  );

  // GET /api/v1/moderation/reports (query-based moderation report queue)
  router.get(
    '/reports',
    createRequestValidator(moderationValidation.listReports, validateMiddleware),
    controller.listReports
  );

  // POST /api/v1/moderation/reports/:id/resolve
  router.post(
    '/reports/:id/resolve',
    createRequestValidator(moderationValidation.resolveReport, validateMiddleware),
    controller.resolveReport
  );

  return router;
}

export default createModerationRouter();
