import { buildlabService as defaultBuildlabService } from './buildlab.service.js';
import { logger as defaultLogger } from '../../shared/utils/logger.js';
import { AppError } from '../../shared/errors/AppError.js';
import { HTTP_STATUS } from '../../shared/constants/statusCodes.js';

const OBJECT_ID_REGEX = /^[a-fA-F0-9]{24}$/;

function normalizeUniversityId(value) {
  let raw = null;
  if (typeof value === 'string') {
    raw = value.trim();
  } else if (value && typeof value === 'object' && typeof value.toHexString === 'function') {
    const hex = value.toHexString();
    raw = typeof hex === 'string' ? hex.trim() : null;
  }

  if (!raw || !OBJECT_ID_REGEX.test(raw)) {
    throw new AppError(
      'Invalid universityId provided to BuildLab generation job',
      HTTP_STATUS.BAD_REQUEST,
      'VALIDATION_ERROR'
    );
  }

  return raw.toLowerCase();
}

/**
 * Create a scheduler-independent BuildLab suggestion generation job runner.
 *
 * Designed to stay decoupled from `backend/src/jobs/index.js` and `backend/src/server.js`
 * until the team selects a shared scheduler (matching the Request Center expiry pattern).
 *
 * Callers must provide either `options.universityIds`, `options.universityId`, or inject
 * `deps.listUniversityIds` so BuildLab never bypasses Academic Structure's single-university scope.
 */
export function createBuildLabGenerationJob(deps = {}) {
  const service = deps.service || defaultBuildlabService;
  const listUniversityIds =
    typeof deps.listUniversityIds === 'function' ? deps.listUniversityIds : null;
  const log = deps.logger || defaultLogger;

  return async function runBuildLabGenerationJob(options = {}) {
    let universityIds = [];

    if (options.universityIds !== undefined) {
      if (!Array.isArray(options.universityIds)) {
        throw new AppError(
          'universityIds must be an array of valid university IDs',
          HTTP_STATUS.BAD_REQUEST,
          'VALIDATION_ERROR'
        );
      }
      universityIds = options.universityIds;
    } else if (options.universityId !== undefined) {
      universityIds = [options.universityId];
    } else if (listUniversityIds) {
      const listed = await listUniversityIds();
      if (!Array.isArray(listed)) {
        throw new AppError(
          'listUniversityIds must return an array of valid university IDs',
          HTTP_STATUS.INTERNAL_SERVER_ERROR,
          'INVALID_UNIVERSITY_LIST'
        );
      }
      universityIds = listed;
    } else {
      throw new Error('BuildLab generation job requires universityIds or listUniversityIds');
    }

    const normalizedIds = [...new Set(universityIds.map(normalizeUniversityId))];

    if (options.termId !== undefined) {
      if (normalizedIds.length > 1) {
        throw new AppError(
          'termId cannot be applied to multiple universities; run per university or omit termId',
          HTTP_STATUS.BAD_REQUEST,
          'VALIDATION_ERROR'
        );
      }
      normalizeUniversityId(options.termId);
    }

    const report = {
      universitiesProcessed: 0,
      results: [],
      errors: [],
    };

    for (const universityId of normalizedIds) {
      try {
        const jobOptions = {
          universityId,
          ...(options.termId !== undefined ? { termId: options.termId } : {}),
          ...(Object.prototype.hasOwnProperty.call(options, 'now') ? { now: options.now } : {}),
          ...(options.pageSize !== undefined ? { pageSize: options.pageSize } : {}),
        };
        const result = await service.generateSuggestionsForTerm(jobOptions);
        report.results.push(result);
        report.universitiesProcessed += 1;
      } catch (err) {
        const message =
          err instanceof Error && err.message ? err.message : 'BuildLab generation job failed';
        report.errors.push({ universityId, error: message });
        log.error('BuildLab generation job failed for university', {
          universityId,
          error: message,
        });
      }
    }

    return report;
  };
}

export const runBuildLabGenerationJob = createBuildLabGenerationJob();
