import { ProjectSuggestion } from './projectSuggestion.model.js';
import { Project, PROJECT_PROGRESS_STATES } from './project.model.js';
import { AppError } from '../../shared/errors/AppError.js';
import { HTTP_STATUS } from '../../shared/constants/statusCodes.js';
import { buildPaginationMeta } from '../../shared/utils/response.js';

const PROJECT_CREATE_ALLOWED_FIELDS = new Set(['suggestionId', 'progress', 'githubUrl']);
const PROJECT_UPDATE_ALLOWED_FIELDS = new Set(['progress', 'githubUrl']);
const SUGGESTION_SORT_FIELDS = ['createdAt', 'updatedAt'];
const PROJECT_SORT_FIELDS = ['createdAt', 'updatedAt', 'progress'];

function assertUniversityId(universityId) {
  if (!universityId) {
    throw new AppError(
      'University scope is required',
      HTTP_STATUS.FORBIDDEN,
      'UNIVERSITY_SCOPE_REQUIRED'
    );
  }
  return String(universityId);
}

function assertStudentContext(context = {}) {
  const { universityId, studentId } = context;
  if (!studentId) {
    throw new AppError('Authentication required', HTTP_STATUS.UNAUTHORIZED, 'UNAUTHENTICATED');
  }
  return {
    universityId: assertUniversityId(universityId),
    studentId: String(studentId),
  };
}

function pickAllowedFields(payload, allowedFields) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new AppError('Invalid request payload', HTTP_STATUS.BAD_REQUEST, 'VALIDATION_ERROR');
  }

  const picked = {};
  for (const key of Object.keys(payload)) {
    if (!allowedFields.has(key)) {
      throw new AppError(
        `Field "${key}" is not allowed`,
        HTTP_STATUS.BAD_REQUEST,
        'VALIDATION_ERROR'
      );
    }
    if (payload[key] !== undefined) {
      picked[key] = payload[key];
    }
  }

  return picked;
}

function mapWriteError(err, duplicateCode, duplicateMessage) {
  if (err instanceof AppError) {
    return err;
  }

  if (err && err.code === 11000) {
    return new AppError(duplicateMessage, HTTP_STATUS.CONFLICT, duplicateCode);
  }

  if (err && (err.name === 'ValidationError' || err.name === 'CastError')) {
    return new AppError(
      err.message || 'Invalid project data',
      HTTP_STATUS.BAD_REQUEST,
      'VALIDATION_ERROR'
    );
  }

  return err;
}

async function paginateQuery(Model, filter, query = {}, allowedSortFields, defaultSortField) {
  const page = query.page || 1;
  const limit = query.limit || 10;
  const sortField = allowedSortFields.includes(query.sortBy) ? query.sortBy : defaultSortField;
  const sortDir = query.order === 'asc' ? 1 : -1;
  const skip = (page - 1) * limit;

  const [items, total] = await Promise.all([
    Model.find(filter)
      .sort({ [sortField]: sortDir })
      .skip(skip)
      .limit(limit),
    Model.countDocuments(filter),
  ]);

  return {
    items,
    meta: buildPaginationMeta(page, limit, total),
  };
}

/**
 * Create the BuildLab service with injectable Mongoose models.
 *
 * Follows the repository's Hybrid Clean Architecture and Academic module DI pattern
 * so business rules and university isolation can be unit-tested without MongoDB.
 */
export function createBuildLabService(deps = {}) {
  const models = {
    ProjectSuggestion: deps.ProjectSuggestion || ProjectSuggestion,
    Project: deps.Project || Project,
  };

  return {
    /**
     * List visible (published, non-archived, non-hidden) project suggestions
     * strictly scoped to the caller's university.
     */
    async listSuggestions(query = {}, universityId) {
      const scopedUniversityId = assertUniversityId(universityId);
      const filter = {
        universityId: scopedUniversityId,
        isPublished: true,
        isArchived: false,
        isHidden: false,
      };

      if (query.courseId) {
        filter.courseId = query.courseId;
      }
      if (query.termId) {
        filter.termId = query.termId;
      }

      return paginateQuery(
        models.ProjectSuggestion,
        filter,
        query,
        SUGGESTION_SORT_FIELDS,
        'createdAt'
      );
    },

    /**
     * Start an individual student project for a visible suggestion in the caller's university.
     * Enforces BL-04 (at most one project per student per suggestion) via both pre-check and
     * unique index duplicate-key handling.
     */
    async startProject(payload = {}, context = {}) {
      const { universityId, studentId } = assertStudentContext(context);
      const data = pickAllowedFields(payload, PROJECT_CREATE_ALLOWED_FIELDS);

      if (!data.suggestionId) {
        throw new AppError('suggestionId is required', HTTP_STATUS.BAD_REQUEST, 'VALIDATION_ERROR');
      }
      if (data.progress !== undefined && !PROJECT_PROGRESS_STATES.includes(data.progress)) {
        throw new AppError('Invalid project progress state', HTTP_STATUS.BAD_REQUEST, 'VALIDATION_ERROR');
      }

      const suggestion = await models.ProjectSuggestion.findOne({
        _id: data.suggestionId,
        universityId,
        isPublished: true,
        isArchived: false,
        isHidden: false,
      });

      if (!suggestion) {
        throw new AppError(
          'Project suggestion not found',
          HTTP_STATUS.NOT_FOUND,
          'SUGGESTION_NOT_FOUND'
        );
      }

      const existingProject = await models.Project.findOne({
        studentId,
        suggestionId: data.suggestionId,
      });

      if (existingProject) {
        throw new AppError(
          'You have already started a project for this suggestion',
          HTTP_STATUS.CONFLICT,
          'PROJECT_ALREADY_EXISTS'
        );
      }

      try {
        return await models.Project.create({
          universityId,
          studentId,
          suggestionId: data.suggestionId,
          ...(data.progress !== undefined ? { progress: data.progress } : {}),
          ...(data.githubUrl !== undefined ? { githubUrl: data.githubUrl } : {}),
        });
      } catch (err) {
        throw mapWriteError(
          err,
          'PROJECT_ALREADY_EXISTS',
          'You have already started a project for this suggestion'
        );
      }
    },

    /**
     * List projects belonging to the authenticated student inside their university.
     */
    async listMyProjects(query = {}, context = {}) {
      const { universityId, studentId } = assertStudentContext(context);
      const filter = {
        universityId,
        studentId,
      };

      if (query.progress) {
        filter.progress = query.progress;
      }

      return paginateQuery(models.Project, filter, query, PROJECT_SORT_FIELDS, 'updatedAt');
    },

    /**
     * Update progress and/or optional GitHub link on a project owned by the authenticated student.
     * Returns 404 when the project does not exist or belongs to another student/university.
     */
    async updateProject(id, payload = {}, context = {}) {
      const { universityId, studentId } = assertStudentContext(context);
      const update = pickAllowedFields(payload, PROJECT_UPDATE_ALLOWED_FIELDS);

      if (Object.keys(update).length === 0) {
        throw new AppError(
          'At least one field must be provided for update',
          HTTP_STATUS.BAD_REQUEST,
          'VALIDATION_ERROR'
        );
      }

      if (update.progress !== undefined && !PROJECT_PROGRESS_STATES.includes(update.progress)) {
        throw new AppError('Invalid project progress state', HTTP_STATUS.BAD_REQUEST, 'VALIDATION_ERROR');
      }

      try {
        const updated = await models.Project.findOneAndUpdate(
          { _id: id, universityId, studentId },
          { $set: update },
          { new: true, runValidators: true }
        );

        if (!updated) {
          throw new AppError('Project not found', HTTP_STATUS.NOT_FOUND, 'PROJECT_NOT_FOUND');
        }

        return updated;
      } catch (err) {
        throw mapWriteError(err, 'PROJECT_CONFLICT', 'Project update conflicted');
      }
    },
  };
}

export const buildlabService = createBuildLabService();
