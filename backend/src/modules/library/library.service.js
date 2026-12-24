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
const DEFAULT_DELIVERY_LOCK_TTL_MS = 60 * 1000;
const MAX_DELIVERY_ERROR_LENGTH = 500;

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
  try {
    return String(err);
  } catch {
    return 'Unknown error';
  }
}

function sanitizeErrorSummary(err) {
  return formatErrorMessage(err).slice(0, MAX_DELIVERY_ERROR_LENGTH);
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
  let approvalHookConfigured = typeof deps.hooks?.onResourceApproved === 'function';
  let vectorCleanupHookConfigured = typeof deps.hooks?.onResourceUnpublished === 'function';
  const approvalDeliveryLockTtlMs =
    Number.isFinite(deps.approvalDeliveryLockTtlMs) && deps.approvalDeliveryLockTtlMs > 0
      ? deps.approvalDeliveryLockTtlMs
      : DEFAULT_DELIVERY_LOCK_TTL_MS;
  const activeUploadClaims = new Map();
  const deferredAmbiguousUploads = new Map();

  function registerActiveUpload(gridFsId) {
    if (!gridFsId) {
      return null;
    }
    const key = String(gridFsId);
    const token = Symbol('upload-claim');
    let claims = activeUploadClaims.get(key);
    if (!claims) {
      claims = new Set();
      activeUploadClaims.set(key, claims);
    }
    claims.add(token);
    return token;
  }

  function releaseActiveUpload(gridFsId, token) {
    if (!gridFsId || !token) {
      return;
    }
    const key = String(gridFsId);
    const claims = activeUploadClaims.get(key);
    if (!claims) {
      return;
    }
    claims.delete(token);
    if (claims.size === 0) {
      activeUploadClaims.delete(key);
    }
  }

  function isUploadActive(gridFsId) {
    if (!gridFsId) {
      return false;
    }
    const claims = activeUploadClaims.get(String(gridFsId));
    return Boolean(claims && claims.size > 0);
  }

  function markOwnershipUncertain(file, metadata = {}) {
    if (!file?.gridFsId) {
      return;
    }
    file.ownershipUncertain = true;
    const key = String(file.gridFsId);
    if (!deferredAmbiguousUploads.has(key)) {
      deferredAmbiguousUploads.set(key, {
        gridFsId: file.gridFsId,
        recordedAt: Date.now(),
        universityId: metadata.universityId,
        uploaderId: metadata.uploaderId,
        fileHash: file.fileHash,
      });
    }
  }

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
    if (typeof customHooks.onResourceApproved === 'function') {
      approvalHookConfigured = true;
    }
    if (typeof customHooks.onResourceUnpublished === 'function') {
      vectorCleanupHookConfigured = true;
    }
  }

  async function cleanupUnownedUploadedFile(file) {
    if (!file?.gridFsId || file.ownedByResource || file.ownershipUncertain || file.deleted) {
      return false;
    }
    try {
      await storage.deleteFile(file.gridFsId);
      file.deleted = true;
      deferredAmbiguousUploads.delete(String(file.gridFsId));
      return true;
    } catch (cleanupErr) {
      logger.warn('Failed to roll back unowned GridFS file', {
        gridFsId: String(file.gridFsId),
        message: formatErrorMessage(cleanupErr),
      });
      return false;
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

  /**
   * Dispatch the post-approval integration hook (`onResourceApproved`) with atomic
   * claim locking and fault isolation so durable approval transitions never fail
   * on transient DB or hook errors.
   *
   * Delivery semantics: at-least-once delivery across transient DB or completion-persistence
   * failures; downstream Module 5/6 hooks must be idempotent for a given `resource.id`.
   */
  async function notifyApprovedSafely(resource, actor) {
    const hookFn = hooks.onResourceApproved;
    const hookConfiguredAtCall = approvalHookConfigured;

    if (!hookConfiguredAtCall) {
      try {
        await hookFn({ resource, actor });
      } catch (err) {
        logger.warn('Post-approval integration hook failed', {
          resourceId: String(resource._id || resource.id),
          message: formatErrorMessage(err),
        });
      }
      return { delivered: false, status: 'pending_hook' };
    }

    const resourceId = resource._id || resource.id;
    const universityId = String(resource.universityId);
    const canAtomicClaim = typeof ResourceModel.findOneAndUpdate === 'function';
    const claimAt = new Date();
    const staleCutoff = new Date(claimAt.getTime() - approvalDeliveryLockTtlMs);

    async function handlePostApprovalOnUnpublished({ nextAttempts, errorSummary }) {
      const ownLockPatch = {
        vectorCleanupPending: true,
        approvalDeliveryPending: false,
        approvalDeliveryState: 'not_applicable',
      };
      if (Number.isInteger(nextAttempts) && nextAttempts >= 0) {
        ownLockPatch.approvalDeliveryAttempts = nextAttempts;
      }
      if (errorSummary) {
        ownLockPatch.approvalDeliveryLastError = errorSummary;
      }

      let flaggedDoc = null;
      let flagUpdateFailed = false;
      try {
        // Prefer claim-scoped release so a stale worker never clears a newer worker's active lock.
        flaggedDoc = await ResourceModel.findOneAndUpdate(
          {
            _id: resourceId,
            universityId,
            status: RESOURCE_STATUSES.UNPUBLISHED,
            approvalDeliveryState: 'delivering',
            approvalDeliveringAt: claimAt,
          },
          {
            $set: ownLockPatch,
            $inc: { vectorCleanupVersion: 1 },
            $unset: { approvalDeliveringAt: 1 },
          },
          { new: true }
        );

        if (!flaggedDoc) {
          flaggedDoc = await ResourceModel.findOneAndUpdate(
            {
              _id: resourceId,
              universityId,
              status: RESOURCE_STATUSES.UNPUBLISHED,
            },
            {
              $set: {
                vectorCleanupPending: true,
                ...(errorSummary ? { approvalDeliveryLastError: errorSummary } : {}),
              },
              $inc: { vectorCleanupVersion: 1 },
            },
            { new: true }
          );
        }
      } catch (flagErr) {
        flagUpdateFailed = true;
        logger.error(
          'Failed to persist compensating vectorCleanupPending flag after unpublish race; attempting best-effort cleanup',
          {
            resourceId: String(resourceId),
            message: formatErrorMessage(flagErr),
          }
        );
      }

      const unpublishHook = hooks.onResourceUnpublished;
      const hookConfiguredAtCall = vectorCleanupHookConfigured;
      if (
        (flaggedDoc || flagUpdateFailed) &&
        hookConfiguredAtCall &&
        typeof unpublishHook === 'function'
      ) {
        try {
          await unpublishHook({ resource: flaggedDoc || resource, actor });
          if (flaggedDoc) {
            const armedVersion = flaggedDoc.vectorCleanupVersion ?? 0;
            const clearCutoff = new Date(Date.now() - approvalDeliveryLockTtlMs);
            await ResourceModel.findOneAndUpdate(
              {
                _id: resourceId,
                universityId,
                status: RESOURCE_STATUSES.UNPUBLISHED,
                vectorCleanupPending: true,
                vectorCleanupVersion: armedVersion,
                $or: [
                  { approvalDeliveryState: { $ne: 'delivering' } },
                  { approvalDeliveringAt: { $lte: clearCutoff } },
                ],
              },
              { $set: { vectorCleanupPending: false } },
              { new: true }
            );
          }
        } catch (cleanupErr) {
          logger.warn(
            'Compensating vector cleanup after late approval delivery failed; keeping vectorCleanupPending true',
            {
              resourceId: String(resourceId),
              message: formatErrorMessage(cleanupErr),
            }
          );
        }
      }

      return { delivered: false, status: 'superseded' };
    }

    let claimedDoc = resource;
    if (canAtomicClaim && resourceId) {
      try {
        claimedDoc = await ResourceModel.findOneAndUpdate(
          {
            _id: resourceId,
            universityId,
            status: RESOURCE_STATUSES.APPROVED,
            approvalDeliveryPending: true,
            $or: [
              { approvalDeliveryState: 'pending' },
              {
                approvalDeliveryState: 'delivering',
                approvalDeliveringAt: { $lte: staleCutoff },
              },
            ],
          },
          {
            $set: {
              approvalDeliveryState: 'delivering',
              approvalDeliveringAt: claimAt,
            },
            $inc: { approvalDeliveryVersion: 1 },
          },
          { new: true }
        );
      } catch (claimErr) {
        const errorSummary = sanitizeErrorSummary(claimErr);
        logger.warn('Failed to claim post-approval delivery lock; leaving pending for retry', {
          resourceId: String(resourceId),
          message: errorSummary,
        });
        return { delivered: false, status: 'pending_retry', error: errorSummary };
      }

      if (!claimedDoc) {
        return { delivered: false, skipped: true };
      }
    }

    const nextAttempts =
      Number.isInteger(claimedDoc.approvalDeliveryAttempts) &&
      claimedDoc.approvalDeliveryAttempts >= 0
        ? claimedDoc.approvalDeliveryAttempts + 1
        : 1;
    const fencing = {
      resourceId: resourceId ? String(resourceId) : undefined,
      status: RESOURCE_STATUSES.APPROVED,
      approvalDeliveryVersion: Number.isInteger(claimedDoc.approvalDeliveryVersion)
        ? claimedDoc.approvalDeliveryVersion
        : 0,
    };

    // Step 1: Execute the downstream hook independently of DB completion persistence.
    try {
      await hookFn({ resource: claimedDoc, actor, fencing });
    } catch (hookErr) {
      const errorSummary = sanitizeErrorSummary(hookErr);
      logger.warn('Post-approval integration hook failed', {
        resourceId: String(resourceId),
        message: errorSummary,
      });

      if (canAtomicClaim && resourceId) {
        try {
          const released = await ResourceModel.findOneAndUpdate(
            {
              _id: resourceId,
              universityId,
              status: RESOURCE_STATUSES.APPROVED,
              approvalDeliveryState: 'delivering',
              approvalDeliveringAt: claimAt,
            },
            {
              $set: {
                approvalDeliveryPending: true,
                approvalDeliveryState: 'pending',
                approvalDeliveryAttempts: nextAttempts,
                approvalDeliveryLastError: errorSummary,
              },
              $unset: { approvalDeliveringAt: 1 },
            },
            { new: true }
          );
          if (!released && typeof ResourceModel.findOne === 'function') {
            const latestState = await ResourceModel.findOne({
              _id: resourceId,
              universityId,
            }).catch(() => null);
            if (latestState?.status === RESOURCE_STATUSES.UNPUBLISHED) {
              return handlePostApprovalOnUnpublished({ nextAttempts, errorSummary });
            }
          }
        } catch (releaseErr) {
          logger.warn('Failed to release approval delivery claim lock', {
            resourceId: String(resourceId),
            message: formatErrorMessage(releaseErr),
          });
        }
      }

      return { delivered: false, status: 'pending_retry', error: errorSummary };
    }

    // Step 2: Persist completion separately only if still approved, so completion DB failures
    // never misclassify hooks and unpublish races trigger durable compensating vector cleanup.
    if (canAtomicClaim && resourceId) {
      try {
        const completedDoc = await ResourceModel.findOneAndUpdate(
          {
            _id: resourceId,
            universityId,
            status: RESOURCE_STATUSES.APPROVED,
            approvalDeliveryState: 'delivering',
            approvalDeliveringAt: claimAt,
          },
          {
            $set: {
              approvalDeliveryPending: false,
              approvalDeliveryState: 'completed',
              approvalDeliveredAt: new Date(),
              approvalDeliveryAttempts: nextAttempts,
              approvalDeliveryLastError: '',
            },
            $unset: { approvalDeliveringAt: 1 },
          },
          { new: true }
        );
        if (!completedDoc) {
          let latestState = null;
          if (typeof ResourceModel.findOne === 'function') {
            latestState = await ResourceModel.findOne({ _id: resourceId, universityId }).catch(
              () => null
            );
          }
          if (latestState?.status === RESOURCE_STATUSES.UNPUBLISHED) {
            return handlePostApprovalOnUnpublished({ nextAttempts });
          }
          if (latestState?.approvalDeliveryState === 'completed') {
            return { delivered: true, status: 'completed' };
          }
          logger.warn('Post-approval delivery lock superseded before completion persistence', {
            resourceId: String(resourceId),
          });
          return { delivered: false, status: 'lock_lost' };
        }
      } catch (persistErr) {
        const errorSummary = sanitizeErrorSummary(persistErr);
        logger.warn(
          'Downstream approval hook succeeded, but persisting completion failed; releasing lock cleanly',
          {
            resourceId: String(resourceId),
            message: errorSummary,
          }
        );
        try {
          const released = await ResourceModel.findOneAndUpdate(
            {
              _id: resourceId,
              universityId,
              status: RESOURCE_STATUSES.APPROVED,
              approvalDeliveryState: 'delivering',
              approvalDeliveringAt: claimAt,
            },
            {
              $set: {
                approvalDeliveryPending: true,
                approvalDeliveryState: 'pending',
                approvalDeliveryAttempts: nextAttempts,
              },
              $unset: { approvalDeliveringAt: 1 },
            },
            { new: true }
          );
          if (!released && typeof ResourceModel.findOne === 'function') {
            const latestState = await ResourceModel.findOne({
              _id: resourceId,
              universityId,
            }).catch(() => null);
            if (latestState?.status === RESOURCE_STATUSES.UNPUBLISHED) {
              return handlePostApprovalOnUnpublished({ nextAttempts });
            }
          }
        } catch (releaseErr) {
          logger.warn('Failed to release approval delivery lock after completion DB error', {
            resourceId: String(resourceId),
            message: formatErrorMessage(releaseErr),
          });
        }
        return { delivered: false, status: 'completion_persist_failed', error: errorSummary };
      }
    }

    return { delivered: true, status: 'completed' };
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
    registerActiveUpload,
    releaseActiveUpload,
    isUploadActive,

    /**
     * Phase 7 readiness contract: ensure `{ universityId: 1, fileHash: 1 }` partial unique index
     * exists before serving write traffic.
     */
    async ensureIndexesReady() {
      await ensureResourceIndexesReady(ResourceModel);
    },

    /**
     * Discard a staged GridFS upload when request validation fails before persistence,
     * after verifying no persisted Resource owns the GridFS file and ownership is not uncertain.
     */
    async discardStagedUpload(file) {
      if (!file?.gridFsId || file.ownedByResource || file.ownershipUncertain) {
        return { deleted: false, preserved: true };
      }
      if (file.deleted) {
        return { deleted: false, preserved: false };
      }
      if (deferredAmbiguousUploads.has(String(file.gridFsId))) {
        file.ownershipUncertain = true;
        return { deleted: false, preserved: true };
      }
      const ownership = await isGridFsFileOwned(file.gridFsId);
      if (!ownership.known || ownership.resource) {
        if (ownership.resource) {
          file.ownedByResource = true;
        } else {
          markOwnershipUncertain(file);
        }
        return { deleted: false, preserved: true };
      }
      const deleted = await cleanupUnownedUploadedFile(file);
      return { deleted, preserved: !deleted };
    },

    /**
     * Upload a file-backed resource or register an external video URL.
     * - LIB-01: Students create `pending` resources.
     * - LIB-02: Moderators and Admins create `approved` resources.
     * - LIB-04: Video resources use `externalUrl` only (no uploaded file).
     * - LIB-06: Duplicate SHA-256 `fileHash` within the same university is blocked.
     *
     * Handles ambiguous MongoDB write acknowledgment failures safely: never deletes a
     * GridFS binary if a persisted Resource exists or if an uncertain write may still commit.
     */
    async createResource({ payload, file, actor }) {
      const context = assertActorContext(actor);
      const activeClaim = registerActiveUpload(file?.gridFsId);

      try {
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
          ...(initialStatus === RESOURCE_STATUSES.APPROVED
            ? {
                approvalDeliveryPending: true,
                approvalDeliveryState: 'pending',
                approvalDeliveryAttempts: 0,
              }
            : {}),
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
            deferredAmbiguousUploads.delete(String(file.gridFsId));
          }
        } catch (err) {
          if (isValidationOrCastError(err)) {
            await cleanupUnownedUploadedFile(file);
            throw err;
          }

          if (isDuplicateKeyError(err)) {
            if (file?.gridFsId) {
              try {
                const persistedOwn = await ResourceModel.findOne({
                  universityId: context.universityId,
                  gridFsId: file.gridFsId,
                });
                if (
                  persistedOwn &&
                  String(persistedOwn.uploaderId) === context.userId &&
                  persistedOwn.fileHash === file.fileHash
                ) {
                  file.ownedByResource = true;
                  deferredAmbiguousUploads.delete(String(file.gridFsId));
                  if (persistedOwn.status === RESOURCE_STATUSES.APPROVED) {
                    await notifyApprovedSafely(persistedOwn, context);
                  }
                  return serializeResource(persistedOwn);
                }
                await cleanupUnownedUploadedFile(file);
              } catch {
                markOwnershipUncertain(file, {
                  universityId: context.universityId,
                  uploaderId: context.userId,
                });
              }
            }
            throw new AppError(
              'This file has already been uploaded in your university',
              HTTP_STATUS.BAD_REQUEST,
              'DUPLICATE_RESOURCE_FILE'
            );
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
                'Ambiguous Resource insert error and ownership verification failed; preserving GridFS binary for deferred reconciliation',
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
                deferredAmbiguousUploads.delete(String(file.gridFsId));
                if (verifiedPersisted.status === RESOURCE_STATUSES.APPROVED) {
                  await notifyApprovedSafely(verifiedPersisted, context);
                }
                return serializeResource(verifiedPersisted);
              }
            }

            // Never delete GridFS bytes when an insert error left commit status uncertain,
            // even if an immediate verification query returns null (a delayed write may still commit).
            markOwnershipUncertain(file, {
              universityId: context.universityId,
              uploaderId: context.userId,
            });
            if (verificationSucceeded && !verifiedPersisted) {
              logger.warn(
                'Ambiguous Resource insert returned no immediate record; preserving GridFS binary for deferred reconciliation',
                {
                  universityId: context.universityId,
                  uploaderId: context.userId,
                  gridFsId: String(file.gridFsId),
                  fileHash: file.fileHash,
                }
              );
            }
          }

          throw err;
        }

        if (created.status === RESOURCE_STATUSES.APPROVED) {
          await notifyApprovedSafely(created, context);
        }

        return serializeResource(created);
      } finally {
        releaseActiveUpload(file?.gridFsId, activeClaim);
      }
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
     * Atomically approve a pending resource (Module 4 boundary) and trigger durable downstream hooks.
     */
    async approveResourceForModeration({ resourceId, universityId, actor }) {
      validateModerationIds(resourceId, universityId);

      const approved = await ResourceModel.findOneAndUpdate(
        {
          _id: resourceId,
          universityId: String(universityId),
          status: RESOURCE_STATUSES.PENDING,
        },
        {
          $set: {
            status: RESOURCE_STATUSES.APPROVED,
            approvalDeliveryPending: true,
            approvalDeliveryState: 'pending',
            approvalDeliveryAttempts: 0,
          },
        },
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
        {
          $set: { status: RESOURCE_STATUSES.UNPUBLISHED, vectorCleanupPending: true },
          $inc: { vectorCleanupVersion: 1 },
        },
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

      // Cancel any dormant unclaimed approval delivery while preserving active 'delivering' locks
      // so concurrent workers finish or trigger compensating cleanup without silent vector resurrection.
      if (resource.approvalDeliveryState === 'pending') {
        const cancelled = await ResourceModel.findOneAndUpdate(
          {
            _id: resourceId,
            universityId: String(universityId),
            status: RESOURCE_STATUSES.UNPUBLISHED,
            approvalDeliveryState: 'pending',
          },
          {
            $set: {
              approvalDeliveryPending: false,
              approvalDeliveryState: 'not_applicable',
            },
          },
          { new: true }
        );
        if (cancelled) {
          resource = cancelled;
        }
      }

      const observedCleanupVersion = resource.vectorCleanupVersion ?? 0;
      const unpublishHook = hooks.onResourceUnpublished;
      const hookConfiguredAtCall = vectorCleanupHookConfigured;
      await unpublishHook({ resource, actor, reason });

      if (!hookConfiguredAtCall) {
        return {
          ...serializeResource(resource),
          vectorCleanupStatus: 'pending_hook',
        };
      }

      const staleCutoff = new Date(Date.now() - approvalDeliveryLockTtlMs);
      let finalized = await ResourceModel.findOneAndUpdate(
        {
          _id: resourceId,
          universityId: String(universityId),
          status: RESOURCE_STATUSES.UNPUBLISHED,
          vectorCleanupPending: true,
          vectorCleanupVersion: observedCleanupVersion,
          approvalDeliveryState: { $ne: 'delivering' },
        },
        { $set: { vectorCleanupPending: false } },
        { new: true }
      );

      if (!finalized) {
        finalized = await ResourceModel.findOneAndUpdate(
          {
            _id: resourceId,
            universityId: String(universityId),
            status: RESOURCE_STATUSES.UNPUBLISHED,
            vectorCleanupPending: true,
            vectorCleanupVersion: observedCleanupVersion,
            approvalDeliveryState: 'delivering',
            approvalDeliveringAt: { $lte: staleCutoff },
          },
          {
            $set: {
              vectorCleanupPending: false,
              approvalDeliveryPending: false,
              approvalDeliveryState: 'not_applicable',
            },
            $unset: { approvalDeliveringAt: 1 },
          },
          { new: true }
        );
      }

      if (finalized) {
        return {
          ...serializeResource(finalized),
          vectorCleanupStatus: 'completed',
        };
      }

      const latest = await ResourceModel.findOne({
        _id: resourceId,
        universityId: String(universityId),
      }).catch(() => null);
      if (latest && latest.vectorCleanupPending === false) {
        return {
          ...serializeResource(latest),
          vectorCleanupStatus: 'completed',
        };
      }

      return {
        ...serializeResource(latest || resource),
        vectorCleanupStatus: 'pending_cleanup',
      };
    },

    /**
     * Reconcile durable `deleting` tombstones, deferred ambiguous uploads, and aged unowned
     * GridFS uploads using cursor pagination (`_id > afterId`) without starving later orphans.
     * Intended to be invoked by a scheduled job in `backend/src/jobs/index.js`.
     */
    async reconcileLibraryStorage({
      graceWindowMs = DEFAULT_STAGED_GRACE_WINDOW_MS,
      limit = 50,
      maxOrphans = limit,
      maxCandidates,
      afterId,
    } = {}) {
      const batchLimit = Number.isInteger(limit) && limit > 0 ? Math.min(limit, 500) : 50;
      const effectiveMaxOrphans =
        Number.isInteger(maxOrphans) && maxOrphans >= 0 ? maxOrphans : batchLimit;
      const defaultMaxCandidates = Math.min(Math.max(batchLimit * 4, effectiveMaxOrphans), 2000);
      const effectiveMaxCandidates =
        Number.isInteger(maxCandidates) && maxCandidates >= 0
          ? Math.min(maxCandidates, 5000)
          : defaultMaxCandidates;
      let tombstonesCleared = 0;
      let orphansCleared = 0;
      let scannedCandidates = 0;
      let failedCandidates = 0;
      let scanCursor = afterId;
      let safeResumeCursor = afterId;
      let hasErroredInRun = false;
      let hasMore = false;

      const tombstones = await ResourceModel.find({
        status: RESOURCE_STATUSES.DELETING,
      })
        .sort({ updatedAt: 1 })
        .limit(batchLimit);

      for (const doc of tombstones) {
        try {
          if (doc.gridFsId && isUploadActive(doc.gridFsId)) {
            continue;
          }
          if (doc.gridFsId) {
            await storage.deleteFile(doc.gridFsId);
            deferredAmbiguousUploads.delete(String(doc.gridFsId));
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

      const clearedIds = new Set();
      let preservedUncertain = 0;

      for (const [key, entry] of deferredAmbiguousUploads.entries()) {
        if (isUploadActive(entry.gridFsId)) {
          continue;
        }
        try {
          const owner = await ResourceModel.findOne({ gridFsId: entry.gridFsId });
          if (owner) {
            deferredAmbiguousUploads.delete(key);
            clearedIds.add(key);
            continue;
          }

          // Ownership remains unknown: never treat elapsed time or a competing
          // unique-index winner (which could be rejected later, freeing `(universityId, fileHash)`)
          // as proof that the delayed write cannot commit. Preserve the binary indefinitely.
          preservedUncertain += 1;
          clearedIds.add(key);
        } catch (err) {
          preservedUncertain += 1;
          clearedIds.add(key);
          logger.warn('Skipping deferred ambiguous upload during reconciliation', {
            gridFsId: key,
            message: formatErrorMessage(err),
          });
        }
      }

      if (typeof storage.listUploadCandidatesOlderThan === 'function') {
        const cutoff = new Date(Date.now() - graceWindowMs);
        let lastPageIds = new Set();

        while (orphansCleared < effectiveMaxOrphans && scannedCandidates < effectiveMaxCandidates) {
          const remainingCandidateBudget = effectiveMaxCandidates - scannedCandidates;
          const pageLimit = Math.min(batchLimit, remainingCandidateBudget);
          const candidates = await storage.listUploadCandidatesOlderThan({
            olderThan: cutoff,
            afterId: scanCursor,
            limit: pageLimit,
          });

          if (!Array.isArray(candidates) || candidates.length === 0) {
            hasMore = hasErroredInRun;
            break;
          }

          const currentPageIds = new Set();
          // Guard against custom test mocks that ignore `afterId` pagination without retaining unbounded Sets.
          const unseenCandidates = candidates.filter((fileDoc) => {
            const idKey = String(fileDoc._id);
            const seen = lastPageIds.has(idKey) || currentPageIds.has(idKey);
            currentPageIds.add(idKey);
            return !seen;
          });
          lastPageIds = currentPageIds;
          if (unseenCandidates.length === 0) {
            hasMore = hasErroredInRun;
            break;
          }

          let brokeEarlyInBatch = false;
          for (let idx = 0; idx < unseenCandidates.length; idx += 1) {
            const fileDoc = unseenCandidates[idx];
            const fileKey = String(fileDoc._id);
            scannedCandidates += 1;
            scanCursor = fileDoc._id;

            if (clearedIds.has(fileKey)) {
              if (!hasErroredInRun) {
                safeResumeCursor = fileDoc._id;
              }
            } else if (isUploadActive(fileDoc._id)) {
              // Do not advance the resumable cursor past an active upload.
              hasErroredInRun = true;
            } else if (deferredAmbiguousUploads.has(fileKey)) {
              preservedUncertain += 1;
              if (!hasErroredInRun) {
                safeResumeCursor = fileDoc._id;
              }
            } else {
              try {
                const owner = await ResourceModel.findOne({ gridFsId: fileDoc._id });
                if (owner) {
                  deferredAmbiguousUploads.delete(fileKey);
                  if (!hasErroredInRun) {
                    safeResumeCursor = fileDoc._id;
                  }
                } else {
                  await storage.deleteFile(fileDoc._id);
                  deferredAmbiguousUploads.delete(fileKey);
                  orphansCleared += 1;
                  if (!hasErroredInRun) {
                    safeResumeCursor = fileDoc._id;
                  }
                }
              } catch (err) {
                // Never delete a GridFS file or advance the resumable cursor past a failed candidate.
                failedCandidates += 1;
                hasErroredInRun = true;
                logger.warn('Skipping GridFS candidate during reconciliation', {
                  gridFsId: fileKey,
                  message: formatErrorMessage(err),
                });
              }
            }

            if (
              orphansCleared >= effectiveMaxOrphans ||
              scannedCandidates >= effectiveMaxCandidates
            ) {
              brokeEarlyInBatch = idx < unseenCandidates.length - 1;
              break;
            }
          }

          if (
            orphansCleared >= effectiveMaxOrphans ||
            scannedCandidates >= effectiveMaxCandidates
          ) {
            hasMore = brokeEarlyInBatch || candidates.length >= pageLimit || hasErroredInRun;
            break;
          }

          if (candidates.length < pageLimit && !brokeEarlyInBatch) {
            hasMore = hasErroredInRun;
            break;
          }
        }
      }

      return {
        tombstonesCleared,
        orphansCleared,
        preservedUncertain,
        scannedCandidates,
        failedCandidates,
        nextCursor: hasMore ? (hasErroredInRun ? (safeResumeCursor ?? null) : scanCursor) : null,
      };
    },

    /**
     * Reconcile `approved` resources whose post-approval downstream hook (`onResourceApproved`)
     * is pending or has an expired `delivering` lock, preventing head-of-line blocking by active
     * unexpired locks and never repeating approval transitions.
     */
    async reconcilePendingApprovalDeliveries({ limit = 50, universityId } = {}) {
      if (!approvalHookConfigured) {
        return { processed: 0, succeeded: 0, failed: 0, skipped: 'HOOK_NOT_CONFIGURED' };
      }

      const batchLimit = Number.isInteger(limit) && limit > 0 ? Math.min(limit, 500) : 50;
      const staleCutoff = new Date(Date.now() - approvalDeliveryLockTtlMs);
      const filter = {
        status: RESOURCE_STATUSES.APPROVED,
        approvalDeliveryPending: true,
        $or: [
          { approvalDeliveryState: 'pending' },
          {
            approvalDeliveryState: 'delivering',
            approvalDeliveringAt: { $lte: staleCutoff },
          },
        ],
      };
      if (universityId) {
        if (!isValidObjectId(universityId)) {
          throw new AppError('Invalid university ID', HTTP_STATUS.BAD_REQUEST, 'VALIDATION_ERROR');
        }
        filter.universityId = String(universityId);
      }

      const pendingDocs = await ResourceModel.find(filter).sort({ updatedAt: 1 }).limit(batchLimit);
      let succeeded = 0;
      let failed = 0;

      for (const doc of pendingDocs) {
        const outcome = await notifyApprovedSafely(doc, undefined);
        if (outcome.delivered) {
          succeeded += 1;
        } else if (
          outcome.status === 'pending_retry' ||
          outcome.status === 'completion_persist_failed'
        ) {
          failed += 1;
        }
      }

      return { processed: pendingDocs.length, succeeded, failed };
    },

    /**
     * Idempotently retry downstream hook delivery for a single already-approved resource.
     */
    async retryApprovalDelivery({ resourceId, universityId, actor } = {}) {
      validateModerationIds(resourceId, universityId);

      const existing = await ResourceModel.findOne({
        _id: resourceId,
        universityId: String(universityId),
      });
      if (!existing || existing.status === RESOURCE_STATUSES.DELETING) {
        throw new AppError('Resource not found', HTTP_STATUS.NOT_FOUND, 'RESOURCE_NOT_FOUND');
      }
      if (existing.status !== RESOURCE_STATUSES.APPROVED) {
        throw new AppError(
          'Only approved resources can retry post-approval delivery',
          HTTP_STATUS.BAD_REQUEST,
          'INVALID_RESOURCE_STATUS'
        );
      }

      if (!existing.approvalDeliveryPending || existing.approvalDeliveryState === 'completed') {
        return {
          ...serializeResource(existing),
          approvalDeliveryStatus: 'completed',
        };
      }

      const outcome = await notifyApprovedSafely(existing, actor);
      const refreshed = await ResourceModel.findOne({
        _id: resourceId,
        universityId: String(universityId),
      });
      const currentState = refreshed || existing;

      let approvalDeliveryStatus = outcome.status;
      if (!approvalDeliveryStatus && outcome.skipped) {
        if (currentState.status !== RESOURCE_STATUSES.APPROVED) {
          approvalDeliveryStatus = 'superseded';
        } else if (
          currentState.approvalDeliveryState === 'completed' ||
          !currentState.approvalDeliveryPending
        ) {
          approvalDeliveryStatus = 'completed';
        } else if (currentState.approvalDeliveryState === 'pending') {
          approvalDeliveryStatus = 'pending_retry';
        } else {
          approvalDeliveryStatus = 'in_progress';
        }
      }

      return {
        ...serializeResource(currentState),
        approvalDeliveryStatus: approvalDeliveryStatus || 'pending_retry',
      };
    },

    /**
     * Reconcile `unpublished` resources whose vector cleanup is still pending.
     * Intended to be invoked by `backend/src/jobs/index.js` once Module 6 registers `onResourceUnpublished`.
     */
    async reconcilePendingVectorCleanups({ limit = 50 } = {}) {
      if (!vectorCleanupHookConfigured) {
        return { processed: 0, succeeded: 0, failed: 0, skipped: 'HOOK_NOT_CONFIGURED' };
      }

      const batchLimit = Number.isInteger(limit) && limit > 0 ? Math.min(limit, 500) : 50;
      const pendingDocs = await ResourceModel.find({
        status: RESOURCE_STATUSES.UNPUBLISHED,
        vectorCleanupPending: true,
      })
        .sort({ updatedAt: 1 })
        .limit(batchLimit);

      let succeeded = 0;
      let failed = 0;

      for (const doc of pendingDocs) {
        const unpublishHook = hooks.onResourceUnpublished;
        const hookConfiguredAtCall = vectorCleanupHookConfigured;
        if (!hookConfiguredAtCall) {
          break;
        }
        try {
          const observedCleanupVersion = doc.vectorCleanupVersion ?? 0;
          await unpublishHook({ resource: doc });
          const staleCutoff = new Date(Date.now() - approvalDeliveryLockTtlMs);
          let cleared = await ResourceModel.findOneAndUpdate(
            {
              _id: doc._id,
              universityId: String(doc.universityId),
              status: RESOURCE_STATUSES.UNPUBLISHED,
              vectorCleanupPending: true,
              vectorCleanupVersion: observedCleanupVersion,
              approvalDeliveryState: { $ne: 'delivering' },
            },
            {
              $set: {
                vectorCleanupPending: false,
                ...(doc.approvalDeliveryState === 'pending'
                  ? { approvalDeliveryPending: false, approvalDeliveryState: 'not_applicable' }
                  : {}),
              },
            },
            { new: true }
          );
          if (!cleared) {
            cleared = await ResourceModel.findOneAndUpdate(
              {
                _id: doc._id,
                universityId: String(doc.universityId),
                status: RESOURCE_STATUSES.UNPUBLISHED,
                vectorCleanupPending: true,
                vectorCleanupVersion: observedCleanupVersion,
                approvalDeliveryState: 'delivering',
                approvalDeliveringAt: { $lte: staleCutoff },
              },
              {
                $set: {
                  vectorCleanupPending: false,
                  approvalDeliveryPending: false,
                  approvalDeliveryState: 'not_applicable',
                },
                $unset: { approvalDeliveringAt: 1 },
              },
              { new: true }
            );
          }
          if (cleared) {
            succeeded += 1;
          }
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
