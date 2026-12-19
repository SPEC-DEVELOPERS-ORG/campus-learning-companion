import mongoose from 'mongoose';
import { Resource, RESOURCE_STATUSES } from './resource.model.js';
import { MAX_RESOURCE_PAGE } from './library.validation.js';
import { storageAdapter } from './storage.adapter.js';
import { academicService } from '../academic/academic.service.js';
import { ROLES } from '../../shared/constants/roles.js';
import { HTTP_STATUS } from '../../shared/constants/statusCodes.js';
import { AppError } from '../../shared/errors/AppError.js';
import { logger } from '../../shared/utils/logger.js';

const VALID_ROLES = new Set(Object.values(ROLES));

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

function buildDefaultHooks() {
  return {
    /**
     * Academic Structure contract:
     * Matches `academicService.getCourseById(id, universityId)` from Module 2.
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
     * Moderation reporting integration hook:
     * Contract: ({ universityId, reporterId, targetType, targetId, reason, category }) => Promise<Report>
     */
    async reportResource() {
      throw new AppError(
        'Moderation reporting integration is not yet wired',
        503,
        'INTEGRATION_NOT_READY'
      );
    },

    /**
     * Post-approval integration hook (AI indexing + Request Center fulfillment):
     * Contract: ({ resource, actor }) => Promise<void>
     */
    async onResourceApproved({ resource }) {
      logger.info('Library post-approval hook not configured yet; skipping downstream sync', {
        resourceId: String(resource._id || resource.id),
      });
    },

    /**
     * Unpublish integration hook (AI vector chunk deletion, LIB-07):
     * Must be idempotent so retries complete safely if downstream cleanup failed once.
     * Contract: ({ resource, actor, reason }) => Promise<void>
     */
    async onResourceUnpublished({ resource }) {
      logger.info('Library unpublish vector-cleanup hook not configured yet', {
        resourceId: String(resource._id || resource.id),
      });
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

  function registerHooks(customHooks = {}) {
    Object.assign(hooks, customHooks);
  }

  async function cleanupUploadedFile(file) {
    if (!file?.gridFsId) {
      return;
    }
    try {
      await storage.deleteFile(file.gridFsId);
    } catch (cleanupErr) {
      logger.warn('Failed to roll back uploaded GridFS file', {
        message: formatErrorMessage(cleanupErr),
      });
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

  return {
    registerHooks,

    /**
     * Discard a staged GridFS upload when request validation fails before persistence.
     */
    async discardStagedUpload(file) {
      await cleanupUploadedFile(file);
    },

    /**
     * Upload a file-backed resource or register an external video URL.
     * - LIB-01: Students create `pending` resources.
     * - LIB-02: Moderators and Admins create `approved` resources.
     * - LIB-04: Video resources use `externalUrl` only (no uploaded file).
     * - LIB-06: Duplicate SHA-256 `fileHash` within the same university is blocked.
     *
     * Once ResourceModel.create succeeds, the persisted Resource owns the GridFS file;
     * post-create hook failures must never delete the persisted binary.
     */
    async createResource({ payload, file, actor }) {
      const context = assertActorContext(actor);

      let created;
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

        try {
          created = await ResourceModel.create(docInput);
        } catch (err) {
          if (isDuplicateKeyError(err)) {
            throw new AppError(
              'This file has already been uploaded in your university',
              HTTP_STATUS.BAD_REQUEST,
              'DUPLICATE_RESOURCE_FILE'
            );
          }
          throw err;
        }
      } catch (err) {
        await cleanupUploadedFile(file);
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
     * Ordinary students only see approved resources.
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

      if (!resource) {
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

      if (!resource) {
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
    // Note: Authorization, audit trails (MOD-03), and moderation policy decisions live in Module 4.
    // Library exposes these module-boundary methods so external modules never import `Resource` or GridFS directly.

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
        if (!existing) {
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
     * Atomically claim and delete a pending resource before removing its GridFS binary.
     * Prevents concurrent approval/rejection races from deleting an approved file.
     */
    async rejectResourceForModeration({ resourceId, universityId }) {
      const claimed = await ResourceModel.findOneAndDelete({
        _id: resourceId,
        universityId: String(universityId),
        status: RESOURCE_STATUSES.PENDING,
      });

      if (!claimed) {
        const existing = await ResourceModel.findOne({
          _id: resourceId,
          universityId: String(universityId),
        });
        if (!existing) {
          throw new AppError('Resource not found', HTTP_STATUS.NOT_FOUND, 'RESOURCE_NOT_FOUND');
        }
        throw new AppError(
          'Only pending resources can be rejected',
          HTTP_STATUS.BAD_REQUEST,
          'INVALID_RESOURCE_STATUS'
        );
      }

      if (claimed.gridFsId) {
        await storage.deleteFile(claimed.gridFsId);
      }

      return { deleted: true, id: String(claimed._id) };
    },

    /**
     * Atomically unpublish an approved resource (LIB-07) and execute downstream vector cleanup
     * idempotently so retries after cleanup failures finish without republishing.
     */
    async unpublishResourceForModeration({ resourceId, universityId, actor, reason }) {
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
        if (!existing) {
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
          return serializeResource(existing);
        }
        resource = existing;
      }

      await hooks.onResourceUnpublished({ resource, actor, reason });

      const finalized = await ResourceModel.findOneAndUpdate(
        {
          _id: resourceId,
          universityId: String(universityId),
          status: RESOURCE_STATUSES.UNPUBLISHED,
        },
        { $set: { vectorCleanupPending: false } },
        { new: true }
      );

      return serializeResource(finalized || resource);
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
