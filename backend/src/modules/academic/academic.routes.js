import { Router } from 'express';
import { academicController } from './academic.controller.js';
import { academicValidation } from './academic.validation.js';
import { authMiddleware } from '../../shared/middleware/auth.middleware.js';
import { universityScopeMiddleware } from '../../shared/middleware/universityScope.middleware.js';
import { requireRole } from '../../shared/middleware/role.middleware.js';
import { validate } from '../../shared/middleware/validate.middleware.js';
import { ROLES } from '../../shared/constants/roles.js';
import { AppError } from '../../shared/errors/AppError.js';
import { HTTP_STATUS } from '../../shared/constants/statusCodes.js';

/**
 * D1 (Phase 1): with own-university scope, creating a new university is a
 * cross-university administration action and is deferred for the MVP.
 * University creation remains available to the seed/bootstrap path via the service.
 */
export function rejectDeferredUniversityCreation(_req, _res, next) {
  return next(
    new AppError(
      'Cross-university administration is deferred for the MVP',
      HTTP_STATUS.FORBIDDEN,
      'FORBIDDEN'
    )
  );
}

/**
 * Academic-only strictness guard: reject client-supplied `universityId` in the
 * raw body/query before shared scope middleware strips it. Runs after auth so
 * unauthenticated requests fall through to the shared fail-closed scope check.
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
 * Create the Academic Structure router (/api/v1/{universities,departments,courses,curriculum,terms}).
 */
export function createAcademicRouter(controller = academicController, options = {}) {
  const router = Router();
  const authenticate = options.authMiddleware || authMiddleware;

  router.use(authenticate, rejectClientUniversityId, universityScopeMiddleware);

  // Universities
  router.get(
    '/universities',
    validate(academicValidation.listUniversities),
    controller.listUniversities
  );
  router.post(
    '/universities',
    requireRole(ROLES.ADMIN),
    rejectDeferredUniversityCreation
  );
  router.get(
    '/universities/:id',
    validate(academicValidation.idParam),
    controller.getUniversityById
  );
  router.patch(
    '/universities/:id',
    requireRole(ROLES.ADMIN),
    validate(academicValidation.updateUniversity),
    controller.updateUniversity
  );

  // Departments
  router.get(
    '/departments',
    validate(academicValidation.listDepartments),
    controller.listDepartments
  );
  router.post(
    '/departments',
    requireRole(ROLES.ADMIN),
    validate(academicValidation.createDepartment),
    controller.createDepartment
  );
  router.get(
    '/departments/:id',
    validate(academicValidation.idParam),
    controller.getDepartmentById
  );
  router.patch(
    '/departments/:id',
    requireRole(ROLES.ADMIN),
    validate(academicValidation.updateDepartment),
    controller.updateDepartment
  );

  // Courses (including plain-text outline)
  router.get('/courses', validate(academicValidation.listCourses), controller.listCourses);
  router.post(
    '/courses',
    requireRole(ROLES.ADMIN),
    validate(academicValidation.createCourse),
    controller.createCourse
  );
  router.get('/courses/:id', validate(academicValidation.idParam), controller.getCourseById);
  router.patch(
    '/courses/:id',
    requireRole(ROLES.ADMIN),
    validate(academicValidation.updateCourse),
    controller.updateCourse
  );

  // Curriculums
  router.get(
    '/curriculum',
    validate(academicValidation.listCurriculums),
    controller.listCurriculums
  );
  router.post(
    '/curriculum',
    requireRole(ROLES.ADMIN),
    validate(academicValidation.createCurriculum),
    controller.createCurriculum
  );
  router.get(
    '/curriculum/:id',
    validate(academicValidation.idParam),
    controller.getCurriculumById
  );
  router.patch(
    '/curriculum/:id',
    requireRole(ROLES.ADMIN),
    validate(academicValidation.updateCurriculum),
    controller.updateCurriculum
  );
  router.delete(
    '/curriculum/:id',
    requireRole(ROLES.ADMIN),
    validate(academicValidation.idParam),
    controller.deleteCurriculum
  );

  // Academic Terms
  router.get('/terms', validate(academicValidation.listTerms), controller.listTerms);
  router.post(
    '/terms',
    requireRole(ROLES.ADMIN),
    validate(academicValidation.createTerm),
    controller.createTerm
  );
  router.get('/terms/:id', validate(academicValidation.idParam), controller.getTermById);
  router.patch(
    '/terms/:id',
    requireRole(ROLES.ADMIN),
    validate(academicValidation.updateTerm),
    controller.updateTerm
  );

  return router;
}

export default createAcademicRouter();
