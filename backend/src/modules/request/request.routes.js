import { Router } from 'express';
import { requestController } from './request.controller.js';
import { requestValidation } from './request.validation.js';
import { authMiddleware } from '../../shared/middleware/auth.middleware.js';
import { universityScopeMiddleware } from '../../shared/middleware/universityScope.middleware.js';
import { requireRole } from '../../shared/middleware/role.middleware.js';
import { validate } from '../../shared/middleware/validate.middleware.js';
import { ROLES } from '../../shared/constants/roles.js';
import { AppError } from '../../shared/errors/AppError.js';
import { HTTP_STATUS } from '../../shared/constants/statusCodes.js';

/**
 * Reject client-supplied `universityId` in raw body/query before shared scope
 * middleware strips it. Runs after auth so unauthenticated requests fail closed
 * in `universityScopeMiddleware`.
 */
export function rejectClientUniversityId(req, _res, next) {
  if (!req.user || !req.user.userId) {
    return next();
  }

  const hasOwn = (value, key) =>
    value && typeof value === 'object' && Object.prototype.hasOwnProperty.call(value, key);

  if (hasOwn(req.body, 'universityId') || hasOwn(req.query, 'universityId')) {
    return next(
      new AppError(
        'Validation failed at universityId: universityId is not allowed in request input',
        HTTP_STATUS.BAD_REQUEST,
        'VALIDATION_ERROR'
      )
    );
  }

  return next();
}

/**
 * Create the Request Center router (/api/v1/requests).
 */
export function createRequestRouter(controller = requestController, options = {}) {
  const router = Router();
  const authenticate = options.authMiddleware || authMiddleware;

  router.use(authenticate, rejectClientUniversityId, universityScopeMiddleware);

  router.get('/', validate(requestValidation.listRequests), controller.listRequests);
  router.get('/similar', validate(requestValidation.checkSimilar), controller.checkSimilar);
  router.post('/', validate(requestValidation.createRequest), controller.createRequest);
  router.get('/:id', validate(requestValidation.idParam), controller.getRequestById);
  router.patch('/:id', validate(requestValidation.updateRequest), controller.updateRequest);
  router.post('/:id/vote', validate(requestValidation.idParam), controller.voteRequest);
  router.delete('/:id/vote', validate(requestValidation.idParam), controller.unvoteRequest);
  router.post(
    '/:id/fulfill',
    requireRole(ROLES.MODERATOR, ROLES.ADMIN),
    validate(requestValidation.fulfillRequest),
    controller.fulfillRequest
  );

  return router;
}

export default createRequestRouter();
