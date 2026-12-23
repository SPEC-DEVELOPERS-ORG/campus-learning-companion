import { Router } from 'express';
import multer from 'multer';
import { createLibraryController } from './library.controller.js';
import { assertActorContext, libraryService } from './library.service.js';
import {
  createUploadStreamValidator,
  inspectUploadedFileHeader,
  libraryValidation,
  validateDeclaredUploadFile,
} from './library.validation.js';
import { DEFAULT_MAX_FILE_SIZE_BYTES, storageAdapter } from './storage.adapter.js';
import { authMiddleware } from '../../shared/middleware/auth.middleware.js';
import { universityScopeMiddleware } from '../../shared/middleware/universityScope.middleware.js';
import { validate } from '../../shared/middleware/validate.middleware.js';
import { AppError } from '../../shared/errors/AppError.js';
import { HTTP_STATUS } from '../../shared/constants/statusCodes.js';

/**
 * Fail closed if upstream authentication/universityScope middleware is incomplete
 * and did not populate a verified `req.user` context.
 */
export function ensureAuthenticatedContext(req, _res, next) {
  try {
    assertActorContext(req.user);
    next();
  } catch (err) {
    next(err);
  }
}

function registerResponseClaimCleanup(res, req, releaseFn) {
  if (!res || typeof res.once !== 'function') {
    return () => {};
  }

  const onFinish = () => {
    if (typeof res.removeListener === 'function') {
      res.removeListener('close', onClose);
    }
    releaseFn();
  };

  const onClose = () => {
    if (typeof res.removeListener === 'function') {
      res.removeListener('finish', onFinish);
    }
    if ((req?._stagedRollbackInFlight || 0) > 0) {
      req._releaseClaimWhenRollbackEnds = releaseFn;
      return;
    }
    releaseFn();
  };

  res.once('finish', onFinish);
  res.once('close', onClose);

  return () => {
    if (typeof res.removeListener === 'function') {
      res.removeListener('finish', onFinish);
      res.removeListener('close', onClose);
    }
  };
}

function createStreamingGridFsStorage({ storage, maxFileSizeBytes, service }) {
  return {
    _handleFile(req, file, cb) {
      let validatedMime;
      try {
        validatedMime = validateDeclaredUploadFile({
          mimetype: file.mimetype,
          originalname: file.originalname,
        });
      } catch (err) {
        if (typeof file.stream?.resume === 'function') {
          file.stream.resume();
        }
        cb(err);
        return;
      }

      const abortController = new AbortController();
      let uploadGridFsId = null;
      let claimToken = null;
      let claimReleased = false;

      const releaseStagedClaim = () => {
        if (claimReleased) {
          return;
        }
        claimReleased = true;
        if (uploadGridFsId && claimToken && typeof service?.releaseActiveUpload === 'function') {
          service.releaseActiveUpload(uploadGridFsId, claimToken);
        }
      };

      const onRequestAbort = () => {
        if (!abortController.signal.aborted) {
          abortController.abort();
        }
        if (typeof file.stream?.destroy === 'function' && !file.stream.destroyed) {
          file.stream.destroy();
        }
      };

      const onRequestClose = () => {
        if (!req.complete) {
          onRequestAbort();
        }
      };

      req.on('aborted', onRequestAbort);
      req.on('close', onRequestClose);

      storage
        .uploadFromStream({
          stream: file.stream,
          filename: file.originalname,
          mimeType: validatedMime,
          metadata: {
            universityId: String(req.user.universityId),
            uploaderId: String(req.user.userId),
          },
          maxBytes: maxFileSizeBytes,
          inspectHeader: (headerBuffer) => inspectUploadedFileHeader(validatedMime, headerBuffer),
          createStreamValidator: () => createUploadStreamValidator(validatedMime),
          onStreamOpen(gridFsId) {
            uploadGridFsId = gridFsId;
            if (typeof service?.registerActiveUpload === 'function') {
              claimToken = service.registerActiveUpload(gridFsId);
            }
          },
          signal: abortController.signal,
        })
        .then(async (storedInfo) => {
          req._stagedRollbackInFlight = 0;
          req._beginStagedRollback = () => {
            req._stagedRollbackInFlight += 1;
          };
          const detachResponseCleanup = registerResponseClaimCleanup(
            req.res,
            req,
            releaseStagedClaim
          );
          req._endStagedRollback = () => {
            req._stagedRollbackInFlight = Math.max(0, req._stagedRollbackInFlight - 1);
            if (
              req._stagedRollbackInFlight === 0 &&
              typeof req._releaseClaimWhenRollbackEnds === 'function'
            ) {
              const deferred = req._releaseClaimWhenRollbackEnds;
              req._releaseClaimWhenRollbackEnds = null;
              detachResponseCleanup();
              deferred();
            }
          };
          req._releaseStagedUploadClaim = () => {
            if ((req._stagedRollbackInFlight || 0) > 0) {
              req._releaseClaimWhenRollbackEnds = releaseStagedClaim;
              return;
            }
            detachResponseCleanup();
            releaseStagedClaim();
          };
          if (typeof req._registerCompletedStagedUpload === 'function') {
            const abortObserved = req._registerCompletedStagedUpload(storedInfo);
            if (abortObserved) {
              if (typeof req._rollbackStagedUploadOnce === 'function') {
                await req._rollbackStagedUploadOnce(storedInfo);
              }
              cb(
                new AppError(
                  'Upload was aborted before completion',
                  HTTP_STATUS.BAD_REQUEST,
                  'UPLOAD_INTERRUPTED'
                )
              );
              return;
            }
          }
          cb(null, storedInfo);
        })
        .catch((err) => {
          releaseStagedClaim();
          cb(err);
        })
        .finally(() => {
          req.removeListener('aborted', onRequestAbort);
          req.removeListener('close', onRequestClose);
        });
    },

    _removeFile(req, file, cb) {
      const releaseOnly = (err) => {
        if (typeof req?._releaseStagedUploadClaim === 'function') {
          req._releaseStagedUploadClaim();
        }
        cb(err || null);
      };

      if (!file?.gridFsId || file.ownedByResource || file.ownershipUncertain) {
        releaseOnly(null);
        return;
      }

      if (typeof req?._rollbackStagedUploadOnce === 'function') {
        req
          ._rollbackStagedUploadOnce(file)
          .then(() => cb(null))
          .catch((err) => cb(err));
        return;
      }

      if (typeof service?.discardStagedUpload === 'function') {
        req?._beginStagedRollback?.();
        service
          .discardStagedUpload(file)
          .then(() => {
            req?._endStagedRollback?.();
            releaseOnly(null);
          })
          .catch((err) => {
            req?._endStagedRollback?.();
            releaseOnly(err);
          });
        return;
      }

      releaseOnly(null);
    },
  };
}

function mapMulterError(err, maxFileSizeBytes) {
  if (!(err instanceof multer.MulterError)) {
    return err;
  }
  switch (err.code) {
    case 'LIMIT_FILE_SIZE':
      return new AppError(
        `Uploaded file exceeds the maximum allowed size of ${maxFileSizeBytes} bytes`,
        HTTP_STATUS.BAD_REQUEST,
        'FILE_TOO_LARGE'
      );
    case 'LIMIT_FILE_COUNT':
    case 'LIMIT_UNEXPECTED_FILE':
      return new AppError(
        'Upload a single file using the "file" form field',
        HTTP_STATUS.BAD_REQUEST,
        'INVALID_UPLOAD_FIELD'
      );
    default:
      return new AppError(
        'Invalid multipart upload request',
        HTTP_STATUS.BAD_REQUEST,
        'INVALID_UPLOAD_REQUEST'
      );
  }
}

function createUploadMiddleware({ storage, maxFileSizeBytes, service }) {
  // Busboy emits 'limit' when `fileSize === limit`, so configure `maxFileSizeBytes + 1`
  // so files equal to `maxFileSizeBytes` remain allowed and `maxFileSizeBytes + 1` is rejected.
  const uploader = multer({
    storage: createStreamingGridFsStorage({ storage, maxFileSizeBytes, service }),
    limits: {
      fileSize: maxFileSizeBytes + 1,
      files: 1,
      fields: 20,
      fieldSize: 32 * 1024,
    },
    fileFilter(req, file, cb) {
      try {
        if (req.body?.type === 'video') {
          throw new AppError(
            'Video resources must be external URLs and cannot include an uploaded file',
            HTTP_STATUS.BAD_REQUEST,
            'VIDEO_FILE_NOT_ALLOWED'
          );
        }
        validateDeclaredUploadFile({
          mimetype: file.mimetype,
          originalname: file.originalname,
        });
        cb(null, true);
      } catch (err) {
        cb(err);
      }
    },
  }).single('file');

  return (req, res, next) => {
    let multerFinished = false;
    let prematureDisconnectObserved = false;
    const stagedFilesById = new Map();
    const rollbackPromises = new Map();

    req._registerCompletedStagedUpload = (storedInfo) => {
      if (storedInfo?.gridFsId) {
        stagedFilesById.set(String(storedInfo.gridFsId), storedInfo);
      }
      return prematureDisconnectObserved;
    };

    req._rollbackStagedUploadOnce = (file) => {
      if (
        !file?.gridFsId ||
        file.ownedByResource ||
        file.ownershipUncertain ||
        req.libraryResourceCreated
      ) {
        return Promise.resolve({ deleted: false, preserved: Boolean(file?.gridFsId) });
      }
      const key = String(file.gridFsId);
      if (rollbackPromises.has(key)) {
        return rollbackPromises.get(key);
      }
      const work = (async () => {
        if (typeof service?.discardStagedUpload !== 'function') {
          return { deleted: false, preserved: true };
        }
        req._beginStagedRollback?.();
        try {
          return await service.discardStagedUpload(file);
        } catch {
          return { deleted: false, preserved: false };
        } finally {
          req._endStagedRollback?.();
          if (typeof req._releaseStagedUploadClaim === 'function') {
            req._releaseStagedUploadClaim();
          }
        }
      })();
      rollbackPromises.set(key, work);
      return work;
    };

    const detachPrematureListeners = () => {
      if (typeof req.removeListener === 'function') {
        req.removeListener('aborted', onMulterPrematureClose);
        req.removeListener('close', onMulterPrematureCloseIfIncomplete);
      }
    };

    const onMulterPrematureClose = async () => {
      if (multerFinished || prematureDisconnectObserved) {
        return;
      }
      prematureDisconnectObserved = true;
      if (stagedFilesById.size === 0) {
        return;
      }
      await Promise.allSettled(
        [...stagedFilesById.values()].map((staged) => req._rollbackStagedUploadOnce(staged))
      );
      if (!multerFinished) {
        multerFinished = true;
        detachPrematureListeners();
        next(
          new AppError(
            'Upload was aborted before completion',
            HTTP_STATUS.BAD_REQUEST,
            'UPLOAD_INTERRUPTED'
          )
        );
      }
    };

    const onMulterPrematureCloseIfIncomplete = () => {
      const isIncomplete = typeof req.complete === 'boolean' ? !req.complete : !req.readableEnded;
      if (isIncomplete) {
        void onMulterPrematureClose();
      }
    };

    if (typeof req.on === 'function') {
      req.on('aborted', onMulterPrematureClose);
      req.on('close', onMulterPrematureCloseIfIncomplete);
    }

    uploader(req, res, (err) => {
      if (multerFinished) {
        return;
      }
      multerFinished = true;
      detachPrematureListeners();
      if (err) {
        next(mapMulterError(err, maxFileSizeBytes));
        return;
      }
      next();
    });
  };
}

/**
 * Create the Library module Express router (`/api/v1/library`).
 */
export function createLibraryRouter(deps = {}) {
  const hasExplicitService = Object.prototype.hasOwnProperty.call(deps, 'service');
  const service = hasExplicitService ? deps.service : libraryService;
  const storage = deps.storageAdapter || storageAdapter;
  const controller = deps.controller || (service ? createLibraryController({ service }) : null);
  const auth = deps.authMiddleware || authMiddleware;
  const universityScope = deps.universityScopeMiddleware || universityScopeMiddleware;
  const validateRequest = deps.validate || validate;
  const maxFileSizeBytes = deps.maxFileSizeBytes || DEFAULT_MAX_FILE_SIZE_BYTES;

  const uploadMiddleware = createUploadMiddleware({ storage, maxFileSizeBytes, service });

  const cleanupUploadedFileOnError = async (err, req, _res, next) => {
    const hasPendingFile = !req.libraryResourceCreated && Boolean(req.file?.gridFsId);
    if (hasPendingFile && typeof req._rollbackStagedUploadOnce === 'function') {
      await req._rollbackStagedUploadOnce(req.file).catch(() => {});
    } else {
      const hasRollbackService =
        hasPendingFile && typeof service?.discardStagedUpload === 'function';
      if (hasRollbackService) {
        req._beginStagedRollback?.();
      }
      try {
        if (hasRollbackService) {
          await service.discardStagedUpload(req.file);
        }
      } catch {
        // Never delete files with uncertain ownership or mask the original error.
      } finally {
        if (hasRollbackService) {
          req._endStagedRollback?.();
        }
        if (typeof req._releaseStagedUploadClaim === 'function') {
          req._releaseStagedUploadClaim();
        }
      }
    }
    next(err);
  };

  const router = Router();

  router.use(auth, universityScope, ensureAuthenticatedContext);

  if (!service) {
    router.use((_req, _res, next) => {
      next(new AppError('Library service is currently unavailable', 503, 'INTEGRATION_NOT_READY'));
    });
    return router;
  }

  // POST /api/v1/library/resources (multipart document/image upload or JSON video URL)
  router.post(
    '/resources',
    uploadMiddleware,
    validateRequest(libraryValidation.createResource),
    controller.createResource,
    cleanupUploadedFileOnError
  );

  // GET /api/v1/library/resources (approved search + filter + pagination)
  router.get(
    '/resources',
    validateRequest(libraryValidation.listResources),
    controller.listResources
  );

  // GET /api/v1/library/resources/:id (resource metadata detail)
  router.get(
    '/resources/:id',
    validateRequest(libraryValidation.resourceIdParam),
    controller.getResourceById
  );

  // GET /api/v1/library/resources/:id/download (GridFS streaming download)
  router.get(
    '/resources/:id/download',
    validateRequest(libraryValidation.resourceIdParam),
    controller.downloadResource
  );

  // POST /api/v1/library/resources/:id/report (report approved resource)
  router.post(
    '/resources/:id/report',
    validateRequest(libraryValidation.reportResource),
    controller.reportResource
  );

  return router;
}

export default createLibraryRouter();
