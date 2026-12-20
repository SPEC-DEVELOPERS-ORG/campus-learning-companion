import { moderationService } from './moderation.service.js';
import { moderationValidation, parseModerationRequest } from './moderation.validation.js';
import { sendSuccess } from '../../shared/utils/response.js';
import { HTTP_STATUS } from '../../shared/constants/statusCodes.js';

function asyncHandler(fn) {
  return (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

function extractActor(req) {
  return {
    userId: req.user?.userId,
    universityId: req.user?.universityId,
    role: req.user?.role,
    emailVerified: req.user?.emailVerified,
  };
}

/**
 * Create the thin Moderation HTTP controller.
 * Delegates validation, RBAC/university scoping, business logic, and audit logging to
 * validation and service layers while deriving actor identity exclusively from `req.user`.
 */
export function createModerationController({ service = moderationService } = {}) {
  const listPendingResources = asyncHandler(async (req, res) => {
    const parsed = parseModerationRequest(moderationValidation.listPending, req);
    const result = await service.listPendingResources({
      query: parsed.query,
      actor: extractActor(req),
    });

    return sendSuccess(res, result, HTTP_STATUS.OK);
  });

  const approveResource = asyncHandler(async (req, res) => {
    const parsed = parseModerationRequest(moderationValidation.resourceAction, req);
    const resource = await service.approveResource({
      resourceId: parsed.params.id,
      payload: parsed.body,
      actor: extractActor(req),
    });

    return sendSuccess(res, { resource }, HTTP_STATUS.OK);
  });

  const rejectResource = asyncHandler(async (req, res) => {
    const parsed = parseModerationRequest(moderationValidation.resourceAction, req);
    const result = await service.rejectResource({
      resourceId: parsed.params.id,
      payload: parsed.body,
      actor: extractActor(req),
    });

    return sendSuccess(res, result, HTTP_STATUS.OK);
  });

  const unpublishResource = asyncHandler(async (req, res) => {
    const parsed = parseModerationRequest(moderationValidation.resourceAction, req);
    const resource = await service.unpublishResource({
      resourceId: parsed.params.id,
      payload: parsed.body,
      actor: extractActor(req),
    });

    return sendSuccess(res, { resource }, HTTP_STATUS.OK);
  });

  const listReports = asyncHandler(async (req, res) => {
    const parsed = parseModerationRequest(moderationValidation.listReports, req);
    const result = await service.listReports({
      query: parsed.query,
      actor: extractActor(req),
    });

    return sendSuccess(res, result, HTTP_STATUS.OK);
  });

  const resolveReport = asyncHandler(async (req, res) => {
    const parsed = parseModerationRequest(moderationValidation.resolveReport, req);
    const report = await service.resolveReport({
      reportId: parsed.params.id,
      payload: parsed.body,
      actor: extractActor(req),
    });

    return sendSuccess(res, { report }, HTTP_STATUS.OK);
  });

  return {
    listPendingResources,
    approveResource,
    rejectResource,
    unpublishResource,
    listReports,
    resolveReport,
  };
}

export const moderationController = createModerationController();
