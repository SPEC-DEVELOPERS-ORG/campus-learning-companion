import mongoose from 'mongoose';
import { ensureResourceIndexesReady, Resource, RESOURCE_STATUSES } from './resource.model.js';
import { MAX_RESOURCE_PAGE } from './library.validation.js';
import { storageAdapter } from './storage.adapter.js';
import { academicService } from '../academic/academic.service.js';
import { ROLES } from '../../shared/constants/roles.js';
import { HTTP_STATUS } from '../../shared/constants/statusCodes.js';
import { AppError } from '../../shared/errors/AppError.js';
import { logger } from '../../shared/utils/logger.js';

const VALID_ROLES = new Set(Object.values(ROLES));
const DEFAULT_STAGED_GRACE_WINDOW_MS = 15 * 60 * 1000;

function isValidObjectId(value) {
  return Boolean(value) && mongoose.Types.ObjectId.isValid(String(value));
}

function escapeRegex(value) {
  return String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function toIsoString(value) {
  if (!value) {
    return undefined;
  }
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}

function formatErrorMessage(err) {
  if (err && typeof err === 'object' && typeof err.message === 'string' && err.message) {
    return err.message;
  }
  if (err === null || err === undefined) {
    return 'Unknown error';
  }
  return String(err);
}

function buildPaginationMeta({ page, limit, total }) {
  const rawTotalPages = total === 0 ? 0 : Math.ceil(total / limit);
  const totalPages = Math.min(rawTotalPages, MAX_RESOURCE_PAGE);

  return {
    page,
    limit,
    total,
    totalPages,
    hasMore: page < totalPages,
  };
}

/**
 * Serialize a Resource record for HTTP responses.
 * Explicitly omits `gridFsId` and internal lifecycle flags so GridFS IDs
 * are never exposed as public download URLs.
 */
export function serializeResource(doc) {
  const plain = typeof doc?.toObject === 'function' ? doc.toObject() : { ...doc };
  const id = String(plain._id || plain.id);

  const result = {
    id,
    universityId: String(plain.universityId),
    courseId: String(plain.courseId),
    uploaderId: String(plain.uploaderId),
    type: plain.type,
    title: plain.title,
    description: plain.description || '',
    status: plain.status,
    createdAt: toIsoString(plain.createdAt),
    updatedAt: toIsoString(plain.updatedAt),
  };

  if (plain.examYear !== undefined && plain.examYear !== null) {
    result.examYear = plain.examYear;
  }

  if (plain.type === 'video') {
    result.externalUrl = plain.externalUrl;
  } else {
    if (plain.fileName) {
      result.fileName = plain.fileName;
    }
    if (plain.mimeType) {
      result.mimeType = plain.mimeType;
    }
    if (plain.fileSize !== undefined) {
      result.fileSize = plain.fileSize;
    }
    result.downloadPath = `/api/v1/library/resources/${id}/download`;
  }

  return result;
}

/**
 * Verify authenticated user context supplied by upstream auth & isolation middleware.
 * Never falls back to client-supplied universityId.
 */
export function assertActorContext(actor) {
  if (!actor || !isValidObjectId(actor.userId) || !isValidObjectId(actor.universityId)) {
    throw new AppError(
      'Authenticated user and university context are required',
      HTTP_STATUS.UNAUTHORIZED,
      'AUTHENTICATION_REQUIRED'
    );
  }

  if (!VALID_ROLES.has(actor.role)) {
    throw new AppError('Invalid user role', HTTP_STATUS.FORBIDDEN, 'FORBIDDEN');
  }

  if (actor.emailVerified === false) {
    throw new AppError(
      'Email verification is required to access Library resources',
      HTTP_STATUS.FORBIDDEN,
      'EMAIL_NOT_VERIFIED'
    );
  }

  return {
    userId: String(actor.userId),
    universityId: String(actor.universityId),
    role: actor.role,
  };
}

function isDuplicateKeyError(err) {
  return Boolean(err && (err.code === 11000 || err.code === 11001));
}

function isValidationOrCastError(err) {
  return Boolean(err && (err.name === 'ValidationError' || err.name === 'CastError'));
}

function buildDefaultHooks() {
  return {
    /**
     * Academic Structure contract (Module 2):
     * `({ courseId, universityId }) => Promise<Course>`
     */
    async verifyCourse({ courseId, universityId }) {
      if (typeof academicService?.getCourseById !== 'function') {
        throw new AppError(
          'Academic course verification service is not yet available',
          503,
          'INTEGRATION_NOT_READY'
        );
      }
      return academicService.getCourseById(courseId, universityId);
    },

    /**
     * Moderation reporting hook (Module 4):
     * `({ universityId, reporterId, targetType, targetId, reason, category }) => Promise<Report>`
     */
    async reportResource() {
      throw new AppError(
        'Moderation reporting integration is not yet wired',
        503,
        'INTEGRATION_NOT_READY'
      );
    },

    /**
     * Post-approval hook (Module 6 AI indexing + Module 5 Request Center fulfillment):
     * `({ resource, actor }) => Promise<void>`
     */
    async onResourceApproved({ resource }) {
      logger.info('Library post-approval hook not configured yet; skipping downstream sync', {
        resourceId: String(resource._id || resource.id),
      });
    },

    /**
     * Unpublish vector cleanup hook (Module 6 AI):
     * Must be idempotent (`({ resource, actor, reason }) => Promise<void>`).
     * Never silently assumed complete unless a real hook is registered.
     */
    async onResourceUnpublished({ resource }) {
      logger.info(
        'Library unpublish vector-cleanup hook not configured yet; cleanup remains pending',
        {
          resourceId: String(resource._id || resource.id),
        }
      );
    },
  };
}

/**
 * Create the Library service with injectable model, storage adapter, and module hooks.
 */
export function createLibraryService(deps = {}) {
  const ResourceModel = deps.Resource || Resource;
  const storage = deps.storageAdapter || storageAdapter;
  const hooks = {
    ...buildDefaultHooks(),
    ...(deps.hooks || {}),
  };
  let vectorCleanupHookConfigured = typeof deps.hooks?.onResourceUnpublished === 'function';

  /**
   * Register cross-module integration hooks without creating circular ES module imports.
   *
   * Required Module 6 (AI) contracts:
   * - `onResourceApproved({ resource, actor })`: idempotently queue/index approved text PDFs/slides.
   * - `onResourceUnpublished({ resource, actor, reason })`: idempotently delete vector chunks
   *   for `resource.id` scoped to `resource.universityId`; must throw on transient failure so
   *   `vectorCleanupPending` remains `true` for retry/reconciliation.
   */
  function registerHooks(customHooks = {}) {
    for (const [key, fn] of Object.entries(customHooks)) {
      if (typeof fn !== 'function') {
        throw new TypeError(`Library hook "${key}" must be a function`);
      }
    }
    Object.assign(hooks, customHooks);
    if (typeof customHooks.onResourceUnpublished === 'function') {
      vectorCleanupHookConfigured = true;
    }
  }

  async function cleanupUnownedUploadedFile(file) {
    if (!file?.gridFsId || file.ownedByResource) {
      return;
    }
    try {
      await storage.deleteFile(file.gridFsId);
    } catch (cleanupErr) {
      logger.warn('Failed to roll back unowned GridFS file', {
        gridFsId: String(file.gridFsId),
        message: formatErrorMessage(cleanupErr),
      });
    }
  }

  async function isGridFsFileOwned(gridFsId) {
    if (!gridFsId || typeof ResourceModel.findOne !== 'function') {
      return { known: false, resource: null };
    }
    try {
      const existing = await ResourceModel.findOne({ gridFsId });
      return { known: true, resource: existing || null };
    } catch {
      return { known: false, resource: null };
    }
  }

  async function notifyApprovedSafely(resource, actor) {
    try {
      await hooks.onResourceApproved({ resource, actor });
    } catch (err) {
      logger.warn('Post-approval integration hook failed', {
        resourceId: String(resource._id || resource.id),
        message: formatErrorMessage(err),
      });
    }
  }

  function validateModerationIds(resourceId, universityId) {
    if (!isValidObjectId(resourceId)) {
      throw new AppError('Invalid resource ID', HTTP_STATUS.BAD_REQUEST, 'VALIDATION_ERROR');
    }
    if (!isValidObjectId(universityId)) {
      throw new AppError('Invalid university ID', HTTP_STATUS.BAD_REQUEST, 'VALIDATION_ERROR');
    }
  }

  return {
    registerHooks,

    /**
     * Phase 7 readiness contract: ensure `{ universityId: 1, fileHash: 1 }` partial unique index
     * exists before serving write traffic.
     */
    async ensureIndexesReady() {
      await ensureResourceIndexesReady(ResourceModel);
    },

    /**
     * Discard a staged GridFS upload when request validation fails before persistence,
     * after verifying no persisted Resource already owns the GridFS file.
     */
    async discardStagedUpload(file) {
      if (!file?.gridFsId || file.ownedByResource) {
        return;
      }
      const ownership = await isGridFsFileOwned(file.gridFsId);
      if (!ownership.known || ownership.resource) {
        if (ownership.resource) {
          file.ownedByResource = true;
        }
        return;
      }
      await cleanupUnownedUploadedFile(file);
    },

    /**
     * Upload a file-backed resource or register an external video URL.
     * - LIB-01: Students create `pending` resources.
     * - LIB-02: Moderators and Admins create `approved` resources.
     * - LIB-04: Video resources use `externalUrl` only (no uploaded file).
     * - LIB-06: Duplicate SHA-256 `fileHash` within the same university is blocked.
     *
     * Handles ambiguous MongoDB write acknowledgment failures safely: never deletes a
     * GridFS binary if a persisted Resource exists or if ownership cannot be verified.
     */
    async createResource({ payload, file, actor }) {
      const context = assertActorContext(actor);

      try {
        if (payload.type === 'video') {
          if (file?.gridFsId || file?.fileHash) {
            throw new AppError(
              'Video resources must be external URLs and cannot include an uploaded file',
              HTTP_STATUS.BAD_REQUEST,
              'VIDEO_FILE_NOT_ALLOWED'
            );
          }
        } else if (!file || !file.gridFsId || !file.fileHash) {
          throw new AppError(
            'A supported document or image file is required for this resource type',
            HTTP_STATUS.BAD_REQUEST,
            'FILE_REQUIRED'
          );
        }

        await hooks.verifyCourse({
          courseId: payload.courseId,
          universityId: context.universityId,
        });

        if (payload.type !== 'video') {
          const existingDuplicate = await ResourceModel.findOne({
            universityId: context.universityId,
            fileHash: file.fileHash,
          });
          if (existingDuplicate) {
            throw new AppError(
              'This file has already been uploaded in your university',
              HTTP_STATUS.BAD_REQUEST,
              'DUPLICATE_RESOURCE_FILE'
            );
          }
        }
      } catch (err) {
        await cleanupUnownedUploadedFile(file);
        throw err;
      }

      const initialStatus =
        context.role === ROLES.MODERATOR || context.role === ROLES.ADMIN
          ? RESOURCE_STATUSES.APPROVED
          : RESOURCE_STATUSES.PENDING;

      const docInput = {
        universityId: context.universityId,
        courseId: payload.courseId,
        uploaderId: context.userId,
        type: payload.type,
        title: payload.title,
        description: payload.description || '',
        status: initialStatus,
      };

      if (payload.type === 'exam' && payload.examYear !== undefined) {
        docInput.examYear = payload.examYear;
      }

      if (payload.type === 'video') {
        docInput.externalUrl = payload.externalUrl;
      } else {
        docInput.fileHash = file.fileHash;
        docInput.gridFsId = file.gridFsId;
        docInput.fileName = file.filename || file.originalname;
        docInput.mimeType = file.mimeType || file.mimetype;
        docInput.fileSize = file.size;
      }

      let created;
      try {
        created = await ResourceModel.create(docInput);
        if (file) {
          file.ownedByResource = true;
        }
      } catch (err) {
        if (isDuplicateKeyError(err)) {
          await cleanupUnownedUploadedFile(file);
          throw new AppError(
            'This file has already been uploaded in your university',
            HTTP_STATUS.BAD_REQUEST,
            'DUPLICATE_RESOURCE_FILE'
          );
        }

        if (isValidationOrCastError(err)) {
          await cleanupUnownedUploadedFile(file);
          throw err;
        }

        if (file?.gridFsId) {
          let verifiedPersisted = null;
          let verificationSucceeded = false;

          try {
            verifiedPersisted = await ResourceModel.findOne({
              universityId: context.universityId,
              gridFsId: file.gridFsId,
            });
            verificationSucceeded = true;
          } catch (verifyErr) {
            logger.warn(
              'Ambiguous Resource insert error and ownership verification failed; preserving GridFS binary for reconciliation',
              {
                universityId: context.universityId,
                uploaderId: context.userId,
                gridFsId: String(file.gridFsId),
                fileHash: file.fileHash,
                message: formatErrorMessage(verifyErr),
              }
            );
          }

          if (verificationSucceeded && verifiedPersisted) {
            const matchesUploader = String(verifiedPersisted.uploaderId) === context.userId;
            const matchesHash = verifiedPersisted.fileHash === file.fileHash;
            if (matchesUploader && matchesHash) {
              file.ownedByResource = true;
              if (verifiedPersisted.status === RESOURCE_STATUSES.APPROVED) {
                await notifyApprovedSafely(verifiedPersisted, context);
              }
              return serializeResource(verifiedPersisted);
            }
          }

          if (verificationSucceeded && !verifiedPersisted) {
            await cleanupUnownedUploadedFile(file);
          }
        }

        throw err;
      }

      if (created.status === RESOURCE_STATUSES.APPROVED) {
        await notifyApprovedSafely(created, context);
      }

      return serializeResource(created);
    },

    /**
     * Search and filter approved resources within the caller's university.
     * Enforces LIB-07 (unpublished resources excluded) and university isolation.
     */
    async listResources({ query, actor }) {
      const context = assertActorContext(actor);

      const filter = {
        universityId: context.universityId,
        status: RESOURCE_STATUSES.APPROVED,
      };

      if (query.courseId) {
        filter.courseId = query.courseId;
      }
      if (query.type) {
        filter.type = query.type;
      }
      if (query.examYear !== undefined) {
        filter.examYear = query.examYear;
      }
      if (query.search) {
        const pattern = new RegExp(escapeRegex(query.search), 'i');
        filter.$or = [{ title: pattern }, { description: pattern }];
      }

      const page = query.page || 1;
      const limit = query.limit || 20;
      const skip = (page - 1) * limit;

      const [docs, total] = await Promise.all([
        ResourceModel.find(filter).sort({ createdAt: -1 }).skip(skip).limit(limit),
        ResourceModel.countDocuments(filter),
      ]);

      return {
        items: docs.map(serializeResource),
        pagination: buildPaginationMeta({ page, limit, total }),
      };
    },

    /**
     * Fetch a single resource's metadata within the caller's university.
     * Ordinary students only see approved resources; tombstoned resources return 404.
     */
    async getResourceById({ resourceId, actor }) {
      const context = assertActorContext(actor);

      if (!isValidObjectId(resourceId)) {
        throw new AppError('Invalid resource ID', HTTP_STATUS.BAD_REQUEST, 'VALIDATION_ERROR');
      }

      const resource = await ResourceModel.findOne({
        _id: resourceId,
        universityId: context.universityId,
      });

      if (!resource || resource.status === RESOURCE_STATUSES.DELETING) {
        throw new AppError('Resource not found', HTTP_STATUS.NOT_FOUND, 'RESOURCE_NOT_FOUND');
      }

      if (context.role === ROLES.STUDENT && resource.status !== RESOURCE_STATUSES.APPROVED) {
        throw new AppError('Resource not found', HTTP_STATUS.NOT_FOUND, 'RESOURCE_NOT_FOUND');
      }

      return serializeResource(resource);
    },

    /**
     * Open a GridFS download stream for an approved file-backed resource
     * within the caller's university.
     */
    async getDownloadStream({ resourceId, actor }) {
      const context = assertActorContext(actor);

      if (!isValidObjectId(resourceId)) {
        throw new AppError('Invalid resource ID', HTTP_STATUS.BAD_REQUEST, 'VALIDATION_ERROR');
      }

      const resource = await ResourceModel.findOne({
        _id: resourceId,
        universityId: context.universityId,
      });

      if (!resource || resource.status === RESOURCE_STATUSES.DELETING) {
        throw new AppError('Resource not found', HTTP_STATUS.NOT_FOUND, 'RESOURCE_NOT_FOUND');
      }

      if (resource.status !== RESOURCE_STATUSES.APPROVED) {
        throw new AppError(
          'Only approved resources can be downloaded',
          HTTP_STATUS.FORBIDDEN,
          'RESOURCE_NOT_APPROVED'
        );
      }

      if (resource.type === 'video' || !resource.gridFsId) {
        throw new AppError(
          'Video resources are external links and cannot be downloaded',
          HTTP_STATUS.BAD_REQUEST,
          'RESOURCE_NOT_DOWNLOADABLE'
        );
      }

      const { stream, fileDoc } = await storage.openDownloadStream(resource.gridFsId);

      return {
        stream,
        fileName: resource.fileName || fileDoc?.filename || `${resource.title || 'resource'}`,
        mimeType: resource.mimeType || fileDoc?.metadata?.mimeType || 'application/octet-stream',
        fileSize: resource.fileSize || fileDoc?.length,
      };
    },

    /**
     * Submit a report for an approved resource within the caller's university.
     */
    async reportResource({ resourceId, payload, actor }) {
      const context = assertActorContext(actor);

      if (!isValidObjectId(resourceId)) {
        throw new AppError('Invalid resource ID', HTTP_STATUS.BAD_REQUEST, 'VALIDATION_ERROR');
      }

      const resource = await ResourceModel.findOne({
        _id: resourceId,
        universityId: context.universityId,
        status: RESOURCE_STATUSES.APPROVED,
      });

      if (!resource) {
        throw new AppError('Resource not found', HTTP_STATUS.NOT_FOUND, 'RESOURCE_NOT_FOUND');
      }

      return hooks.reportResource({
        universityId: context.universityId,
        reporterId: context.userId,
        targetType: 'resource',
        targetId: String(resource._id),
        reason: payload.reason,
        category: payload.category,
      });
    },

    // --- In-process Library persistence primitives invoked by Module 4 (Moderation) & Module 6 (AI) ---
    // Module 4 owns moderator RBAC, policy decisions, report resolution, and audit trails (MOD-03).

    /**
     * Query-based pending resource list for Module 4 (Moderation, MOD-02).
     */
    async listPendingResourcesForModeration({ universityId, page = 1, limit = 20 }) {
      if (!isValidObjectId(universityId)) {
        throw new AppError('Invalid university ID', HTTP_STATUS.BAD_REQUEST, 'VALIDATION_ERROR');
      }
      const filter = {
        universityId: String(universityId),
        status: RESOURCE_STATUSES.PENDING,
      };
      const skip = (page - 1) * limit;
      const [docs, total] = await Promise.all([
        ResourceModel.find(filter).sort({ createdAt: 1 }).skip(skip).limit(limit),
        ResourceModel.countDocuments(filter),
      ]);
      return {
        items: docs.map(serializeResource),
        pagination: buildPaginationMeta({ page, limit, total }),
      };
    },

    /**
     * Atomically approve a pending resource (Module 4 boundary) and notify downstream hooks.
     */
    async approveResourceForModeration({ resourceId, universityId, actor }) {
      validateModerationIds(resourceId, universityId);

      const approved = await ResourceModel.findOneAndUpdate(
        {
          _id: resourceId,
          universityId: String(universityId),
          status: RESOURCE_STATUSES.PENDING,
        },
        { $set: { status: RESOURCE_STATUSES.APPROVED } },
        { new: true }
      );

      if (!approved) {
        const existing = await ResourceModel.findOne({
          _id: resourceId,
          universityId: String(universityId),
        });
        if (!existing || existing.status === RESOURCE_STATUSES.DELETING) {
          throw new AppError('Resource not found', HTTP_STATUS.NOT_FOUND, 'RESOURCE_NOT_FOUND');
        }
        throw new AppError(
          'Only pending resources can be approved',
          HTTP_STATUS.BAD_REQUEST,
          'INVALID_RESOURCE_STATUS'
        );
      }

      await notifyApprovedSafely(approved, actor);
      return serializeResource(approved);
    },

    /**
     * Durably reject a pending resource:
     * 1. Atomically transition `pending` -> `deleting` tombstone while `$unset`ting `fileHash`
     *    so concurrent approval cannot win and `LIB-06` allows clean re-upload.
     * 2. Delete the GridFS binary while `gridFsId` stays durably stored on the tombstone.
     * 3. Remove the tombstone ONLY after GridFS deletion is confirmed.
     * Retrying on a `deleting` tombstone resumes GridFS deletion idempotently.
     */
    async rejectResourceForModeration({ resourceId, universityId }) {
      validateModerationIds(resourceId, universityId);

      let claimed = await ResourceModel.findOneAndUpdate(
        {
          _id: resourceId,
          universityId: String(universityId),
          status: RESOURCE_STATUSES.PENDING,
        },
        {
          $set: { status: RESOURCE_STATUSES.DELETING },
          $unset: { fileHash: 1 },
        },
        { new: true }
      );

      if (!claimed) {
        const existing = await ResourceModel.findOne({
          _id: resourceId,
          universityId: String(universityId),
        });
        if (!existing) {
          throw new AppError('Resource not found', HTTP_STATUS.NOT_FOUND, 'RESOURCE_NOT_FOUND');
        }
        if (existing.status !== RESOURCE_STATUSES.DELETING) {
          throw new AppError(
            'Only pending resources can be rejected',
            HTTP_STATUS.BAD_REQUEST,
            'INVALID_RESOURCE_STATUS'
          );
        }
        claimed = existing;
      }

      if (claimed.gridFsId) {
        try {
          await storage.deleteFile(claimed.gridFsId);
        } catch (err) {
          logger.error('GridFS deletion failed during resource rejection; preserving tombstone', {
            resourceId: String(claimed._id),
            gridFsId: String(claimed.gridFsId),
            message: formatErrorMessage(err),
          });
          throw err;
        }
      }

      await ResourceModel.deleteOne({
        _id: claimed._id,
        universityId: String(universityId),
        status: RESOURCE_STATUSES.DELETING,
      });

      return { deleted: true, id: String(claimed._id) };
    },

    /**
     * Atomically unpublish an approved resource (LIB-07) and execute downstream vector cleanup.
     * Preserves `vectorCleanupPending: true` until a real AI cleanup hook is registered and succeeds,
     * returning explicit `vectorCleanupStatus` (`completed` vs `pending_hook`) so callers are never misled.
     */
    async unpublishResourceForModeration({ resourceId, universityId, actor, reason }) {
      validateModerationIds(resourceId, universityId);

      let resource = await ResourceModel.findOneAndUpdate(
        {
          _id: resourceId,
          universityId: String(universityId),
          status: RESOURCE_STATUSES.APPROVED,
        },
        { $set: { status: RESOURCE_STATUSES.UNPUBLISHED, vectorCleanupPending: true } },
        { new: true }
      );

      if (!resource) {
        const existing = await ResourceModel.findOne({
          _id: resourceId,
          universityId: String(universityId),
        });
        if (!existing || existing.status === RESOURCE_STATUSES.DELETING) {
          throw new AppError('Resource not found', HTTP_STATUS.NOT_FOUND, 'RESOURCE_NOT_FOUND');
        }
        if (existing.status !== RESOURCE_STATUSES.UNPUBLISHED) {
          throw new AppError(
            'Only approved resources can be unpublished',
            HTTP_STATUS.BAD_REQUEST,
            'INVALID_RESOURCE_STATUS'
          );
        }
        if (existing.vectorCleanupPending === false) {
          return {
            ...serializeResource(existing),
            vectorCleanupStatus: 'completed',
          };
        }
        resource = existing;
      }

      await hooks.onResourceUnpublished({ resource, actor, reason });

      if (!vectorCleanupHookConfigured) {
        return {
          ...serializeResource(resource),
          vectorCleanupStatus: 'pending_hook',
        };
      }

      const finalized = await ResourceModel.findOneAndUpdate(
        {
          _id: resourceId,
          universityId: String(universityId),
          status: RESOURCE_STATUSES.UNPUBLISHED,
          vectorCleanupPending: true,
        },
        { $set: { vectorCleanupPending: false } },
        { new: true }
      );

      return {
        ...serializeResource(finalized || resource),
        vectorCleanupStatus: 'completed',
      };
    },

    /**
     * Reconcile durable `deleting` tombstones and stale unowned GridFS uploads older than a grace window.
     * Intended to be invoked by a scheduled job in `backend/src/jobs/index.js`.
     */
    async reconcileLibraryStorage({
      graceWindowMs = DEFAULT_STAGED_GRACE_WINDOW_MS,
      limit = 50,
    } = {}) {
      let tombstonesCleared = 0;
      let orphansCleared = 0;

      const tombstones = await ResourceModel.find({
        status: RESOURCE_STATUSES.DELETING,
      })
        .sort({ updatedAt: 1 })
        .limit(limit);

      for (const doc of tombstones) {
        try {
          if (doc.gridFsId) {
            await storage.deleteFile(doc.gridFsId);
          }
          await ResourceModel.deleteOne({
            _id: doc._id,
            status: RESOURCE_STATUSES.DELETING,
          });
          tombstonesCleared += 1;
        } catch (err) {
          logger.warn('Failed to reconcile deleting tombstone', {
            resourceId: String(doc._id),
            gridFsId: doc.gridFsId ? String(doc.gridFsId) : undefined,
            message: formatErrorMessage(err),
          });
        }
      }

      if (typeof storage.listUploadCandidatesOlderThan === 'function') {
        const cutoff = new Date(Date.now() - graceWindowMs);
        const candidates = await storage.listUploadCandidatesOlderThan({
          olderThan: cutoff,
          limit,
        });

        for (const fileDoc of candidates) {
          try {
            const owner = await ResourceModel.findOne({ gridFsId: fileDoc._id });
            if (!owner) {
              await storage.deleteFile(fileDoc._id);
              orphansCleared += 1;
            }
          } catch (err) {
            // Never delete a GridFS file when ownership lookup or deletion fails.
            logger.warn('Skipping GridFS candidate during reconciliation', {
              gridFsId: String(fileDoc._id),
              message: formatErrorMessage(err),
            });
          }
        }
      }

      return { tombstonesCleared, orphansCleared };
    },

    /**
     * Reconcile `unpublished` resources whose vector cleanup is still pending.
     * Intended to be invoked by `backend/src/jobs/index.js` once Module 6 registers `onResourceUnpublished`.
     */
    async reconcilePendingVectorCleanups({ limit = 50 } = {}) {
      if (!vectorCleanupHookConfigured) {
        return { processed: 0, succeeded: 0, failed: 0, skipped: 'HOOK_NOT_CONFIGURED' };
      }

      const pendingDocs = await ResourceModel.find({
        status: RESOURCE_STATUSES.UNPUBLISHED,
        vectorCleanupPending: true,
      })
        .sort({ updatedAt: 1 })
        .limit(limit);

      let succeeded = 0;
      let failed = 0;

      for (const doc of pendingDocs) {
        try {
          await hooks.onResourceUnpublished({ resource: doc });
          await ResourceModel.findOneAndUpdate(
            {
              _id: doc._id,
              universityId: String(doc.universityId),
              status: RESOURCE_STATUSES.UNPUBLISHED,
              vectorCleanupPending: true,
            },
            { $set: { vectorCleanupPending: false } },
            { new: true }
          );
          succeeded += 1;
        } catch (err) {
          failed += 1;
          logger.warn('Vector cleanup reconciliation attempt failed', {
            resourceId: String(doc._id),
            message: formatErrorMessage(err),
          });
        }
      }

      return { processed: pendingDocs.length, succeeded, failed };
    },

    /**
     * Query eligible approved file-backed resources for Module 6 (AI retrieval, LIB-07 / AI-02).
     */
    async listAiEligibleResources({ universityId, courseId }) {
      if (!isValidObjectId(universityId)) {
        throw new AppError('Invalid university ID', HTTP_STATUS.BAD_REQUEST, 'VALIDATION_ERROR');
      }
      const filter = {
        universityId: String(universityId),
        status: RESOURCE_STATUSES.APPROVED,
        type: { $in: ['notes', 'slides', 'book', 'exam'] },
      };
      if (courseId) {
        filter.courseId = String(courseId);
      }
      const docs = await ResourceModel.find(filter).sort({ createdAt: -1 });
      return docs.map(serializeResource);
    },
  };
}

export const libraryService = createLibraryService();
