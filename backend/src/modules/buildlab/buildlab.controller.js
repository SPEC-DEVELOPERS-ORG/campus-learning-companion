import { buildlabService } from './buildlab.service.js';
import { sendSuccess } from '../../shared/utils/response.js';
import { HTTP_STATUS } from '../../shared/constants/statusCodes.js';

function asyncHandler(fn) {
  return (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
}

/**
 * Create the BuildLab HTTP controller with an injectable service.
 */
export function createBuildLabController(service = buildlabService) {
  return {
    listSuggestions: asyncHandler(async (req, res) => {
      const { items, meta } = await service.listSuggestions(req.validated.query, req.universityId);
      return sendSuccess(res, items, HTTP_STATUS.OK, meta);
    }),

    startProject: asyncHandler(async (req, res) => {
      const project = await service.startProject(req.validated.body, {
        universityId: req.universityId,
        studentId: req.user.userId,
      });
      return sendSuccess(res, project, HTTP_STATUS.CREATED);
    }),

    listMyProjects: asyncHandler(async (req, res) => {
      const { items, meta } = await service.listMyProjects(req.validated.query, {
        universityId: req.universityId,
        studentId: req.user.userId,
      });
      return sendSuccess(res, items, HTTP_STATUS.OK, meta);
    }),

    updateProject: asyncHandler(async (req, res) => {
      const project = await service.updateProject(req.validated.params.id, req.validated.body, {
        universityId: req.universityId,
        studentId: req.user.userId,
      });
      return sendSuccess(res, project, HTTP_STATUS.OK);
    }),
  };
}

export const buildlabController = createBuildLabController();
