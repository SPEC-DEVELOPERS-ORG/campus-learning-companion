import { AppError } from '../../shared/errors/AppError.js';
import { HTTP_STATUS } from '../../shared/constants/statusCodes.js';

function normalizeId(value) {
  if (value === null || value === undefined) {
    return '';
  }
  const str = String(value).trim();
  return /^[a-fA-F0-9]{24}$/.test(str) ? str.toLowerCase() : str;
}

function isSameId(left, right) {
  const a = normalizeId(left);
  const b = normalizeId(right);
  return Boolean(a && b && a === b);
}

function assertActorContext(actor) {
  if (!actor || typeof actor !== 'object' || !normalizeId(actor.userId)) {
    throw new AppError('Authentication required', HTTP_STATUS.UNAUTHORIZED, 'UNAUTHENTICATED');
  }
  if (!normalizeId(actor.universityId)) {
    throw new AppError(
      'University scope is required',
      HTTP_STATUS.FORBIDDEN,
      'UNIVERSITY_SCOPE_REQUIRED'
    );
  }
  if (typeof actor.role !== 'string' || !actor.role.trim()) {
    throw new AppError('Valid user role is required', HTTP_STATUS.FORBIDDEN, 'FORBIDDEN');
  }
  return {
    userId: String(actor.userId),
    role: actor.role.trim(),
    universityId: String(actor.universityId),
  };
}

function mapWantedTypeToLibraryType(type) {
  return type === 'video_link' ? 'video' : type;
}

/**
 * Create a Request Center-owned adapter over an injected Module 3 Library service.
 * Keeps Request Center decoupled from Library internals and maps `video_link` -> `video`
 * strictly at this boundary.
 */
export function createLibraryAdapter(libraryService) {
  return {
    async findApprovedResources({
      universityId,
      q,
      courseId,
      type,
      limit = 5,
      actor,
    } = {}) {
      if (libraryService === undefined || libraryService === null) {
        return [];
      }
      if (typeof libraryService.listResources !== 'function') {
        throw new AppError(
          'Library resource search service is unavailable',
          503,
          'SERVICE_UNAVAILABLE'
        );
      }

      const validActor = assertActorContext(actor);
      const scopedUniversityId = universityId ? String(universityId) : validActor.universityId;
      const query = {
        search: q,
        page: 1,
        limit,
      };
      if (courseId) {
        query.courseId = courseId;
      }
      if (type) {
        query.type = mapWantedTypeToLibraryType(type);
      }

      const response = await libraryService.listResources({
        query,
        actor: validActor,
      });

      const items = Array.isArray(response?.items) ? response.items : [];
      return items
        .filter(
          (item) =>
            item &&
            item.status === 'approved' &&
            isSameId(item.universityId, scopedUniversityId) &&
            (!courseId || isSameId(item.courseId, courseId))
        )
        .slice(0, limit);
    },

    async findResourceById({ resourceId, actor } = {}) {
      if (
        !libraryService ||
        typeof libraryService.getResourceById !== 'function'
      ) {
        throw new AppError(
          'Library resource verification service is unavailable',
          503,
          'SERVICE_UNAVAILABLE'
        );
      }

      const validActor = assertActorContext(actor);
      return libraryService.getResourceById({
        resourceId: String(resourceId),
        actor: validActor,
      });
    },
  };
}
