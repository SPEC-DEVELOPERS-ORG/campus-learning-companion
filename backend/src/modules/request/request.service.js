import { Request } from './request.model.js';
import { RequestVote } from './requestVote.model.js';
import { createLibraryAdapter } from './library.adapter.js';
import { Course } from '../academic/course.model.js';
import { University } from '../academic/university.model.js';
import { AppError } from '../../shared/errors/AppError.js';
import { HTTP_STATUS } from '../../shared/constants/statusCodes.js';
import { ROLES } from '../../shared/constants/roles.js';
import { buildPaginationMeta } from '../../shared/utils/response.js';
import { logger } from '../../shared/utils/logger.js';

const DEFAULT_REQUEST_EXPIRY_DAYS = 90;
const MS_PER_DAY = 24 * 60 * 60 * 1000;
const ALLOWED_SORT_FIELDS = ['voteCount', 'createdAt'];
const MAX_REQUEST_PAGE = 1000;
const MAX_SIMILAR_QUERY_LENGTH = 200;
const REQUEST_READ_QUERY_MAX_TIME_MS = 5000;
const SIMILAR_RESULTS_LIMIT = 5;
const SIMILAR_REQUEST_STATUSES = ['open', 'fulfilled'];

function hasRequestVoteUniqueIndex(indexes) {
  if (!Array.isArray(indexes)) {
    return false;
  }
  return indexes.some((index) => {
    if (!index || index.unique !== true || !index.key || typeof index.key !== 'object') {
      return false;
    }
    const keyFields = Object.keys(index.key);
    return (
      keyFields.length === 2 &&
      index.key.requestId === 1 &&
      index.key.userId === 1 &&
      !index.partialFilterExpression &&
      !index.buildUUID
    );
  });
}

const TRANSACTION_UNSUPPORTED_CODE_NAMES = new Set([
  'TransactionNotSupported',
  'TransactionUnsupported',
  'OperationNotSupportedInTransaction',
]);

function hasMongoLabel(err, label) {
  if (!err) {
    return false;
  }
  if (typeof err.hasErrorLabel === 'function' && err.hasErrorLabel(label)) {
    return true;
  }
  return Array.isArray(err.errorLabels) && err.errorLabels.includes(label);
}

function isTransactionUnsupportedError(err) {
  if (!err) {
    return false;
  }
  const message = typeof err.message === 'string' ? err.message : '';
  const codeName = typeof err.codeName === 'string' ? err.codeName : '';
  if (TRANSACTION_UNSUPPORTED_CODE_NAMES.has(codeName)) {
    return true;
  }
  if (!/transaction/i.test(message) && !/transaction/i.test(codeName)) {
    return false;
  }
  return /(?:not supported|unsupported|only allowed on a replica set|replica set member|requires? a replica set|sharded cluster|mongos|does not support)/i.test(
    `${message} ${codeName}`
  );
}

function isTransientTransactionError(err) {
  if (!err) {
    return false;
  }
  return (
    hasMongoLabel(err, 'TransientTransactionError') ||
    err.code === 112 ||
    err.codeName === 'WriteConflict'
  );
}

function isUnknownTransactionCommitResult(err) {
  return hasMongoLabel(err, 'UnknownTransactionCommitResult');
}

function isMongoDatabaseError(err) {
  if (!err || typeof err !== 'object') {
    return false;
  }
  const name = err.name || err.constructor?.name || '';
  if (name.startsWith('Mongo') || name === 'MongooseServerSelectionError') {
    return true;
  }
  if (
    Array.isArray(err.errorLabels) &&
    err.errorLabels.includes('TransientTransactionError')
  ) {
    return true;
  }
  return (
    name === 'MongooseError' &&
    /buffering timed out|connection|disconnected|topology|server selection/i.test(
      err.message || ''
    )
  );
}

function isQueryTimeoutError(err) {
  if (!err || typeof err !== 'object') {
    return false;
  }
  return err.code === 50 || err.codeName === 'MaxTimeMSExpired';
}

function applyMaxTimeMS(query, maxTimeMS = REQUEST_READ_QUERY_MAX_TIME_MS) {
  return query && typeof query.maxTimeMS === 'function' ? query.maxTimeMS(maxTimeMS) : query;
}

function mapReadQueryError(err) {
  if (err instanceof AppError) {
    return err;
  }
  if (isQueryTimeoutError(err)) {
    return new AppError(
      'Request query timed out. Please narrow your filters or retry.',
      503,
      'QUERY_TIMEOUT'
    );
  }
  if (isMongoDatabaseError(err)) {
    return new AppError(
      'Database operation could not be completed. Please retry.',
      503,
      'DATABASE_UNAVAILABLE'
    );
  }
  return err;
}

function mapVoteTransactionError(err, duplicateCode, duplicateMessage) {
  if (err instanceof AppError) {
    return err;
  }

  if (err && err.code === 11000) {
    return new AppError(duplicateMessage, HTTP_STATUS.CONFLICT, duplicateCode);
  }

  if (err && err.name === 'CastError') {
    return new AppError('Invalid identifier format', HTTP_STATUS.BAD_REQUEST, 'VALIDATION_ERROR');
  }

  if (isTransactionUnsupportedError(err)) {
    return new AppError(
      'Request vote transactions are not supported by the configured database topology',
      503,
      'TRANSACTIONS_UNAVAILABLE'
    );
  }

  if (isUnknownTransactionCommitResult(err)) {
    return new AppError(
      'Transaction commit outcome is unknown. Reconcile persisted state before any further attempt.',
      503,
      'TRANSACTION_COMMIT_UNKNOWN'
    );
  }

  if (isTransientTransactionError(err)) {
    return new AppError(
      'Database transaction could not be completed due to concurrent activity. Please retry.',
      HTTP_STATUS.CONFLICT,
      'TRANSACTION_CONFLICT'
    );
  }

  if (isMongoDatabaseError(err)) {
    return new AppError(
      'Database operation could not be completed. Please retry.',
      503,
      'DATABASE_UNAVAILABLE'
    );
  }

  return err;
}

function buildAllowedUpdate(payload, allowedFields) {
  const suppliedFields = Object.keys(payload || {});
  if (suppliedFields.some((field) => !allowedFields.includes(field))) {
    throw new AppError(
      `Only ${allowedFields.join(', ')} can be updated`,
      HTTP_STATUS.BAD_REQUEST,
      'VALIDATION_ERROR'
    );
  }

  const update = {};
  for (const field of allowedFields) {
    if (payload[field] !== undefined) {
      update[field] = payload[field];
    }
  }

  if (Object.keys(update).length === 0) {
    throw new AppError(
      'At least one field must be provided for update',
      HTTP_STATUS.BAD_REQUEST,
      'VALIDATION_ERROR'
    );
  }

  return update;
}

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function mapWantedTypeToLibraryType(wantedType) {
  return wantedType === 'video_link' ? 'video' : wantedType;
}

function normalizeObjectId(value) {
  if (value === null || value === undefined) {
    return '';
  }
  const str = String(value).trim();
  return /^[a-fA-F0-9]{24}$/.test(str) ? str.toLowerCase() : str;
}

function isSameIdentifier(left, right) {
  const normalizedLeft = normalizeObjectId(left);
  const normalizedRight = normalizeObjectId(right);
  return Boolean(normalizedLeft && normalizedRight && normalizedLeft === normalizedRight);
}

function hasValidContextId(value) {
  if (value === null || value === undefined) {
    return false;
  }
  if (typeof value === 'string') {
    return value.trim().length > 0;
  }
  if (typeof value === 'object' && typeof value.toString === 'function') {
    const str = value.toString();
    return str !== '[object Object]' && str.trim().length > 0;
  }
  return false;
}

function assertUserContext(userContext) {
  if (!userContext || typeof userContext !== 'object' || !hasValidContextId(userContext.userId)) {
    throw new AppError('Authentication required', HTTP_STATUS.UNAUTHORIZED, 'UNAUTHENTICATED');
  }
  if (!hasValidContextId(userContext.universityId)) {
    throw new AppError(
      'University scope is required',
      HTTP_STATUS.FORBIDDEN,
      'UNIVERSITY_SCOPE_REQUIRED'
    );
  }
  return {
    userId: userContext.userId,
    universityId: userContext.universityId,
  };
}

function parsePaginationInt(value, defaultValue, fieldName, max = Infinity) {
  if (value === undefined) {
    return defaultValue;
  }
  const num = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  if (typeof num !== 'number' || !Number.isSafeInteger(num) || num < 1 || num > max) {
    const message =
      max === Infinity
        ? `${fieldName} must be a positive integer`
        : `${fieldName} must be an integer between 1 and ${max}`;
    throw new AppError(message, HTTP_STATUS.BAD_REQUEST, 'VALIDATION_ERROR');
  }
  return num;
}

/**
 * Run a multi-document vote mutation inside a Mongoose session transaction.
 * Requires a MongoDB replica-set or sharded-cluster deployment.
 */
async function runInTransaction(Model, work) {
  const session = await Model.startSession();
  try {
    let result;
    await session.withTransaction(async () => {
      result = await work(session);
    });
    return result;
  } finally {
    await session.endSession();
  }
}

/**
 * Create the Request Center service with injectable Mongoose models.
 */
export function createRequestService(deps = {}) {
  const models = {
    Request: deps.Request || Request,
    RequestVote: deps.RequestVote || RequestVote,
    Course: deps.Course || Course,
    University: deps.University || University,
  };
  const libraryAdapter =
    deps.libraryService !== undefined ? createLibraryAdapter(deps.libraryService) : null;
  const findApprovedResources =
    typeof deps.findApprovedResources === 'function'
      ? deps.findApprovedResources
      : libraryAdapter
        ? libraryAdapter.findApprovedResources
        : null;
  const findResourceById =
    typeof deps.findResourceById === 'function'
      ? deps.findResourceById
      : libraryAdapter
        ? libraryAdapter.findResourceById
        : null;
  const notifyFulfilled =
    typeof deps.notifyFulfilled === 'function' ? deps.notifyFulfilled : null;

  let verifiedRequestVoteIndex = false;
  let requestVoteIndexVerificationPromise = null;

  async function assertRequestVoteIndexReady() {
    if (verifiedRequestVoteIndex) {
      return;
    }

    if (!requestVoteIndexVerificationPromise) {
      requestVoteIndexVerificationPromise = (async () => {
        const hasCollectionIndexes =
          models.RequestVote?.collection &&
          typeof models.RequestVote.collection.indexes === 'function';
        if (!hasCollectionIndexes) {
          throw new AppError(
            'Request vote uniqueness index cannot be verified',
            503,
            'REQUEST_VOTE_INDEX_NOT_READY'
          );
        }

        let indexes;
        try {
          indexes = await models.RequestVote.collection.indexes();
        } catch {
          throw new AppError(
            'Request vote uniqueness index could not be verified. Ensure RequestVote indexes are built before voting.',
            503,
            'REQUEST_VOTE_INDEX_NOT_READY'
          );
        }

        if (!hasRequestVoteUniqueIndex(indexes)) {
          throw new AppError(
            'Request vote uniqueness index is not active. Ensure RequestVote indexes are built before voting.',
            503,
            'REQUEST_VOTE_INDEX_NOT_READY'
          );
        }

        verifiedRequestVoteIndex = true;
      })().finally(() => {
        requestVoteIndexVerificationPromise = null;
      });
    }

    return requestVoteIndexVerificationPromise;
  }

  return {
    async createRequest(payload, userContext) {
      const { userId: requesterId, universityId } = assertUserContext(userContext);
      const { courseId, title, description = '', wantedType } = payload;

      const course = await models.Course.findOne({ _id: courseId, universityId });
      if (!course) {
        throw new AppError('Course not found', HTTP_STATUS.NOT_FOUND, 'COURSE_NOT_FOUND');
      }

      const university = await models.University.findOne({ _id: universityId });
      if (!university) {
        throw new AppError('University not found', HTTP_STATUS.NOT_FOUND, 'UNIVERSITY_NOT_FOUND');
      }

      const nowMs = Date.now();
      const configuredExpiryDays = university.requestExpiryDays;
      let expiresAt = new Date(nowMs + DEFAULT_REQUEST_EXPIRY_DAYS * MS_PER_DAY);

      if (
        typeof configuredExpiryDays === 'number' &&
        Number.isInteger(configuredExpiryDays) &&
        configuredExpiryDays > 0
      ) {
        const candidateTimestamp = nowMs + configuredExpiryDays * MS_PER_DAY;
        const candidateDate = new Date(candidateTimestamp);
        if (Number.isFinite(candidateTimestamp) && !Number.isNaN(candidateDate.getTime())) {
          expiresAt = candidateDate;
        }
      }

      return models.Request.create({
        universityId,
        courseId,
        requesterId,
        title,
        description,
        wantedType,
        status: 'open',
        voteCount: 0,
        fulfilledResourceId: null,
        expiresAt,
        isRemoved: false,
      });
    },

    async listRequests(query = {}, universityId) {
      const safeQuery = query || {};
      const page = parsePaginationInt(safeQuery.page, 1, 'page', MAX_REQUEST_PAGE);
      const limit = parsePaginationInt(safeQuery.limit, 10, 'limit', 100);
      const sortField = ALLOWED_SORT_FIELDS.includes(safeQuery.sortBy)
        ? safeQuery.sortBy
        : 'voteCount';
      const sortDir = safeQuery.order === 'asc' ? 1 : -1;
      const skip = (page - 1) * limit;
      if (!Number.isSafeInteger(skip)) {
        throw new AppError(
          'Pagination offset exceeds safe integer bounds',
          HTTP_STATUS.BAD_REQUEST,
          'VALIDATION_ERROR'
        );
      }

      const filter = { universityId, isRemoved: false };
      if (safeQuery.courseId) {
        filter.courseId = safeQuery.courseId;
      }
      if (safeQuery.status) {
        filter.status = safeQuery.status;
      }
      if (safeQuery.wantedType) {
        filter.wantedType = safeQuery.wantedType;
      }

      try {
        const listQuery = applyMaxTimeMS(
          models.Request.find(filter).sort({ [sortField]: sortDir, _id: 1 }).skip(skip).limit(limit)
        );
        const countQuery = applyMaxTimeMS(models.Request.countDocuments(filter));
        const [items, total] = await Promise.all([listQuery, countQuery]);

        const meta = buildPaginationMeta(page, limit, total);
        return {
          items,
          meta: {
            ...meta,
            totalPages: Math.min(meta.totalPages, MAX_REQUEST_PAGE),
          },
        };
      } catch (err) {
        throw mapReadQueryError(err);
      }
    },

    async findSimilarRequests(query = {}, userContext) {
      const { userId, universityId } = assertUserContext(userContext);
      const safeQuery = query || {};
      const searchText = typeof safeQuery.q === 'string' ? safeQuery.q.trim() : '';
      if (!searchText) {
        throw new AppError('Search query q is required', HTTP_STATUS.BAD_REQUEST, 'VALIDATION_ERROR');
      }
      if (searchText.length > MAX_SIMILAR_QUERY_LENGTH) {
        throw new AppError(
          `Search query q must be ${MAX_SIMILAR_QUERY_LENGTH} characters or less`,
          HTTP_STATUS.BAD_REQUEST,
          'VALIDATION_ERROR'
        );
      }

      const searchRegex = new RegExp(escapeRegex(searchText), 'i');
      const filter = {
        universityId,
        isRemoved: false,
        status: { $in: SIMILAR_REQUEST_STATUSES },
        $or: [{ title: searchRegex }, { description: searchRegex }],
      };
      if (safeQuery.courseId) {
        filter.courseId = safeQuery.courseId;
      }
      if (safeQuery.wantedType) {
        filter.wantedType = safeQuery.wantedType;
      }

      try {
        const similarRequestsPromise = applyMaxTimeMS(
          models.Request.find(filter)
            .sort({ voteCount: -1, createdAt: -1 })
            .limit(SIMILAR_RESULTS_LIMIT)
        );

        // Library integration is optional until Module 3 exposes an approved-resource
        // search adapter; map Request `video_link` to Library `video` at this boundary.
        const existingResourcesPromise = findApprovedResources
          ? Promise.resolve(
              findApprovedResources({
                universityId,
                q: searchText,
                courseId: safeQuery.courseId,
                type: safeQuery.wantedType
                  ? mapWantedTypeToLibraryType(safeQuery.wantedType)
                  : undefined,
                limit: SIMILAR_RESULTS_LIMIT,
                sort: { createdAt: -1 },
                actor: {
                  userId: String(userId),
                  role: userContext?.role,
                  universityId: String(universityId),
                },
              })
            ).then((items) => (Array.isArray(items) ? items.slice(0, SIMILAR_RESULTS_LIMIT) : []))
          : Promise.resolve([]);

        const [similarRequests, existingResources] = await Promise.all([
          similarRequestsPromise,
          existingResourcesPromise,
        ]);

        return {
          similarRequests,
          existingResources,
        };
      } catch (err) {
        throw mapReadQueryError(err);
      }
    },

    async getRequestById(id, universityId) {
      const request = await models.Request.findOne({ _id: id, universityId, isRemoved: false });
      if (!request) {
        throw new AppError('Request not found', HTTP_STATUS.NOT_FOUND, 'REQUEST_NOT_FOUND');
      }
      return request;
    },

    async updateRequest(id, payload, userContext) {
      const { userId, universityId } = assertUserContext(userContext);
      const update = buildAllowedUpdate(payload, ['title', 'description']);

      const existing = await models.Request.findOne({ _id: id, universityId, isRemoved: false });
      if (!existing) {
        throw new AppError('Request not found', HTTP_STATUS.NOT_FOUND, 'REQUEST_NOT_FOUND');
      }

      if (!isSameIdentifier(existing.requesterId, userId)) {
        throw new AppError(
          'Only the original requester can update this request',
          HTTP_STATUS.FORBIDDEN,
          'FORBIDDEN'
        );
      }

      if (existing.status !== 'open') {
        throw new AppError(
          'Only open requests can be updated',
          HTTP_STATUS.CONFLICT,
          'REQUEST_NOT_EDITABLE'
        );
      }

      const updated = await models.Request.findOneAndUpdate(
        { _id: id, universityId, requesterId: userId, status: 'open', isRemoved: false },
        { $set: update },
        { new: true, runValidators: true }
      );

      if (!updated) {
        const latest = await models.Request.findOne({ _id: id, universityId, isRemoved: false });
        if (!latest) {
          throw new AppError('Request not found', HTTP_STATUS.NOT_FOUND, 'REQUEST_NOT_FOUND');
        }
        throw new AppError(
          'Only open requests can be updated',
          HTTP_STATUS.CONFLICT,
          'REQUEST_NOT_EDITABLE'
        );
      }

      return updated;
    },

    async voteRequest(id, userContext) {
      const { userId, universityId } = assertUserContext(userContext);
      await assertRequestVoteIndexReady();

      try {
        return await runInTransaction(models.Request, async (session) => {
          const existing = await models.Request.findOne(
            { _id: id, universityId, isRemoved: false },
            null,
            { session }
          );
          if (!existing) {
            throw new AppError('Request not found', HTTP_STATUS.NOT_FOUND, 'REQUEST_NOT_FOUND');
          }
          if (existing.status !== 'open') {
            throw new AppError(
              'Only open requests can receive votes',
              HTTP_STATUS.CONFLICT,
              'REQUEST_NOT_OPEN'
            );
          }

          await models.RequestVote.create([{ requestId: id, userId }], { session });

          const updated = await models.Request.findOneAndUpdate(
            { _id: id, universityId, status: 'open', isRemoved: false },
            { $inc: { voteCount: 1 } },
            { new: true, runValidators: true, session }
          );

          if (!updated) {
            const latest = await models.Request.findOne(
              { _id: id, universityId, isRemoved: false },
              null,
              { session }
            );
            if (!latest) {
              throw new AppError('Request not found', HTTP_STATUS.NOT_FOUND, 'REQUEST_NOT_FOUND');
            }
            throw new AppError(
              'Only open requests can receive votes',
              HTTP_STATUS.CONFLICT,
              'REQUEST_NOT_OPEN'
            );
          }

          return {
            requestId: String(updated._id || id),
            voteCount: updated.voteCount,
          };
        });
      } catch (err) {
        throw mapVoteTransactionError(
          err,
          'ALREADY_VOTED',
          'You have already voted for this request'
        );
      }
    },

    async unvoteRequest(id, userContext) {
      const { userId, universityId } = assertUserContext(userContext);

      try {
        return await runInTransaction(models.Request, async (session) => {
          const existing = await models.Request.findOne(
            { _id: id, universityId, isRemoved: false },
            null,
            { session }
          );
          if (!existing) {
            throw new AppError('Request not found', HTTP_STATUS.NOT_FOUND, 'REQUEST_NOT_FOUND');
          }
          if (existing.status !== 'open') {
            throw new AppError(
              'Only open requests can have votes removed',
              HTTP_STATUS.CONFLICT,
              'REQUEST_NOT_OPEN'
            );
          }

          const deletedVote = await models.RequestVote.findOneAndDelete(
            { requestId: id, userId },
            { session }
          );
          if (!deletedVote) {
            throw new AppError('Vote not found', HTTP_STATUS.NOT_FOUND, 'VOTE_NOT_FOUND');
          }

          const updated = await models.Request.findOneAndUpdate(
            { _id: id, universityId, status: 'open', isRemoved: false, voteCount: { $gte: 1 } },
            { $inc: { voteCount: -1 } },
            { new: true, runValidators: true, session }
          );

          if (!updated) {
            const latest = await models.Request.findOne(
              { _id: id, universityId, isRemoved: false },
              null,
              { session }
            );
            if (!latest) {
              throw new AppError('Request not found', HTTP_STATUS.NOT_FOUND, 'REQUEST_NOT_FOUND');
            }
            if (latest.status !== 'open') {
              throw new AppError(
                'Only open requests can have votes removed',
                HTTP_STATUS.CONFLICT,
                'REQUEST_NOT_OPEN'
              );
            }
            throw new AppError(
              'Request vote count could not be decremented consistently',
              HTTP_STATUS.CONFLICT,
              'TRANSACTION_CONFLICT'
            );
          }

          return {
            requestId: String(updated._id || id),
            voteCount: updated.voteCount,
          };
        });
      } catch (err) {
        throw mapVoteTransactionError(
          err,
          'TRANSACTION_CONFLICT',
          'Database transaction could not be completed due to concurrent activity. Please retry.'
        );
      }
    },

    async fulfillRequest(id, payload = {}, userContext) {
      const { userId, universityId } = assertUserContext(userContext);
      const role = userContext?.role;
      if (role !== ROLES.MODERATOR && role !== ROLES.ADMIN) {
        throw new AppError(
          'Only moderators and admins can fulfill requests',
          HTTP_STATUS.FORBIDDEN,
          'FORBIDDEN'
        );
      }

      const resourceId = payload?.resourceId;
      if (!hasValidContextId(resourceId)) {
        throw new AppError(
          'Valid resourceId is required',
          HTTP_STATUS.BAD_REQUEST,
          'VALIDATION_ERROR'
        );
      }

      if (!findResourceById) {
        throw new AppError(
          'Library resource verification service is unavailable',
          503,
          'SERVICE_UNAVAILABLE'
        );
      }

      const existing = await models.Request.findOne({ _id: id, universityId, isRemoved: false });
      if (!existing) {
        throw new AppError('Request not found', HTTP_STATUS.NOT_FOUND, 'REQUEST_NOT_FOUND');
      }

      if (existing.status === 'closed') {
        throw new AppError(
          'Closed requests cannot be fulfilled',
          HTTP_STATUS.CONFLICT,
          'REQUEST_ALREADY_CLOSED'
        );
      }

      if (existing.status === 'fulfilled') {
        if (isSameIdentifier(existing.fulfilledResourceId, resourceId)) {
          return {
            id: String(existing._id || id),
            status: 'fulfilled',
            fulfilledResourceId: String(existing.fulfilledResourceId),
          };
        }
        throw new AppError(
          'Request has already been fulfilled with another resource',
          HTTP_STATUS.CONFLICT,
          'REQUEST_ALREADY_FULFILLED'
        );
      }

      let resource;
      try {
        resource = await findResourceById({
          resourceId: String(resourceId),
          actor: {
            userId: String(userId),
            role,
            universityId: String(universityId),
          },
        });
      } catch (err) {
        if (err instanceof AppError) {
          throw err;
        }
        throw new AppError(
          'Library resource verification service is unavailable',
          503,
          'SERVICE_UNAVAILABLE'
        );
      }

      if (!resource || !isSameIdentifier(resource.universityId, universityId)) {
        throw new AppError('Resource not found', HTTP_STATUS.NOT_FOUND, 'RESOURCE_NOT_FOUND');
      }

      if (resource.status !== 'approved') {
        throw new AppError(
          'Only approved resources can fulfill a request',
          HTTP_STATUS.CONFLICT,
          'RESOURCE_NOT_APPROVED'
        );
      }

      if (!isSameIdentifier(resource.courseId, existing.courseId)) {
        throw new AppError(
          'Resource course does not match request course',
          HTTP_STATUS.BAD_REQUEST,
          'COURSE_MISMATCH'
        );
      }

      const updated = await models.Request.findOneAndUpdate(
        { _id: id, universityId, status: 'open', isRemoved: false },
        { $set: { status: 'fulfilled', fulfilledResourceId: resourceId } },
        { new: true, runValidators: true }
      );

      if (!updated) {
        const latest = await models.Request.findOne({ _id: id, universityId, isRemoved: false });
        if (!latest) {
          throw new AppError('Request not found', HTTP_STATUS.NOT_FOUND, 'REQUEST_NOT_FOUND');
        }
        if (latest.status === 'fulfilled') {
          if (isSameIdentifier(latest.fulfilledResourceId, resourceId)) {
            return {
              id: String(latest._id || id),
              status: 'fulfilled',
              fulfilledResourceId: String(latest.fulfilledResourceId),
            };
          }
          throw new AppError(
            'Request has already been fulfilled with another resource',
            HTTP_STATUS.CONFLICT,
            'REQUEST_ALREADY_FULFILLED'
          );
        }
        throw new AppError(
          'Closed requests cannot be fulfilled',
          HTTP_STATUS.CONFLICT,
          'REQUEST_ALREADY_CLOSED'
        );
      }

      const fulfilledResult = {
        id: String(updated._id || id),
        status: 'fulfilled',
        fulfilledResourceId: String(updated.fulfilledResourceId),
      };

      if (!notifyFulfilled) {
        logger.warn('Notification integration unavailable; skipping request_fulfilled notifications', {
          requestId: fulfilledResult.id,
        });
        return fulfilledResult;
      }

      try {
        const votes = await models.RequestVote.find({ requestId: id });
        const recipientMap = new Map();
        for (const candidate of [
          updated.requesterId,
          ...(Array.isArray(votes) ? votes.map((v) => v.userId) : []),
        ]) {
          const normalized = normalizeObjectId(candidate);
          if (normalized && !recipientMap.has(normalized)) {
            recipientMap.set(normalized, String(candidate));
          }
        }
        const recipientIds = Array.from(recipientMap.values());

        await notifyFulfilled({
          type: 'request_fulfilled',
          universityId: String(universityId),
          requestId: fulfilledResult.id,
          resourceId: fulfilledResult.fulfilledResourceId,
          requesterId: String(updated.requesterId),
          recipientIds,
        });
      } catch (notifyErr) {
        logger.error('Failed to deliver request_fulfilled notifications', {
          requestId: fulfilledResult.id,
          message: notifyErr?.message || 'Notification delivery failed',
        });
      }

      return fulfilledResult;
    },

    async expireRequests({ now = new Date(), universityId } = {}) {
      if (!(now instanceof Date) || Number.isNaN(now.getTime())) {
        throw new AppError(
          'now must be a valid Date instance',
          HTTP_STATUS.BAD_REQUEST,
          'VALIDATION_ERROR'
        );
      }

      const filter = {
        status: 'open',
        isRemoved: false,
        expiresAt: { $lte: now },
      };

      if (universityId !== undefined) {
        const normalizedUniversityId = normalizeObjectId(universityId);
        if (!/^[a-fA-F0-9]{24}$/.test(normalizedUniversityId)) {
          throw new AppError(
            'Invalid universityId format',
            HTTP_STATUS.BAD_REQUEST,
            'VALIDATION_ERROR'
          );
        }
        filter.universityId = normalizedUniversityId;
      }

      try {
        const result = await models.Request.updateMany(filter, {
          $set: { status: 'closed' },
        });
        return {
          closedCount: result?.modifiedCount ?? 0,
        };
      } catch (err) {
        if (err instanceof AppError) {
          throw err;
        }
        if (isMongoDatabaseError(err)) {
          throw new AppError(
            'Database operation could not be completed. Please retry.',
            503,
            'DATABASE_UNAVAILABLE'
          );
        }
        throw err;
      }
    },
  };
}

export const requestService = createRequestService();
