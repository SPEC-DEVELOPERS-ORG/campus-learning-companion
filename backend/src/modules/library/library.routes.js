import { Router } from 'express';
import multer from 'multer';
import { createLibraryController } from './library.controller.js';
import { assertActorContext, libraryService } from './library.service.js';
import {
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

function createStreamingGridFsStorage({ storage, maxFileSizeBytes }) {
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
        })
        .then((storedInfo) => cb(null, storedInfo))
        .catch((err) => cb(err));
    },

    _removeFile(_req, file, cb) {
      if (!file?.gridFsId) {
        cb(null);
        return;
      }
      storage
        .deleteFile(file.gridFsId)
        .then(() => cb(null))
        .catch((err) => cb(err));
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

function createUploadMiddleware({ storage, maxFileSizeBytes }) {
  const uploader = multer({
    storage: createStreamingGridFsStorage({ storage, maxFileSizeBytes }),
    limits: {
      fileSize: maxFileSizeBytes,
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
    uploader(req, res, (err) => {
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
  const service = deps.service || libraryService;
  const storage = deps.storageAdapter || storageAdapter;
  const controller = deps.controller || createLibraryController({ service, storage });
  const auth = deps.authMiddleware || authMiddleware;
  const universityScope = deps.universityScopeMiddleware || universityScopeMiddleware;
  const validateRequest = deps.validate || validate;
  const maxFileSizeBytes = deps.maxFileSizeBytes || DEFAULT_MAX_FILE_SIZE_BYTES;

  const uploadMiddleware = createUploadMiddleware({ storage, maxFileSizeBytes });

  const cleanupUploadedFileOnError = async (err, req, _res, next) => {
    if (req.file?.gridFsId) {
      await storage.deleteFile(req.file.gridFsId).catch(() => {});
    }
    next(err);
  };

  const router = Router();

  router.use(auth, universityScope, ensureAuthenticatedContext);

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
