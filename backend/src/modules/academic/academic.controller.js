import { academicService } from './academic.service.js';
import { sendSuccess } from '../../shared/utils/response.js';
import { HTTP_STATUS } from '../../shared/constants/statusCodes.js';

function asyncHandler(fn) {
  return (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
}

/**
 * Create the Academic Structure HTTP controller with an injectable service.
 */
export function createAcademicController(service = academicService) {
  return {
    listUniversities: asyncHandler(async (req, res) => {
      const { items, meta } = await service.listUniversities(
        req.validated.query,
        req.universityId
      );
      return sendSuccess(res, items, HTTP_STATUS.OK, meta);
    }),

    createUniversity: asyncHandler(async (req, res) => {
      const university = await service.createUniversity(req.validated.body);
      return sendSuccess(res, university, HTTP_STATUS.CREATED);
    }),

    getUniversityById: asyncHandler(async (req, res) => {
      const university = await service.getUniversityById(
        req.validated.params.id,
        req.universityId
      );
      return sendSuccess(res, university, HTTP_STATUS.OK);
    }),

    updateUniversity: asyncHandler(async (req, res) => {
      const university = await service.updateUniversity(
        req.validated.params.id,
        req.validated.body,
        req.universityId
      );
      return sendSuccess(res, university, HTTP_STATUS.OK);
    }),

    listDepartments: asyncHandler(async (req, res) => {
      const { items, meta } = await service.listDepartments(
        req.validated.query,
        req.universityId
      );
      return sendSuccess(res, items, HTTP_STATUS.OK, meta);
    }),

    createDepartment: asyncHandler(async (req, res) => {
      const department = await service.createDepartment(req.validated.body, req.universityId);
      return sendSuccess(res, department, HTTP_STATUS.CREATED);
    }),

    getDepartmentById: asyncHandler(async (req, res) => {
      const department = await service.getDepartmentById(
        req.validated.params.id,
        req.universityId
      );
      return sendSuccess(res, department, HTTP_STATUS.OK);
    }),

    updateDepartment: asyncHandler(async (req, res) => {
      const department = await service.updateDepartment(
        req.validated.params.id,
        req.validated.body,
        req.universityId
      );
      return sendSuccess(res, department, HTTP_STATUS.OK);
    }),

    listCourses: asyncHandler(async (req, res) => {
      const { items, meta } = await service.listCourses(req.validated.query, req.universityId);
      return sendSuccess(res, items, HTTP_STATUS.OK, meta);
    }),

    createCourse: asyncHandler(async (req, res) => {
      const course = await service.createCourse(req.validated.body, req.universityId);
      return sendSuccess(res, course, HTTP_STATUS.CREATED);
    }),

    getCourseById: asyncHandler(async (req, res) => {
      const course = await service.getCourseById(req.validated.params.id, req.universityId);
      return sendSuccess(res, course, HTTP_STATUS.OK);
    }),

    updateCourse: asyncHandler(async (req, res) => {
      const course = await service.updateCourse(
        req.validated.params.id,
        req.validated.body,
        req.universityId
      );
      return sendSuccess(res, course, HTTP_STATUS.OK);
    }),

    listCurriculums: asyncHandler(async (req, res) => {
      const { items, meta } = await service.listCurriculums(
        req.validated.query,
        req.universityId
      );
      return sendSuccess(res, items, HTTP_STATUS.OK, meta);
    }),

    createCurriculum: asyncHandler(async (req, res) => {
      const curriculum = await service.createCurriculum(req.validated.body, req.universityId);
      return sendSuccess(res, curriculum, HTTP_STATUS.CREATED);
    }),

    getCurriculumById: asyncHandler(async (req, res) => {
      const curriculum = await service.getCurriculumById(
        req.validated.params.id,
        req.universityId
      );
      return sendSuccess(res, curriculum, HTTP_STATUS.OK);
    }),

    updateCurriculum: asyncHandler(async (req, res) => {
      const curriculum = await service.updateCurriculum(
        req.validated.params.id,
        req.validated.body,
        req.universityId
      );
      return sendSuccess(res, curriculum, HTTP_STATUS.OK);
    }),

    deleteCurriculum: asyncHandler(async (req, res) => {
      const result = await service.deleteCurriculum(req.validated.params.id, req.universityId);
      return sendSuccess(res, result, HTTP_STATUS.OK);
    }),

    listTerms: asyncHandler(async (req, res) => {
      const { items, meta } = await service.listTerms(req.validated.query, req.universityId);
      return sendSuccess(res, items, HTTP_STATUS.OK, meta);
    }),

    createTerm: asyncHandler(async (req, res) => {
      const term = await service.createTerm(req.validated.body, req.universityId);
      return sendSuccess(res, term, HTTP_STATUS.CREATED);
    }),

    getTermById: asyncHandler(async (req, res) => {
      const term = await service.getTermById(req.validated.params.id, req.universityId);
      return sendSuccess(res, term, HTTP_STATUS.OK);
    }),

    updateTerm: asyncHandler(async (req, res) => {
      const term = await service.updateTerm(
        req.validated.params.id,
        req.validated.body,
        req.universityId
      );
      return sendSuccess(res, term, HTTP_STATUS.OK);
    }),
  };
}

export const academicController = createAcademicController();
