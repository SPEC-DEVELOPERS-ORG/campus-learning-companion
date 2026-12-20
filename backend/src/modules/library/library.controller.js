import { libraryService } from './library.service.js';
import { libraryValidation, parseLibraryRequest } from './library.validation.js';
import { sanitizeFileName } from './storage.adapter.js';
import { sendSuccess } from '../../shared/utils/response.js';
import { HTTP_STATUS } from '../../shared/constants/statusCodes.js';
import { AppError } from '../../shared/errors/AppError.js';

function asyncHandler(fn) {
  return (req, res, next) => {
    Promise.resolve(fn(req, res, next)).catch(next);
  };
}

function buildContentDisposition(fileName) {
  const safeAscii = sanitizeFileName(fileName, 'resource').replace(/[^\x20-\x7e]/g, '_');
  const encoded = encodeURIComponent(sanitizeFileName(fileName, 'resource'));
  return `attachment; filename="${safeAscii}"; filename*=UTF-8''${encoded}`;
}

function extractActor(req) {
  return {
    userId: req.user?.userId,
    universityId: req.user?.universityId,
    role: req.user?.role,
    emailVerified: req.user?.emailVerified,
  };
}

function closeDownloadStream(stream) {
  if (!stream) {
    return;
  }
  if (typeof stream.abort === 'function') {
    void Promise.resolve(stream.abort()).catch(() => {});
    return;
  }
  if (typeof stream.destroy === 'function' && !stream.destroyed) {
    stream.destroy();
  }
}

/**
 * Create the thin Library HTTP controller.
 * Delegates business logic, validation, and staged upload rollback to service/validation layers.
 */
export function createLibraryController({ service = libraryService } = {}) {
  const createResource = asyncHandler(async (req, res) => {
    let parsed;
    try {
      parsed = parseLibraryRequest(libraryValidation.createResource, req);
    } catch (err) {
      req._beginStagedRollback?.();
      try {
        await service.discardStagedUpload(req.file);
      } finally {
        req._endStagedRollback?.();
        if (typeof req._releaseStagedUploadClaim === 'function') {
          req._releaseStagedUploadClaim();
        }
      }
      throw err;
    }

    const resource = await service.createResource({
      payload: parsed.body,
      file: req.file,
      actor: extractActor(req),
    });

    req.libraryResourceCreated = true;
    if (typeof req._releaseStagedUploadClaim === 'function') {
      req._releaseStagedUploadClaim();
    }

    return sendSuccess(res, { resource }, HTTP_STATUS.CREATED);
  });

  const listResources = asyncHandler(async (req, res) => {
    const parsed = parseLibraryRequest(libraryValidation.listResources, req);
    const result = await service.listResources({
      query: parsed.query,
      actor: extractActor(req),
    });

    return sendSuccess(res, result);
  });

  const getResourceById = asyncHandler(async (req, res) => {
    const parsed = parseLibraryRequest(libraryValidation.resourceIdParam, req);
    const resource = await service.getResourceById({
      resourceId: parsed.params.id,
      actor: extractActor(req),
    });

    return sendSuccess(res, { resource });
  });

  const downloadResource = asyncHandler(async (req, res, next) => {
    const parsed = parseLibraryRequest(libraryValidation.resourceIdParam, req);
    const { stream, fileName, mimeType, fileSize } = await service.getDownloadStream({
      resourceId: parsed.params.id,
      actor: extractActor(req),
    });

    if (res.destroyed || req.destroyed) {
      closeDownloadStream(stream);
      return;
    }

    res.setHeader('Content-Type', mimeType || 'application/octet-stream');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('Content-Disposition', buildContentDisposition(fileName));

    if (Number.isInteger(fileSize) && fileSize > 0) {
      res.setHeader('Content-Length', String(fileSize));
    }

    let streamClosed = false;
    let errorHandled = false;
    const closeStreamOnce = () => {
      if (streamClosed) {
        return;
      }
      streamClosed = true;
      closeDownloadStream(stream);
    };

    const onClientClose = () => {
      if (!res.writableEnded) {
        closeStreamOnce();
      }
    };

    res.on('close', onClientClose);

    stream.on('error', () => {
      res.removeListener('close', onClientClose);
      closeStreamOnce();
      if (errorHandled) {
        return;
      }
      errorHandled = true;
      if (!res.headersSent) {
        res.removeHeader('Content-Type');
        res.removeHeader('Content-Disposition');
        res.removeHeader('Content-Length');
        next(
          new AppError(
            'Failed to stream resource file',
            HTTP_STATUS.INTERNAL_SERVER_ERROR,
            'STORAGE_DOWNLOAD_FAILED'
          )
        );
        return;
      }
      if (!res.destroyed) {
        res.destroy();
      }
    });

    stream.on('end', () => {
      res.removeListener('close', onClientClose);
    });

    stream.on('close', () => {
      streamClosed = true;
      res.removeListener('close', onClientClose);
    });

    stream.pipe(res);
  });

  const reportResource = asyncHandler(async (req, res) => {
    const parsed = parseLibraryRequest(libraryValidation.reportResource, req);
    const report = await service.reportResource({
      resourceId: parsed.params.id,
      payload: parsed.body,
      actor: extractActor(req),
    });

    return sendSuccess(res, { report }, HTTP_STATUS.CREATED);
  });

  return {
    createResource,
    listResources,
    getResourceById,
    downloadResource,
    reportResource,
  };
}

export const libraryController = createLibraryController();
