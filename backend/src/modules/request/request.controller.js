import { requestService } from './request.service.js';
import { sendSuccess } from '../../shared/utils/response.js';
import { HTTP_STATUS } from '../../shared/constants/statusCodes.js';

function asyncHandler(fn) {
  return (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);
}

function getTrustedUserContext(req) {
  return {
    userId: req.user.userId,
    universityId: req.universityId,
  };
}

/**
 * Create the Request Center HTTP controller with an injectable service.
 */
export function createRequestController(service = requestService) {
  return {
    createRequest: asyncHandler(async (req, res) => {
      const created = await service.createRequest(
        req.validated.body,
        getTrustedUserContext(req)
      );
      return sendSuccess(res, created, HTTP_STATUS.CREATED);
    }),

    listRequests: asyncHandler(async (req, res) => {
      const { items, meta } = await service.listRequests(
        req.validated.query,
        req.universityId
      );
      return sendSuccess(res, items, HTTP_STATUS.OK, meta);
    }),

    checkSimilar: asyncHandler(async (req, res) => {
      const result = await service.findSimilarRequests(req.validated.query, {
        ...getTrustedUserContext(req),
        role: req.user.role,
      });
      return sendSuccess(res, result, HTTP_STATUS.OK);
    }),

    getRequestById: asyncHandler(async (req, res) => {
      const request = await service.getRequestById(
        req.validated.params.id,
        req.universityId
      );
      return sendSuccess(res, request, HTTP_STATUS.OK);
    }),

    updateRequest: asyncHandler(async (req, res) => {
      const updated = await service.updateRequest(
        req.validated.params.id,
        req.validated.body,
        getTrustedUserContext(req)
      );
      return sendSuccess(res, updated, HTTP_STATUS.OK);
    }),

    voteRequest: asyncHandler(async (req, res) => {
      const result = await service.voteRequest(
        req.validated.params.id,
        getTrustedUserContext(req)
      );
      return sendSuccess(res, result, HTTP_STATUS.CREATED);
    }),

    unvoteRequest: asyncHandler(async (req, res) => {
      const result = await service.unvoteRequest(
        req.validated.params.id,
        getTrustedUserContext(req)
      );
      return sendSuccess(res, result, HTTP_STATUS.OK);
    }),

    fulfillRequest: asyncHandler(async (req, res) => {
      const result = await service.fulfillRequest(
        req.validated.params.id,
        req.validated.body,
        {
          ...getTrustedUserContext(req),
          role: req.user.role,
        }
      );
      return sendSuccess(res, result, HTTP_STATUS.OK);
    }),
  };
}

export const requestController = createRequestController();
