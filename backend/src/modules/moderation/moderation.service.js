import mongoose from 'mongoose';
import {
  ensureReportIndexesReady,
  Report,
  REPORT_CATEGORIES,
  REPORT_STATUSES,
  REPORT_TARGET_TYPES,
} from './report.model.js';
import { ActivityLog, ensureActivityLogIndexesReady } from './activityLog.model.js';
import {
  assertNoClientOwnershipFields,
  MAX_MODERATION_PAGE,
  moderationValidation,
} from './moderation.validation.js';
import { libraryService } from '../library/library.service.js';
import { ROLES } from '../../shared/constants/roles.js';
import { HTTP_STATUS } from '../../shared/constants/statusCodes.js';
import { AppError } from '../../shared/errors/AppError.js';
import { logger } from '../../shared/utils/logger.js';

const DEFAULT_RESOLVING_LOCK_TTL_MS = 60 * 1000;
const TARGET_TYPE_SET = new Set(REPORT_TARGET_TYPES);
const CATEGORY_SET = new Set(REPORT_CATEGORIES);
const REPORT_STATUS_SET = new Set(Object.values(REPORT_STATUSES));

const TARGET_ALLOWED_ACTIONS = Object.freeze({
  resource: new Set(['unpublish_resource']),
  suggestion: new Set(['hide_suggestion', 'edit_suggestion']),
  profile: new Set(['moderate_profile']),
});

function isValidObjectId(value) {
  return Boolean(value) && mongoose.Types.ObjectId.isValid(String(value));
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

function isDuplicateKeyError(err) {
  return Boolean(err && (err.code === 11000 || err.code === 11001));
}

function buildPaginationMeta({ page, limit, total }) {
  const rawTotalPages = total === 0 ? 0 : Math.ceil(total / limit);
  const totalPages = Math.min(rawTotalPages, MAX_MODERATION_PAGE);

  return {
    page,
    limit,
    total,
    totalPages,
    hasMore: page < totalPages,
  };
}

function parseOptionalModerationReason(payload) {
  const parsed = moderationValidation.resourceAction.shape.body.safeParse(payload || {});
  if (!parsed.success) {
    const details = parsed.error.errors.map((issue) => `${issue.path.join('.')}: ${issue.message}`);
    throw new AppError(details.join(', '), HTTP_STATUS.BAD_REQUEST, 'VALIDATION_ERROR');
  }
  return parsed.data.reason;
}

function parseResolvePayload(payload) {
  assertNoClientOwnershipFields(payload);
  const parsed = moderationValidation.resolveReport.shape.body.safeParse(payload || {});
  if (!parsed.success) {
    const details = parsed.error.errors.map((issue) => `${issue.path.join('.')}: ${issue.message}`);
    throw new AppError(details.join(', '), HTTP_STATUS.BAD_REQUEST, 'VALIDATION_ERROR');
  }
  return parsed.data;
}

function normalizePaginationQuery(query = {}) {
  const rawPage = query.page === undefined ? 1 : Number(query.page);
  const rawLimit = query.limit === undefined ? 20 : Number(query.limit);
  if (
    !Number.isInteger(rawPage) ||
    rawPage < 1 ||
    rawPage > MAX_MODERATION_PAGE ||
    !Number.isInteger(rawLimit) ||
    rawLimit < 1 ||
    rawLimit > 100
  ) {
    throw new AppError(
      'Invalid pagination parameters',
      HTTP_STATUS.BAD_REQUEST,
      'VALIDATION_ERROR'
    );
  }
  return { page: rawPage, limit: rawLimit };
}

/**
 * Serialize a Report record for service/API consumers.
 * Omits internal concurrency lock metadata.
 */
export function serializeReport(doc) {
  const plain = typeof doc?.toObject === 'function' ? doc.toObject() : { ...doc };
  const result = {
    id: String(plain._id || plain.id),
    universityId: String(plain.universityId),
    reporterId: String(plain.reporterId),
    targetType: plain.targetType,
    targetId: String(plain.targetId),
    category: plain.category || 'other',
    reason: plain.reason,
    status: plain.status,
    createdAt: toIsoString(plain.createdAt),
    updatedAt: toIsoString(plain.updatedAt),
  };

  if (plain.resolvedBy) {
    result.resolvedBy = String(plain.resolvedBy);
  }
  if (plain.resolvedAt) {
    result.resolvedAt = toIsoString(plain.resolvedAt);
  }
  if (plain.resolutionAction) {
    result.resolutionAction = plain.resolutionAction;
  }
  if (plain.resolutionNote) {
    result.resolutionNote = plain.resolutionNote;
  }

  return result;
}

/**
 * Serialize an immutable ActivityLog record.
 */
export function serializeActivityLog(doc) {
  const plain = typeof doc?.toObject === 'function' ? doc.toObject() : { ...doc };
  const result = {
    id: String(plain._id || plain.id),
    universityId: String(plain.universityId),
    actorId: String(plain.actorId),
    actorRole: plain.actorRole,
    action: plain.action,
    targetType: plain.targetType,
    targetId: String(plain.targetId),
    reason: plain.reason || '',
    metadata: plain.metadata || {},
    createdAt: toIsoString(plain.createdAt),
  };

  if (plain.reportId) {
    result.reportId = String(plain.reportId);
  }

  return result;
}

/**
 * Enforce fail-closed Moderator identity, email verification, role (`moderator` only),
 * and university scope context. Never falls back to client-supplied values.
 */
export function assertModeratorContext(actor) {
  if (!actor || !isValidObjectId(actor.userId) || !isValidObjectId(actor.universityId)) {
    throw new AppError(
      'Authenticated moderator and university context are required',
      HTTP_STATUS.UNAUTHORIZED,
      'AUTHENTICATION_REQUIRED'
    );
  }

  if (actor.emailVerified === false) {
    throw new AppError(
      'Email verification is required for moderation actions',
      HTTP_STATUS.FORBIDDEN,
      'EMAIL_NOT_VERIFIED'
    );
  }

  if (actor.role !== ROLES.MODERATOR) {
    throw new AppError(
      'Moderator permissions are required for this action',
      HTTP_STATUS.FORBIDDEN,
      'FORBIDDEN'
    );
  }

  return {
    userId: String(actor.userId),
    universityId: String(actor.universityId),
    role: ROLES.MODERATOR,
  };
}

function assertReportActorContext(actor) {
  if (!actor || !isValidObjectId(actor.userId) || !isValidObjectId(actor.universityId)) {
    throw new AppError(
      'Authenticated user and university context are required',
      HTTP_STATUS.UNAUTHORIZED,
      'AUTHENTICATION_REQUIRED'
    );
  }

  if (actor.emailVerified === false) {
    throw new AppError(
      'Email verification is required to submit reports',
      HTTP_STATUS.FORBIDDEN,
      'EMAIL_NOT_VERIFIED'
    );
  }

  if (!Object.values(ROLES).includes(actor.role)) {
    throw new AppError('Invalid user role', HTTP_STATUS.FORBIDDEN, 'FORBIDDEN');
  }

  return {
    userId: String(actor.userId),
    universityId: String(actor.universityId),
    role: actor.role,
  };
}

function getAvailableLibraryMethod(getLibraryService, methodName) {
  const libSvc = getLibraryService();
  if (!libSvc || typeof libSvc[methodName] !== 'function') {
    throw new AppError(
      'Library integration is currently unavailable',
      503,
      'INTEGRATION_NOT_READY'
    );
  }
  return libSvc[methodName].bind(libSvc);
}

function buildDefaultHooks(hooksRef, getLibraryService) {
  return {
    async listPendingResources({ universityId, page, limit }) {
      const fn = getAvailableLibraryMethod(getLibraryService, 'listPendingResourcesForModeration');
      return fn({ universityId, page, limit });
    },

    async approveResource({ resourceId, universityId, actor }) {
      const fn = getAvailableLibraryMethod(getLibraryService, 'approveResourceForModeration');
      return fn({ resourceId, universityId, actor });
    },

    async rejectResource({ resourceId, universityId }) {
      const fn = getAvailableLibraryMethod(getLibraryService, 'rejectResourceForModeration');
      return fn({ resourceId, universityId });
    },

    async unpublishResource({ resourceId, universityId, actor, reason }) {
      const fn = getAvailableLibraryMethod(getLibraryService, 'unpublishResourceForModeration');
      return fn({
        resourceId,
        universityId,
        actor,
        reason,
      });
    },

    /**
     * Target verification contract for cross-module reports:
     * `({ targetType, targetId, universityId, reporterId }) => Promise<object|boolean>`
     * Fails closed with `503 INTEGRATION_NOT_READY` for unconfigured BuildLab/Auth modules.
     */
    async verifyReportTarget({ targetType, targetId, universityId, reporterId }) {
      if (targetType === 'resource') {
        const getResourceById = getAvailableLibraryMethod(getLibraryService, 'getResourceById');
        return getResourceById({
          resourceId: targetId,
          actor: {
            userId: reporterId,
            universityId,
            role: ROLES.STUDENT,
            emailVerified: true,
          },
        });
      }

      if (targetType === 'suggestion' && typeof hooksRef.verifySuggestion === 'function') {
        return hooksRef.verifySuggestion({ targetId, universityId, reporterId });
      }

      if (targetType === 'profile' && typeof hooksRef.verifyProfile === 'function') {
        return hooksRef.verifyProfile({ targetId, universityId, reporterId });
      }

      throw new AppError(
        `Moderation target verification for "${targetType}" is not integrated yet`,
        503,
        'INTEGRATION_NOT_READY'
      );
    },

    /**
     * Cross-module target action dispatcher used during `resolveReport` (`action_taken`).
     * Supports BuildLab (`hide_suggestion`, `edit_suggestion`), Auth (`moderate_profile`),
     * and optional Request removal (`moderateRequest`) via injectable hooks.
     */
    async executeTargetAction({
      targetType,
      targetId,
      action,
      universityId,
      actor,
      reason,
      edits,
    }) {
      if (targetType === 'suggestion' && typeof hooksRef.moderateSuggestion === 'function') {
        return hooksRef.moderateSuggestion({
          suggestionId: targetId,
          action,
          universityId,
          actor,
          reason,
          edits,
        });
      }

      if (targetType === 'profile' && typeof hooksRef.moderateProfile === 'function') {
        return hooksRef.moderateProfile({
          userId: targetId,
          action,
          universityId,
          actor,
          reason,
        });
      }

      throw new AppError(
        `Moderation action "${action}" for "${targetType}" is not integrated yet`,
        503,
        'INTEGRATION_NOT_READY'
      );
    },
  };
}

/**
 * Create the Moderation module service with injectable models and integration hooks.
 */
export function createModerationService(deps = {}) {
  const ReportModel = deps.Report || Report;
  const ActivityLogModel = deps.ActivityLog || ActivityLog;
  const resolvingLockTtlMs =
    Number.isFinite(deps.resolvingLockTtlMs) && deps.resolvingLockTtlMs > 0
      ? deps.resolvingLockTtlMs
      : DEFAULT_RESOLVING_LOCK_TTL_MS;

  const hasInitialLibraryService = Object.prototype.hasOwnProperty.call(deps, 'libraryService');
  let boundLibraryService = hasInitialLibraryService ? deps.libraryService : libraryService;
  let explicitLibraryBinding = hasInitialLibraryService;

  const hooks = {};
  Object.assign(
    hooks,
    buildDefaultHooks(hooks, () => boundLibraryService),
    deps.hooks || {}
  );

  /**
   * Register integration hooks for BuildLab (Module 7), Profile (Module 1),
   * Request Center (Module 5), Library (Module 3), or custom audit stores.
   */
  function registerHooks(customHooks = {}) {
    for (const [key, fn] of Object.entries(customHooks)) {
      if (typeof fn !== 'function') {
        throw new TypeError(`Moderation hook "${key}" must be a function`);
      }
    }
    Object.assign(hooks, customHooks);
  }

  /**
   * Record an accountability entry (`MOD-03`). Failures are logged as warnings
   * and never revert or hide completed moderation actions.
   */
  async function recordAuditSafely(entry) {
    try {
      if (typeof hooks.recordAudit === 'function') {
        await hooks.recordAudit(entry);
        return;
      }
      if (!ActivityLogModel || typeof ActivityLogModel.create !== 'function') {
        return;
      }
      await ActivityLogModel.create(entry);
    } catch (err) {
      logger.warn('Failed to record moderation activity log', {
        universityId: entry.universityId,
        actorId: entry.actorId,
        action: entry.action,
        targetType: entry.targetType,
        targetId: entry.targetId,
        reportId: entry.reportId,
        message: formatErrorMessage(err),
      });
    }
  }

  async function releaseResolvingClaim({ reportId, universityId, lockTimestamp }) {
    try {
      await ReportModel.findOneAndUpdate(
        {
          _id: reportId,
          universityId,
          status: REPORT_STATUSES.RESOLVING,
          resolvingAt: lockTimestamp,
        },
        {
          $set: { status: REPORT_STATUSES.OPEN },
          $unset: { resolvingBy: 1, resolvingAt: 1 },
        },
        { new: true }
      );
    } catch (releaseErr) {
      logger.warn('Failed to release report resolving claim after action error', {
        reportId: String(reportId),
        universityId,
        message: formatErrorMessage(releaseErr),
      });
    }
  }

  return {
    assertModeratorContext,
    registerHooks,

    hasExplicitLibraryService() {
      return explicitLibraryBinding;
    },

    getLibraryService() {
      return boundLibraryService;
    },

    bindLibraryService(nextLibraryService) {
      if (explicitLibraryBinding && boundLibraryService !== nextLibraryService) {
        throw new Error(
          'ModerationService is already bound to a different LibraryService instance'
        );
      }
      boundLibraryService = nextLibraryService;
      explicitLibraryBinding = true;
    },

    /**
     * Ensure `reports` and `activitylogs` indexes exist before serving requests.
     */
    async ensureIndexesReady() {
      await ensureReportIndexesReady(ReportModel);
      await ensureActivityLogIndexesReady(ActivityLogModel);
    },

    /**
     * List pending Library resources in the moderator's university (`MOD-02`).
     */
    async listPendingResources({ query = {}, actor } = {}) {
      const context = assertModeratorContext(actor);
      assertNoClientOwnershipFields(query);
      const { page, limit } = normalizePaginationQuery(query);

      return hooks.listPendingResources({
        universityId: context.universityId,
        page,
        limit,
      });
    },

    /**
     * Approve a pending Library resource within the moderator's university.
     */
    async approveResource({ resourceId, payload = {}, actor } = {}) {
      const context = assertModeratorContext(actor);
      assertNoClientOwnershipFields(payload);
      if (!isValidObjectId(resourceId)) {
        throw new AppError('Invalid resource ID', HTTP_STATUS.BAD_REQUEST, 'VALIDATION_ERROR');
      }
      const reason = parseOptionalModerationReason(payload);

      const approved = await hooks.approveResource({
        resourceId: String(resourceId),
        universityId: context.universityId,
        actor: context,
      });

      await recordAuditSafely({
        universityId: context.universityId,
        actorId: context.userId,
        actorRole: context.role,
        action: 'approve_resource',
        targetType: 'resource',
        targetId: String(resourceId),
        reason: reason || '',
        metadata: { status: approved?.status },
      });

      return approved;
    },

    /**
     * Reject a pending Library resource within the moderator's university.
     * Delegates atomic tombstone + GridFS deletion to Library without duplicating cleanup logic.
     */
    async rejectResource({ resourceId, payload = {}, actor } = {}) {
      const context = assertModeratorContext(actor);
      assertNoClientOwnershipFields(payload);
      if (!isValidObjectId(resourceId)) {
        throw new AppError('Invalid resource ID', HTTP_STATUS.BAD_REQUEST, 'VALIDATION_ERROR');
      }
      const reason = parseOptionalModerationReason(payload);

      const result = await hooks.rejectResource({
        resourceId: String(resourceId),
        universityId: context.universityId,
      });

      await recordAuditSafely({
        universityId: context.universityId,
        actorId: context.userId,
        actorRole: context.role,
        action: 'reject_resource',
        targetType: 'resource',
        targetId: String(resourceId),
        reason: reason || '',
        metadata: { deleted: Boolean(result?.deleted) },
      });

      return result;
    },

    /**
     * Unpublish an approved Library resource within the moderator's university (`LIB-07`).
     * Preserves `vectorCleanupStatus` returned by Library.
     */
    async unpublishResource({ resourceId, payload = {}, actor } = {}) {
      const context = assertModeratorContext(actor);
      assertNoClientOwnershipFields(payload);
      if (!isValidObjectId(resourceId)) {
        throw new AppError('Invalid resource ID', HTTP_STATUS.BAD_REQUEST, 'VALIDATION_ERROR');
      }
      const reason = parseOptionalModerationReason(payload);

      const result = await hooks.unpublishResource({
        resourceId: String(resourceId),
        universityId: context.universityId,
        actor: context,
        reason,
      });

      await recordAuditSafely({
        universityId: context.universityId,
        actorId: context.userId,
        actorRole: context.role,
        action: 'unpublish_resource',
        targetType: 'resource',
        targetId: String(resourceId),
        reason: reason || '',
        metadata: {
          status: result?.status,
          vectorCleanupStatus: result?.vectorCleanupStatus,
        },
      });

      return result;
    },

    /**
     * Create a university-scoped content report.
     * Matches Library's `hooks.reportResource` contract (`{ universityId, reporterId, targetType, targetId, reason, category }`)
     * and also verifies authenticated `actor` context when invoked directly by Moderation/BuildLab endpoints.
     */
    async createReport({
      universityId,
      reporterId,
      targetType,
      targetId,
      reason,
      category = 'other',
      actor,
    } = {}) {
      let scopedUniversityId;
      let scopedReporterId;

      if (actor !== undefined) {
        const verifiedActor = assertReportActorContext(actor);
        if (
          (universityId !== undefined && String(universityId) !== verifiedActor.universityId) ||
          (reporterId !== undefined && String(reporterId) !== verifiedActor.userId)
        ) {
          throw new AppError(
            'Client-supplied reporter or university identity does not match authenticated user',
            HTTP_STATUS.FORBIDDEN,
            'FORBIDDEN'
          );
        }
        scopedUniversityId = verifiedActor.universityId;
        scopedReporterId = verifiedActor.userId;
      } else {
        if (!isValidObjectId(universityId) || !isValidObjectId(reporterId)) {
          throw new AppError(
            'Valid universityId and reporterId are required',
            HTTP_STATUS.BAD_REQUEST,
            'VALIDATION_ERROR'
          );
        }
        scopedUniversityId = String(universityId);
        scopedReporterId = String(reporterId);
      }

      if (!TARGET_TYPE_SET.has(targetType)) {
        throw new AppError(
          'Invalid report targetType',
          HTTP_STATUS.BAD_REQUEST,
          'VALIDATION_ERROR'
        );
      }

      if (!isValidObjectId(targetId)) {
        throw new AppError('Invalid target ID', HTTP_STATUS.BAD_REQUEST, 'VALIDATION_ERROR');
      }

      if (!CATEGORY_SET.has(category)) {
        throw new AppError('Invalid report category', HTTP_STATUS.BAD_REQUEST, 'VALIDATION_ERROR');
      }

      const trimmedReason = typeof reason === 'string' ? reason.trim() : '';
      if (trimmedReason.length < 5 || trimmedReason.length > 1000) {
        throw new AppError(
          'Report reason must be between 5 and 1000 characters',
          HTTP_STATUS.BAD_REQUEST,
          'VALIDATION_ERROR'
        );
      }

      const targetCheck = await hooks.verifyReportTarget({
        targetType,
        targetId: String(targetId),
        universityId: scopedUniversityId,
        reporterId: scopedReporterId,
      });

      if (
        !targetCheck ||
        targetCheck.exists === false ||
        (targetCheck.universityId !== undefined &&
          String(targetCheck.universityId) !== scopedUniversityId)
      ) {
        throw new AppError(
          'Report target not found in your university',
          HTTP_STATUS.NOT_FOUND,
          'REPORT_TARGET_NOT_FOUND'
        );
      }

      try {
        const created = await ReportModel.create({
          universityId: scopedUniversityId,
          reporterId: scopedReporterId,
          targetType,
          targetId: String(targetId),
          category,
          reason: trimmedReason,
          status: REPORT_STATUSES.OPEN,
        });

        return serializeReport(created);
      } catch (err) {
        if (isDuplicateKeyError(err)) {
          throw new AppError(
            'You already have an open report for this item',
            HTTP_STATUS.BAD_REQUEST,
            'DUPLICATE_OPEN_REPORT'
          );
        }
        throw err;
      }
    },

    /**
     * List reports within the moderator's university using query filters,
     * oldest-first ordering (`MOD-02`), and capped pagination.
     */
    async listReports({ query = {}, actor } = {}) {
      const context = assertModeratorContext(actor);
      assertNoClientOwnershipFields(query);
      const { page, limit } = normalizePaginationQuery(query);

      const filter = {
        universityId: context.universityId,
      };

      if (query.status !== undefined) {
        if (!REPORT_STATUS_SET.has(query.status)) {
          throw new AppError(
            'Invalid report status filter',
            HTTP_STATUS.BAD_REQUEST,
            'VALIDATION_ERROR'
          );
        }
        filter.status = query.status;
      }

      if (query.targetType !== undefined) {
        if (!TARGET_TYPE_SET.has(query.targetType)) {
          throw new AppError(
            'Invalid report targetType filter',
            HTTP_STATUS.BAD_REQUEST,
            'VALIDATION_ERROR'
          );
        }
        filter.targetType = query.targetType;
      }

      if (query.targetId !== undefined) {
        if (!isValidObjectId(query.targetId)) {
          throw new AppError(
            'Invalid targetId filter',
            HTTP_STATUS.BAD_REQUEST,
            'VALIDATION_ERROR'
          );
        }
        filter.targetId = String(query.targetId);
      }

      const skip = (page - 1) * limit;
      const [docs, total] = await Promise.all([
        ReportModel.find(filter).sort({ createdAt: 1, _id: 1 }).skip(skip).limit(limit),
        ReportModel.countDocuments(filter),
      ]);

      return {
        items: docs.map(serializeReport),
        pagination: buildPaginationMeta({ page, limit, total }),
      };
    },

    /**
     * Atomically resolve an open report within the moderator's university.
     * Supports `dismiss` and `action_taken` while ensuring only one moderator wins
     * and never marking a report resolved if its required moderation action fails.
     */
    async resolveReport({ reportId, payload = {}, actor } = {}) {
      const context = assertModeratorContext(actor);
      if (!isValidObjectId(reportId)) {
        throw new AppError('Invalid report ID', HTTP_STATUS.BAD_REQUEST, 'VALIDATION_ERROR');
      }

      const { outcome, action, note, edits } = parseResolvePayload(payload);
      const targetIdStr = String(reportId);

      if (outcome === 'dismiss') {
        const now = new Date();
        const staleCutoff = new Date(now.getTime() - resolvingLockTtlMs);
        const dismissed = await ReportModel.findOneAndUpdate(
          {
            _id: targetIdStr,
            universityId: context.universityId,
            $or: [
              { status: REPORT_STATUSES.OPEN },
              { status: REPORT_STATUSES.RESOLVING, resolvingAt: { $lte: staleCutoff } },
            ],
          },
          {
            $set: {
              status: REPORT_STATUSES.DISMISSED,
              resolvedBy: context.userId,
              resolvedAt: now,
              resolutionAction: 'none',
              resolutionNote: note || '',
            },
            $unset: { resolvingBy: 1, resolvingAt: 1 },
          },
          { new: true }
        );

        if (!dismissed) {
          const existing = await ReportModel.findOne({
            _id: targetIdStr,
            universityId: context.universityId,
          });
          if (!existing) {
            throw new AppError('Report not found', HTTP_STATUS.NOT_FOUND, 'REPORT_NOT_FOUND');
          }
          if (existing.status === REPORT_STATUSES.RESOLVING) {
            throw new AppError(
              'Report resolution is already in progress',
              HTTP_STATUS.BAD_REQUEST,
              'REPORT_RESOLUTION_IN_PROGRESS'
            );
          }
          throw new AppError(
            'Report has already been resolved',
            HTTP_STATUS.BAD_REQUEST,
            'REPORT_ALREADY_RESOLVED'
          );
        }

        const serialized = serializeReport(dismissed);
        await recordAuditSafely({
          universityId: context.universityId,
          actorId: context.userId,
          actorRole: context.role,
          action: 'dismiss_report',
          targetType: serialized.targetType,
          targetId: serialized.targetId,
          reportId: serialized.id,
          reason: note || '',
          metadata: { outcome: 'dismiss', resolutionAction: 'none' },
        });

        return serialized;
      }

      // outcome === 'action_taken': atomically claim exclusive `resolving` lock before target side effects.
      const lockTimestamp = new Date();
      const staleCutoff = new Date(lockTimestamp.getTime() - resolvingLockTtlMs);

      const claimed = await ReportModel.findOneAndUpdate(
        {
          _id: targetIdStr,
          universityId: context.universityId,
          $or: [
            { status: REPORT_STATUSES.OPEN },
            { status: REPORT_STATUSES.RESOLVING, resolvingAt: { $lte: staleCutoff } },
          ],
        },
        {
          $set: {
            status: REPORT_STATUSES.RESOLVING,
            resolvingBy: context.userId,
            resolvingAt: lockTimestamp,
          },
        },
        { new: true }
      );

      if (!claimed) {
        const existing = await ReportModel.findOne({
          _id: targetIdStr,
          universityId: context.universityId,
        });
        if (!existing) {
          throw new AppError('Report not found', HTTP_STATUS.NOT_FOUND, 'REPORT_NOT_FOUND');
        }
        if (existing.status === REPORT_STATUSES.RESOLVING) {
          throw new AppError(
            'Report resolution is already in progress',
            HTTP_STATUS.BAD_REQUEST,
            'REPORT_RESOLUTION_IN_PROGRESS'
          );
        }
        throw new AppError(
          'Report has already been resolved',
          HTTP_STATUS.BAD_REQUEST,
          'REPORT_ALREADY_RESOLVED'
        );
      }

      let actionResult;
      try {
        const allowedActions = TARGET_ALLOWED_ACTIONS[claimed.targetType];
        if (!allowedActions || !allowedActions.has(action)) {
          throw new AppError(
            `Resolution action "${action}" is not supported for target type "${claimed.targetType}"`,
            HTTP_STATUS.BAD_REQUEST,
            'INVALID_RESOLUTION_ACTION'
          );
        }

        const effectiveReason = note || claimed.reason;

        if (action === 'unpublish_resource') {
          actionResult = await hooks.unpublishResource({
            resourceId: String(claimed.targetId),
            universityId: context.universityId,
            actor: context,
            reason: effectiveReason,
          });
        } else {
          actionResult = await hooks.executeTargetAction({
            targetType: claimed.targetType,
            targetId: String(claimed.targetId),
            action,
            universityId: context.universityId,
            actor: context,
            reason: effectiveReason,
            edits,
          });
        }

        const finalized = await ReportModel.findOneAndUpdate(
          {
            _id: targetIdStr,
            universityId: context.universityId,
            status: REPORT_STATUSES.RESOLVING,
            resolvingAt: lockTimestamp,
          },
          {
            $set: {
              status: REPORT_STATUSES.RESOLVED,
              resolvedBy: context.userId,
              resolvedAt: new Date(),
              resolutionAction: action,
              resolutionNote: note || '',
            },
            $unset: { resolvingBy: 1, resolvingAt: 1 },
          },
          { new: true }
        );

        if (!finalized) {
          throw new AppError(
            'Failed to finalize report resolution state',
            HTTP_STATUS.INTERNAL_SERVER_ERROR,
            'REPORT_FINALIZATION_FAILED'
          );
        }

        const serialized = serializeReport(finalized);
        await recordAuditSafely({
          universityId: context.universityId,
          actorId: context.userId,
          actorRole: context.role,
          action: `resolve_report_${action}`,
          targetType: serialized.targetType,
          targetId: serialized.targetId,
          reportId: serialized.id,
          reason: note || '',
          metadata: {
            outcome: 'action_taken',
            resolutionAction: action,
            vectorCleanupStatus: actionResult?.vectorCleanupStatus,
          },
        });

        return {
          ...serialized,
          ...(actionResult !== undefined ? { targetResult: actionResult } : {}),
        };
      } catch (err) {
        await releaseResolvingClaim({
          reportId: targetIdStr,
          universityId: context.universityId,
          lockTimestamp,
        });
        throw err;
      }
    },

    /**
     * Query audit trail records within the moderator's university (`MOD-03`).
     */
    async listActivityLogs({ query = {}, actor } = {}) {
      const context = assertModeratorContext(actor);
      assertNoClientOwnershipFields(query);
      const { page, limit } = normalizePaginationQuery(query);

      const filter = { universityId: context.universityId };
      const skip = (page - 1) * limit;
      const [docs, total] = await Promise.all([
        ActivityLogModel.find(filter).sort({ createdAt: -1, _id: -1 }).skip(skip).limit(limit),
        ActivityLogModel.countDocuments(filter),
      ]);

      return {
        items: docs.map(serializeActivityLog),
        pagination: buildPaginationMeta({ page, limit, total }),
      };
    },
  };
}

export const moderationService = createModerationService();
