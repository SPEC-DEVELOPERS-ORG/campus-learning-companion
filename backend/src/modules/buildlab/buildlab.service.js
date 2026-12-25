import { ProjectSuggestion } from './projectSuggestion.model.js';
import { Project, PROJECT_PROGRESS_STATES } from './project.model.js';
import { academicService as defaultAcademicService } from '../academic/academic.service.js';
import { aiAdapter as defaultAiAdapter } from '../ai/ai.adapter.js';
import { logger as defaultLogger } from '../../shared/utils/logger.js';
import { AppError } from '../../shared/errors/AppError.js';
import { HTTP_STATUS } from '../../shared/constants/statusCodes.js';
import { buildPaginationMeta } from '../../shared/utils/response.js';

const PROJECT_CREATE_ALLOWED_FIELDS = new Set(['suggestionId', 'progress', 'githubUrl']);
const PROJECT_UPDATE_ALLOWED_FIELDS = new Set(['progress', 'githubUrl']);
const SUGGESTION_SORT_FIELDS = ['createdAt', 'updatedAt'];
const PROJECT_SORT_FIELDS = ['createdAt', 'updatedAt', 'progress'];
const DEFAULT_PAGE_SIZE = 100;
const MAX_PAGE_SIZE = 100;

/**
 * Build a plain-text prompt from course name and outline (BL-01).
 * MVP projects are strictly individual (no team projects, scoring, or leaderboards).
 *
 * @param {{ name: string, outline: string }} course
 * @returns {string}
 */
export function buildSuggestionPrompt(course) {
  const courseName = typeof course?.name === 'string' ? course.name.trim() : '';
  const courseOutline = typeof course?.outline === 'string' ? course.outline.trim() : '';

  return [
    'Generate one practical, individual student project idea based on the following university course.',
    'Do not suggest team projects, scoring systems, or leaderboards.',
    'Respond in clear plain text with a short project title, goal, and key deliverables.',
    '',
    `Course Name: ${courseName}`,
    `Course Outline: ${courseOutline}`,
  ].join('\n');
}

function toValidDate(value) {
  if (value instanceof Date) {
    return Number.isNaN(value.getTime()) ? null : new Date(value.getTime());
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!trimmed) {
      return null;
    }
    const parsed = new Date(trimmed);
    return Number.isNaN(parsed.getTime()) ? null : parsed;
  }
  return null;
}

function resolveSemesterWindow(term, nowInput, hasExplicitNow = false) {
  const now = hasExplicitNow ? toValidDate(nowInput) : toValidDate(nowInput ?? new Date());
  if (!now) {
    throw new AppError(
      'options.now must be a valid Date or date string',
      HTTP_STATUS.BAD_REQUEST,
      'INVALID_NOW_DATE'
    );
  }

  const startDate = toValidDate(term?.startDate);
  const endDate = toValidDate(term?.endDate);

  if (!startDate || !endDate || startDate.getTime() >= endDate.getTime()) {
    throw new AppError(
      'Academic term does not have a valid startDate/endDate range',
      HTTP_STATUS.BAD_REQUEST,
      'INVALID_TERM_DATES'
    );
  }

  return {
    now,
    startDate,
    endDate,
    isActive: now.getTime() >= startDate.getTime() && now.getTime() <= endDate.getTime(),
    hasEnded: now.getTime() > endDate.getTime(),
  };
}

function normalizePageSize(pageSize = DEFAULT_PAGE_SIZE) {
  if (!Number.isInteger(pageSize) || pageSize < 1 || pageSize > MAX_PAGE_SIZE) {
    throw new AppError(
      `pageSize must be an integer between 1 and ${MAX_PAGE_SIZE}`,
      HTTP_STATUS.BAD_REQUEST,
      'VALIDATION_ERROR'
    );
  }
  return pageSize;
}

async function fetchAllCourses(academicService, universityId, pageSize = DEFAULT_PAGE_SIZE) {
  const validatedPageSize = normalizePageSize(pageSize);
  const courses = [];
  let page = 1;
  let expectedTotalPages = null;

  while (expectedTotalPages === null || page <= expectedTotalPages) {
    const result = await academicService.listCourses(
      { page, limit: validatedPageSize, sortBy: 'code', order: 'asc' },
      universityId
    );
    const items = Array.isArray(result?.items) ? result.items : [];
    const reportedTotalPages = Number(result?.meta?.totalPages);

    if (!Number.isInteger(reportedTotalPages) || reportedTotalPages < 0) {
      throw new AppError(
        'Academic service returned invalid pagination metadata',
        HTTP_STATUS.INTERNAL_SERVER_ERROR,
        'INVALID_PAGINATION'
      );
    }

    if (expectedTotalPages === null) {
      expectedTotalPages = reportedTotalPages;
    } else if (reportedTotalPages !== expectedTotalPages) {
      throw new AppError(
        'Academic service returned inconsistent totalPages during pagination',
        HTTP_STATUS.INTERNAL_SERVER_ERROR,
        'INVALID_PAGINATION'
      );
    }

    if (expectedTotalPages === 0) {
      break;
    }

    if (items.length === 0) {
      throw new AppError(
        'Academic service returned an empty page before expected last page',
        HTTP_STATUS.INTERNAL_SERVER_ERROR,
        'INVALID_PAGINATION'
      );
    }

    courses.push(...items);
    page += 1;
  }

  return courses;
}

function resolveAiProviderOnce(aiAdapter) {
  if (!aiAdapter || typeof aiAdapter.resolveProvider !== 'function') {
    throw new Error('AI provider adapter is not configured');
  }

  const provider = aiAdapter.resolveProvider();
  if (!provider || typeof provider.generateAnswer !== 'function') {
    throw new Error('Resolved AI provider does not expose generateAnswer');
  }

  return provider;
}

async function generateWithProvider(provider, prompt) {
  const answer = await provider.generateAnswer({ question: prompt });
  if (typeof answer !== 'string' || !answer.trim()) {
    throw new Error('AI provider returned an empty or invalid suggestion');
  }

  return answer.trim();
}

function normalizeNonEmptyId(value) {
  if (typeof value === 'string') {
    return value.trim();
  }
  if (value && typeof value === 'object' && typeof value.toHexString === 'function') {
    const hex = value.toHexString();
    return typeof hex === 'string' ? hex.trim() : '';
  }
  return '';
}

function assertUniversityId(universityId) {
  const normalized = normalizeNonEmptyId(universityId);
  if (!normalized) {
    throw new AppError(
      'University scope is required',
      HTTP_STATUS.FORBIDDEN,
      'UNIVERSITY_SCOPE_REQUIRED'
    );
  }
  return normalized;
}

function assertStudentContext(context = {}) {
  const studentId = normalizeNonEmptyId(context.studentId);
  if (!studentId) {
    throw new AppError('Authentication required', HTTP_STATUS.UNAUTHORIZED, 'UNAUTHENTICATED');
  }
  return {
    universityId: assertUniversityId(context.universityId),
    studentId,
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
  const academicService = deps.academicService || defaultAcademicService;
  const aiAdapter = deps.aiAdapter || defaultAiAdapter;
  const log = deps.logger || defaultLogger;
  const clock = typeof deps.now === 'function' ? deps.now : () => new Date();

  async function archiveOlderSuggestions(universityId, courseId, activeTermId) {
    const result = await models.ProjectSuggestion.updateMany(
      {
        universityId,
        courseId,
        termId: { $ne: activeTermId },
        isArchived: false,
      },
      { $set: { isArchived: true } }
    );
    return Number(result?.modifiedCount) || 0;
  }

  async function tryArchiveOlderSuggestions(universityId, course, activeTermId, action, summary) {
    const courseId = String(course._id);
    try {
      const archived = await archiveOlderSuggestions(universityId, courseId, activeTermId);
      summary.archivedCount += archived;
    } catch (err) {
      const message =
        err instanceof Error && err.message ? err.message : 'Failed to archive older suggestions';
      summary.archiveFailed.push({
        courseId,
        code: course.code,
        name: course.name,
        action,
        error: message,
      });
      log.warn(
        'BuildLab suggestion was created/promoted, but archiving older suggestions failed',
        {
          universityId,
          termId: activeTermId,
          courseId,
          code: course.code,
          action,
          error: message,
        }
      );
    }
  }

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

    /**
     * Generate and/or publish course project suggestions for one university term.
     *
     * Rules & guarantees:
     * - BL-01: Uses course `name` and trimmed plain-text `outline`.
     * - BL-02: Skips empty/whitespace outlines, logs structured warning, returns them in
     *   `flaggedCourses` (persistent Admin flag on Course remains a future integration gap).
     * - BL-03: Sets `isAIGenerated: true`.
     * - BL-06: Archives prior-term suggestions only AFTER the new suggestion is created
     *   and published, or an existing draft is successfully promoted. Never deletes records.
     * - Idempotency: Checks for an existing non-archived suggestion for
     *   `(universityId, courseId, termId)` before calling the AI provider.
     *   Limitation: Because the shared index `{ universityId, courseId, termId }` is
     *   intentionally non-unique, concurrent job executions require future lock/index
     *   coordination with Wezir.M / Obsa. to prevent races.
     * - Semester window: Publishes only when `startDate <= now <= endDate`. Before term
     *   start, saves drafts (`isPublished: false`) without archiving older active suggestions.
     */
    async generateSuggestionsForTerm(options = {}) {
      const universityId = assertUniversityId(options.universityId);
      const summary = {
        universityId,
        termId: null,
        status: 'completed',
        publishedForTerm: false,
        generated: 0,
        published: 0,
        archivedCount: 0,
        archiveFailed: [],
        skippedExisting: 0,
        flaggedCourses: [],
        failed: [],
        aiConfigurationError: null,
      };

      const hasExplicitNow = Object.prototype.hasOwnProperty.call(options, 'now');
      if (hasExplicitNow && !toValidDate(options.now)) {
        throw new AppError(
          'options.now must be a valid Date or date string',
          HTTP_STATUS.BAD_REQUEST,
          'INVALID_NOW_DATE'
        );
      }

      let term = null;
      if (options.termId !== undefined) {
        const requestedTermId = normalizeNonEmptyId(options.termId);
        if (!requestedTermId) {
          throw new AppError('termId must be a valid ID string', HTTP_STATUS.BAD_REQUEST, 'VALIDATION_ERROR');
        }
        term = await academicService.getTermById(requestedTermId, universityId);
      } else {
        const termResult = await academicService.listTerms(
          { page: 1, limit: 1, isCurrent: 'true', sortBy: 'startDate', order: 'desc' },
          universityId
        );
        term = Array.isArray(termResult?.items) ? termResult.items[0] || null : null;
      }

      if (!term) {
        summary.status = 'skipped_no_current_term';
        log.warn('BuildLab suggestion generation skipped: no active term found', { universityId });
        return summary;
      }

      const termId = String(term._id);
      summary.termId = termId;

      const semesterWindow = resolveSemesterWindow(
        term,
        hasExplicitNow ? options.now : clock(),
        hasExplicitNow
      );
      if (semesterWindow.hasEnded) {
        summary.status = 'skipped_term_ended';
        log.warn('BuildLab suggestion generation skipped: term has already ended', {
          universityId,
          termId,
        });
        return summary;
      }

      const shouldPublish = semesterWindow.isActive;
      summary.publishedForTerm = shouldPublish;

      const courses = await fetchAllCourses(academicService, universityId, options.pageSize);
      let resolvedProvider = null;
      let aiUnavailable = false;

      function ensureAiProvider() {
        if (aiUnavailable) {
          return null;
        }
        if (resolvedProvider) {
          return resolvedProvider;
        }
        try {
          resolvedProvider = resolveAiProviderOnce(aiAdapter);
          return resolvedProvider;
        } catch (err) {
          aiUnavailable = true;
          const message =
            err instanceof Error && err.message ? err.message : 'AI provider adapter is unavailable';
          summary.aiConfigurationError = message;
          log.warn('BuildLab AI adapter unavailable; skipping remaining AI generations', {
            universityId,
            termId,
            error: message,
          });
          return null;
        }
      }

      // Bug 7 fix: detect an invalid AI adapter configuration once, before
      // processing any course, so a misconfigured adapter is reported a
      // single time instead of per course.
      const provider = ensureAiProvider();
      let aiConfigurationFailureRecorded = false;

      for (const course of courses) {
        const courseId = String(course._id);
        const outline = typeof course.outline === 'string' ? course.outline.trim() : '';

        // BL-02: Skip empty/whitespace outlines and flag for Admin attention.
        if (!outline) {
          const flagged = {
            courseId,
            code: course.code,
            name: course.name,
            reason: 'EMPTY_OUTLINE',
          };
          summary.flaggedCourses.push(flagged);
          log.warn('BuildLab skipping course with empty outline; Admin attention required', {
            universityId,
            termId,
            ...flagged,
          });
          continue;
        }

        // Phase A: idempotency check and optional draft promotion (never promote hidden drafts).
        let existing = null;
        try {
          existing = await models.ProjectSuggestion.findOne({
            universityId,
            courseId,
            termId,
            isArchived: false,
          });
        } catch (err) {
          const message =
            err instanceof Error && err.message ? err.message : 'Suggestion lookup failed';
          summary.failed.push({ courseId, code: course.code, name: course.name, error: message });
          log.warn('BuildLab suggestion lookup failed; preserving existing suggestions', {
            universityId,
            termId,
            courseId,
            code: course.code,
            error: message,
          });
          continue;
        }

        if (existing) {
          if (existing.isHidden) {
            log.info('BuildLab skipping hidden suggestion to preserve moderator decision', {
              universityId,
              termId,
              courseId,
              suggestionId: String(existing._id),
            });
            summary.skippedExisting += 1;
            continue;
          }

          if (shouldPublish && !existing.isPublished) {
            let promoted = null;
            try {
              promoted = await models.ProjectSuggestion.findOneAndUpdate(
                {
                  _id: existing._id,
                  universityId,
                  isArchived: false,
                  isPublished: false,
                  isHidden: false,
                },
                { $set: { isPublished: true } },
                { new: true }
              );
            } catch (err) {
              const message =
                err instanceof Error && err.message ? err.message : 'Draft promotion failed';
              summary.failed.push({
                courseId,
                code: course.code,
                name: course.name,
                error: message,
              });
              log.warn('BuildLab draft promotion failed; preserving existing suggestions', {
                universityId,
                termId,
                courseId,
                code: course.code,
                error: message,
              });
              continue;
            }

            if (promoted) {
              summary.published += 1;
              await tryArchiveOlderSuggestions(universityId, course, termId, 'promote', summary);
              continue;
            }
          }

          summary.skippedExisting += 1;
          continue;
        }

        // Phase B: use the provider that was resolved once before the loop.
        if (!provider) {
          // Bug 7 fix: record a single controlled failure for the first
          // course that would have needed AI generation.
          if (!aiConfigurationFailureRecorded) {
            aiConfigurationFailureRecorded = true;
            summary.failed.push({
              courseId,
              code: course.code,
              name: course.name,
              error: summary.aiConfigurationError || 'AI provider adapter is not configured',
            });
          }
          continue;
        }

        // Phase C: AI generation and persistence (archive failure is tracked separately).
        let created = false;
        try {
          const prompt = buildSuggestionPrompt({ name: course.name, outline });
          const content = await generateWithProvider(provider, prompt);

          await models.ProjectSuggestion.create({
            universityId,
            courseId,
            termId,
            content,
            isPublished: shouldPublish,
            isAIGenerated: true,
            isArchived: false,
            isHidden: false,
          });

          created = true;
          summary.generated += 1;
        } catch (err) {
          const message =
            err instanceof Error && err.message ? err.message : 'Suggestion generation failed';
          summary.failed.push({
            courseId,
            code: course.code,
            name: course.name,
            error: message,
          });
          log.warn('BuildLab suggestion generation failed; preserving existing suggestions', {
            universityId,
            termId,
            courseId,
            code: course.code,
            error: message,
          });
        }

        // BL-06: Archive prior-term suggestions only after new suggestion is created & published.
        if (created && shouldPublish) {
          summary.published += 1;
          await tryArchiveOlderSuggestions(universityId, course, termId, 'create', summary);
        }
      }

      if (summary.aiConfigurationError && summary.generated === 0 && summary.published === 0) {
        summary.status = 'ai_unavailable';
      } else if (summary.archiveFailed.length > 0) {
        summary.status = 'completed_with_archive_failures';
      }

      return summary;
    },
  };
}

export const buildlabService = createBuildLabService();
