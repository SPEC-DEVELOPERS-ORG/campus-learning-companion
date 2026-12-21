import { University } from './university.model.js';
import { Department } from './department.model.js';
import { Course } from './course.model.js';
import { Curriculum } from './curriculum.model.js';
import { Term } from './term.model.js';
import { AppError } from '../../shared/errors/AppError.js';
import { HTTP_STATUS } from '../../shared/constants/statusCodes.js';
import { buildPaginationMeta } from '../../shared/utils/response.js';

function mapDuplicateError(err, code, message) {
  if (err && err.code === 11000) {
    return new AppError(message, HTTP_STATUS.CONFLICT, code);
  }
  return err;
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

function isUnknownTransactionCommitResult(err) {
  return hasMongoLabel(err, 'UnknownTransactionCommitResult');
}

function mapTermWriteError(
  err,
  duplicateCode,
  duplicateMessage,
  { directInsert = false } = {}
) {
  if (err instanceof AppError) {
    return err;
  }

  const duplicate = mapDuplicateError(err, duplicateCode, duplicateMessage);
  if (duplicate !== err) {
    return duplicate;
  }

  if (err && err.name === 'ValidationError') {
    const paths = Object.keys(err.errors || {});
    const dateRelated =
      paths.some((path) => path === 'startDate' || path === 'endDate') ||
      /startDate|endDate|earlier|valid date/i.test(err.message || '');
    if (dateRelated) {
      return new AppError(
        'startDate must be earlier than endDate',
        HTTP_STATUS.BAD_REQUEST,
        'INVALID_DATE_RANGE'
      );
    }
    return new AppError('Term validation failed', HTTP_STATUS.BAD_REQUEST, 'VALIDATION_ERROR');
  }

  if (err && err.name === 'CastError') {
    if (
      err.path === 'startDate' ||
      err.path === 'endDate' ||
      /startDate|endDate/.test(err.message || '')
    ) {
      return new AppError(
        'startDate must be earlier than endDate',
        HTTP_STATUS.BAD_REQUEST,
        'INVALID_DATE_RANGE'
      );
    }
    return new AppError('Invalid term data', HTTP_STATUS.BAD_REQUEST, 'VALIDATION_ERROR');
  }

  if (isTransactionUnsupportedError(err)) {
    return new AppError(
      'Term transactions are not supported by the configured database topology',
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
    if (directInsert) {
      return new AppError(
        'Database write outcome is unknown. Reconcile persisted terms before retrying.',
        503,
        'TERM_CREATE_OUTCOME_UNKNOWN'
      );
    }
    return new AppError(
      'Database operation could not be completed. Please retry.',
      503,
      'DATABASE_UNAVAILABLE'
    );
  }

  return err;
}

function assertValidTermDateRange(startDate, endDate) {
  const start = new Date(startDate);
  const end = new Date(endDate);
  if (
    Number.isNaN(start.getTime()) ||
    Number.isNaN(end.getTime()) ||
    start >= end
  ) {
    throw new AppError(
      'startDate must be earlier than endDate',
      HTTP_STATUS.BAD_REQUEST,
      'INVALID_DATE_RANGE'
    );
  }
}

function assertBooleanIsCurrent(payload) {
  if (
    payload &&
    payload.isCurrent !== undefined &&
    typeof payload.isCurrent !== 'boolean'
  ) {
    throw new AppError(
      'isCurrent must be a boolean',
      HTTP_STATUS.BAD_REQUEST,
      'VALIDATION_ERROR'
    );
  }
}

/**
 * Run a current-term mutation in a MongoDB transaction using the existing
 * Mongoose connection/model infrastructure. This requires a replica-set or
 * sharded-cluster deployment; standalone MongoDB cannot run multi-document
 * transactions.
 */
async function runInTransaction(TermModel, work) {
  const session = await TermModel.startSession();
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

function escapeRegex(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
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

async function paginateQuery(Model, filter, { page, limit, sortBy, order }, allowedSortFields) {
  const sortField = allowedSortFields.includes(sortBy) ? sortBy : 'createdAt';
  const sortDir = order === 'desc' ? -1 : 1;
  const skip = (page - 1) * limit;

  const [items, total] = await Promise.all([
    Model.find(filter).sort({ [sortField]: sortDir }).skip(skip).limit(limit),
    Model.countDocuments(filter),
  ]);

  return {
    items,
    meta: buildPaginationMeta(page, limit, total),
  };
}

function normalizeObjectId(value) {
  if (value === null || value === undefined) {
    return '';
  }
  const str = String(value).trim();
  return /^[a-fA-F0-9]{24}$/.test(str) ? str.toLowerCase() : str;
}

function assertSameUniversityId(id, universityId) {
  const normalizedId = normalizeObjectId(id);
  const normalizedScope = normalizeObjectId(universityId);
  if (!normalizedId || !normalizedScope || normalizedId !== normalizedScope) {
    throw new AppError('University not found', HTTP_STATUS.NOT_FOUND, 'UNIVERSITY_NOT_FOUND');
  }
  return normalizedId;
}

function hasCurrentTermUniqueIndex(indexes) {
  if (!Array.isArray(indexes)) {
    return false;
  }
  return indexes.some((index) => {
    if (!index || index.unique !== true || !index.key || !index.partialFilterExpression) {
      return false;
    }
    const keyFields = Object.keys(index.key);
    const filterFields = Object.keys(index.partialFilterExpression);
    return (
      keyFields.length === 2 &&
      index.key.universityId === 1 &&
      index.key.isCurrent === 1 &&
      filterFields.length === 1 &&
      index.partialFilterExpression.isCurrent === true
    );
  });
}

/**
 * Create the Academic Structure service with injectable Mongoose models.
 */
export function createAcademicService(deps = {}) {
  const models = {
    University: deps.University || University,
    Department: deps.Department || Department,
    Course: deps.Course || Course,
    Curriculum: deps.Curriculum || Curriculum,
    Term: deps.Term || Term,
  };
  let verifiedCurrentTermIndex = false;

  async function assertCurrentTermIndexReady() {
    if (verifiedCurrentTermIndex) {
      return;
    }
    const hasCollectionIndexes =
      models.Term?.collection && typeof models.Term.collection.indexes === 'function';
    if (!hasCollectionIndexes) {
      // In-memory unit test doubles without a MongoDB collection skip index inspection.
      return;
    }
    if (typeof models.Term.init === 'function') {
      try {
        await models.Term.init();
      } catch {
        throw new AppError(
          'Current-term uniqueness index build failed. Rebuild Term indexes before switching current terms.',
          503,
          'CURRENT_TERM_INDEX_NOT_READY'
        );
      }
    }
    let indexes;
    try {
      indexes = await models.Term.collection.indexes();
    } catch {
      throw new AppError(
        'Current-term uniqueness index could not be verified. Ensure database indexes are built before switching current terms.',
        503,
        'CURRENT_TERM_INDEX_NOT_READY'
      );
    }
    if (!hasCurrentTermUniqueIndex(indexes)) {
      throw new AppError(
        'Current-term uniqueness index is not active. Ensure Term indexes are built before switching current terms.',
        503,
        'CURRENT_TERM_INDEX_NOT_READY'
      );
    }
    verifiedCurrentTermIndex = true;
  }

  return {
    // --- Universities ---
    async listUniversities(query, universityId) {
      const filter = { _id: universityId };
      if (query.isActive !== undefined) {
        filter.isActive = query.isActive === 'true';
      }
      return paginateQuery(models.University, filter, query, ['name', 'emailDomain', 'createdAt']);
    },

    async createUniversity(payload) {
      try {
        return await models.University.create(payload);
      } catch (err) {
        throw mapDuplicateError(
          err,
          'DUPLICATE_EMAIL_DOMAIN',
          'A university with this email domain already exists'
        );
      }
    },

    async getUniversityById(id, universityId) {
      const targetId = assertSameUniversityId(id, universityId);
      const university = await models.University.findOne({ _id: targetId });
      if (!university) {
        throw new AppError('University not found', HTTP_STATUS.NOT_FOUND, 'UNIVERSITY_NOT_FOUND');
      }
      return university;
    },

    async updateUniversity(id, payload, universityId) {
      const targetId = assertSameUniversityId(id, universityId);
      const update = buildAllowedUpdate(payload, ['name', 'requestExpiryDays', 'isActive']);
      try {
        const updated = await models.University.findOneAndUpdate({ _id: targetId }, update, {
          new: true,
          runValidators: true,
        });
        if (!updated) {
          throw new AppError('University not found', HTTP_STATUS.NOT_FOUND, 'UNIVERSITY_NOT_FOUND');
        }
        return updated;
      } catch (err) {
        throw mapDuplicateError(
          err,
          'DUPLICATE_EMAIL_DOMAIN',
          'A university with this email domain already exists'
        );
      }
    },

    // --- Departments ---
    async listDepartments(query, universityId) {
      const filter = { universityId };
      if (query.search) {
        filter.name = { $regex: escapeRegex(query.search), $options: 'i' };
      }
      return paginateQuery(models.Department, filter, query, ['name', 'createdAt']);
    },

    async createDepartment(payload, universityId) {
      const normalizedName = payload.name.trim().toLowerCase();
      try {
        return await models.Department.create({
          ...payload,
          universityId,
          normalizedName,
        });
      } catch (err) {
        throw mapDuplicateError(
          err,
          'DUPLICATE_DEPARTMENT',
          'A department with this name already exists in this university'
        );
      }
    },

    async getDepartmentById(id, universityId) {
      const department = await models.Department.findOne({ _id: id, universityId });
      if (!department) {
        throw new AppError('Department not found', HTTP_STATUS.NOT_FOUND, 'DEPARTMENT_NOT_FOUND');
      }
      return department;
    },

    async updateDepartment(id, payload, universityId) {
      const update = buildAllowedUpdate(payload, ['name', 'description']);
      if (update.name !== undefined) {
        update.normalizedName = update.name.trim().toLowerCase();
      }
      try {
        const updated = await models.Department.findOneAndUpdate(
          { _id: id, universityId },
          update,
          { new: true, runValidators: true }
        );
        if (!updated) {
          throw new AppError('Department not found', HTTP_STATUS.NOT_FOUND, 'DEPARTMENT_NOT_FOUND');
        }
        return updated;
      } catch (err) {
        throw mapDuplicateError(
          err,
          'DUPLICATE_DEPARTMENT',
          'A department with this name already exists in this university'
        );
      }
    },

    // --- Courses (v2.1 DEC-01: university-scoped, unique (universityId, code)) ---
    async listCourses(query, universityId) {
      const filter = { universityId };
      if (query.search) {
        const pattern = { $regex: escapeRegex(query.search), $options: 'i' };
        filter.$or = [{ code: pattern }, { name: pattern }];
      }
      if (query.hasOutline === 'true') {
        filter.outline = { $ne: '' };
      } else if (query.hasOutline === 'false') {
        filter.outline = '';
      }
      return paginateQuery(models.Course, filter, query, ['code', 'name', 'createdAt']);
    },

    async createCourse(payload, universityId) {
      try {
        return await models.Course.create({
          ...payload,
          universityId,
        });
      } catch (err) {
        throw mapDuplicateError(
          err,
          'DUPLICATE_COURSE_CODE',
          'A course with this code already exists in this university'
        );
      }
    },

    async getCourseById(id, universityId) {
      const course = await models.Course.findOne({ _id: id, universityId });
      if (!course) {
        throw new AppError('Course not found', HTTP_STATUS.NOT_FOUND, 'COURSE_NOT_FOUND');
      }
      return course;
    },

    async updateCourse(id, payload, universityId) {
      const update = buildAllowedUpdate(payload, ['code', 'name', 'outline']);
      try {
        const updated = await models.Course.findOneAndUpdate(
          { _id: id, universityId },
          update,
          { new: true, runValidators: true }
        );
        if (!updated) {
          throw new AppError('Course not found', HTTP_STATUS.NOT_FOUND, 'COURSE_NOT_FOUND');
        }
        return updated;
      } catch (err) {
        throw mapDuplicateError(
          err,
          'DUPLICATE_COURSE_CODE',
          'A course with this code already exists in this university'
        );
      }
    },

    // --- Curriculums (v2.1 DEC-04) ---
    async listCurriculums(query, universityId) {
      const filter = { universityId };
      if (query.departmentId) filter.departmentId = query.departmentId;
      if (query.courseId) filter.courseId = query.courseId;
      if (query.academicYear !== undefined) filter.academicYear = query.academicYear;
      if (query.semester !== undefined) filter.semester = query.semester;

      return paginateQuery(models.Curriculum, filter, query, [
        'academicYear',
        'semester',
        'createdAt',
      ]);
    },

    async createCurriculum(payload, universityId) {
      const [department, course] = await Promise.all([
        models.Department.findOne({ _id: payload.departmentId, universityId }),
        models.Course.findOne({ _id: payload.courseId, universityId }),
      ]);

      if (!department) {
        throw new AppError(
          'Department not found in this university',
          HTTP_STATUS.NOT_FOUND,
          'DEPARTMENT_NOT_FOUND'
        );
      }
      if (!course) {
        throw new AppError(
          'Course not found in this university',
          HTTP_STATUS.NOT_FOUND,
          'COURSE_NOT_FOUND'
        );
      }

      try {
        return await models.Curriculum.create({
          ...payload,
          universityId,
        });
      } catch (err) {
        throw mapDuplicateError(
          err,
          'DUPLICATE_CURRICULUM_PLACEMENT',
          'This course is already placed in the specified department, year, and semester'
        );
      }
    },

    async getCurriculumById(id, universityId) {
      const curriculum = await models.Curriculum.findOne({ _id: id, universityId });
      if (!curriculum) {
        throw new AppError(
          'Curriculum placement not found',
          HTTP_STATUS.NOT_FOUND,
          'CURRICULUM_NOT_FOUND'
        );
      }
      return curriculum;
    },

    async updateCurriculum(id, payload, universityId) {
      const update = buildAllowedUpdate(payload, ['academicYear', 'semester']);

      try {
        const updated = await models.Curriculum.findOneAndUpdate(
          { _id: id, universityId },
          update,
          { new: true, runValidators: true }
        );
        if (!updated) {
          throw new AppError(
            'Curriculum placement not found',
            HTTP_STATUS.NOT_FOUND,
            'CURRICULUM_NOT_FOUND'
          );
        }
        return updated;
      } catch (err) {
        throw mapDuplicateError(
          err,
          'DUPLICATE_CURRICULUM_PLACEMENT',
          'This course is already placed in the specified department, year, and semester'
        );
      }
    },

    async deleteCurriculum(id, universityId) {
      const deleted = await models.Curriculum.findOneAndDelete({ _id: id, universityId });
      if (!deleted) {
        throw new AppError(
          'Curriculum placement not found',
          HTTP_STATUS.NOT_FOUND,
          'CURRICULUM_NOT_FOUND'
        );
      }
      return { deleted: true, id: String(deleted._id || id) };
    },

    // --- Terms ---
    async listTerms(query, universityId) {
      const filter = { universityId };
      if (query.isCurrent !== undefined) {
        filter.isCurrent = query.isCurrent === 'true';
      }
      return paginateQuery(models.Term, filter, query, ['startDate', 'endDate', 'createdAt']);
    },

    async createTerm(payload, universityId) {
      assertBooleanIsCurrent(payload);
      assertValidTermDateRange(payload.startDate, payload.endDate);

      const createRecord = async (session) => {
        const data = {
          ...payload,
          universityId,
        };
        if (session) {
          // Mongoose requires the array form when passing options to Model.create().
          const [created] = await models.Term.create([data], { session });
          return created;
        }
        return models.Term.create(data);
      };

      try {
        if (payload.isCurrent) {
          await assertCurrentTermIndexReady();
          // Demotion and creation must commit or abort together. This requires
          // a transaction-capable MongoDB deployment (replica set/sharded cluster).
          return await runInTransaction(models.Term, async (session) => {
            await models.Term.updateMany(
              { universityId, isCurrent: true },
              { $set: { isCurrent: false }, $inc: { __v: 1 } },
              { session }
            );
            return createRecord(session);
          });
        }

        return await createRecord(null);
      } catch (err) {
        throw mapTermWriteError(
          err,
          'CURRENT_TERM_CONFLICT',
          'Another term is already marked as current for this university',
          { directInsert: !payload.isCurrent }
        );
      }
    },

    async getTermById(id, universityId) {
      const term = await models.Term.findOne({ _id: id, universityId });
      if (!term) {
        throw new AppError('Term not found', HTTP_STATUS.NOT_FOUND, 'TERM_NOT_FOUND');
      }
      return term;
    },

    async updateTerm(id, payload, universityId) {
      assertBooleanIsCurrent(payload);
      const update = buildAllowedUpdate(payload, [
        'label',
        'startDate',
        'endDate',
        'isCurrent',
      ]);

      // Pin the first observed target state so a driver-level withTransaction
      // retry cannot adopt a newer version and silently overwrite a concurrent
      // edit; a retry after a concurrent change must still return 409.
      let observedTarget = null;

      const applyUpdate = async (session) => {
        const existing = session
          ? await models.Term.findOne({ _id: id, universityId }, null, { session })
          : await models.Term.findOne({ _id: id, universityId });

        if (!existing) {
          throw new AppError('Term not found', HTTP_STATUS.NOT_FOUND, 'TERM_NOT_FOUND');
        }

        if (!observedTarget) {
          observedTarget = {
            __v: existing.__v ?? 0,
            startDate: existing.startDate,
            endDate: existing.endDate,
          };
        }

        const nextStart = update.startDate !== undefined ? update.startDate : observedTarget.startDate;
        const nextEnd = update.endDate !== undefined ? update.endDate : observedTarget.endDate;
        assertValidTermDateRange(nextStart, nextEnd);

        if (update.isCurrent === true) {
          await models.Term.updateMany(
            { universityId, isCurrent: true, _id: { $ne: id } },
            { $set: { isCurrent: false }, $inc: { __v: 1 } },
            { session }
          );
        }

        const expectedVersion = observedTarget.__v;
        const options = { new: true, runValidators: true };
        if (session) {
          options.session = session;
        }
        const writeFilter = { _id: id, universityId, __v: expectedVersion };
        if (update.startDate !== undefined || update.endDate !== undefined) {
          writeFilter.startDate = observedTarget.startDate;
          writeFilter.endDate = observedTarget.endDate;
        }
        const updated = await models.Term.findOneAndUpdate(
          writeFilter,
          { $set: update, $inc: { __v: 1 } },
          options
        );

        if (!updated) {
          const stillExists = session
            ? await models.Term.findOne({ _id: id, universityId }, null, { session })
            : await models.Term.findOne({ _id: id, universityId });
          if (!stillExists) {
            throw new AppError('Term not found', HTTP_STATUS.NOT_FOUND, 'TERM_NOT_FOUND');
          }
          throw new AppError(
            'Term was modified concurrently. Please retry.',
            HTTP_STATUS.CONFLICT,
            'TERM_CONCURRENT_UPDATE'
          );
        }

        return updated;
      };

      try {
        if (update.isCurrent === true) {
          await assertCurrentTermIndexReady();
          // Current-term demotion and the target update must commit or abort together.
          return await runInTransaction(models.Term, (session) => applyUpdate(session));
        }

        return await applyUpdate(null);
      } catch (err) {
        throw mapTermWriteError(
          err,
          'CURRENT_TERM_CONFLICT',
          'Another term is already marked as current for this university'
        );
      }
    },
  };
}

export const academicService = createAcademicService();
