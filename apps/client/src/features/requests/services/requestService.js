/**
 * Request Center service layer (frontend mock phase).
 *
 * This is the ONLY place UI components talk to for request data. Every method
 * mirrors the locked API contract so it can be replaced with real `apiRequest`
 * calls later without touching the pages:
 *
 *   GET    /requests
 *   GET    /requests/similar?q=...&courseId=...
 *   POST   /requests
 *   GET    /requests/:id
 *   PATCH  /requests/:id
 *   POST   /requests/:id/vote
 *   DELETE /requests/:id/vote
 *   POST   /requests/:id/fulfill   (not implemented in UI / service yet)
 *
 * Locked shapes:
 *   List:  { data, meta: { page, limit, total, totalPages } }
 *   Error: AppError mirrors { success: false, error: { code, message } }
 *
 * The mock keeps state in memory for the whole session and enforces ownership
 * and status rules in the service (not only in the UI).
 */

import { api } from '../../../shared/api/apiClient.js';
import { AppError } from '../../../shared/utils/errors.js';
import { createSeedRequests, MOCK_COURSES } from '../data/mockRequests.js';
import { REQUEST_LIMITS, REQUEST_STATUS, WANTED_TYPES } from '../requestConstants.js';

const DEFAULT_LATENCY_MS = 250;

/**
 * Resolve the authenticated identity for ownership checks.
 * Assumes the backend user object exposes `id` (or `_id`) and `fullName`.
 */
export function resolveCurrentUser(user) {
  if (!user) return null;
  const id = user.id || user._id;
  if (!id) return null;
  return {
    id: String(id),
    fullName: user.fullName || user.displayName || 'Student',
    role: user.role || 'student',
  };
}

function notFoundError() {
  return new AppError('Request not found.', { code: 'NOT_FOUND', status: 404 });
}

function unauthorizedError() {
  return new AppError('You must be signed in to do that.', {
    code: 'UNAUTHORIZED',
    status: 401,
  });
}

function forbiddenError() {
  return new AppError('You can only edit your own requests.', {
    code: 'FORBIDDEN',
    status: 403,
  });
}

function validationError(message) {
  return new AppError(message, { code: 'VALIDATION_ERROR', status: 400 });
}

export function createRequestService({ seed, latencyMs = DEFAULT_LATENCY_MS } = {}) {
  let requests = (seed || createSeedRequests()).map((request) => ({
    ...request,
    requester: { ...request.requester },
    voterIds: [...request.voterIds],
  }));

  /**
   * Collision-resistant id for a new request.
   *
   * Prefers `crypto.randomUUID()` (globally unique, no shared state). When
   * unavailable, falls back to `crypto.getRandomValues()` for random bytes —
   * also no shared state, so no cross-tab race conditions. Only as a last
   * resort does it use a per-instance counter with `Math.random()` and
   * `Date.now()`; that counter is intentionally per-instance and does not
   * try to synchronize across tabs or reloads.
   *
   * A bounded retry loop guards against the extremely unlikely event of a
   * randomly generated id colliding with an existing one.
   */
  let createdCount = 0;

  const randomBytesHex = (length = 6) => {
    try {
      const bytes = Array.from(
        globalThis.crypto.getRandomValues(new Uint8Array(length)),
      );
      return bytes.map((b) => b.toString(16).padStart(2, '0')).join('');
    } catch {
      return null;
    }
  };

  const createRequestId = () => {
    for (let attempt = 0; attempt < 10; attempt += 1) {
      let uniquePart;
      if (typeof globalThis.crypto?.randomUUID === 'function') {
        uniquePart = globalThis.crypto.randomUUID();
      } else {
        const bytes = randomBytesHex();
        uniquePart = bytes
          ? `${Date.now().toString(36)}_${bytes}`
          : `${Date.now().toString(36)}_${(createdCount += 1)}_${Math.random()
              .toString(36)
              .slice(2, 10)}`;
      }
      const id = `req_new_${uniquePart}`;
      if (!requests.some((request) => request.id === id)) return id;
    }
    const bytes = randomBytesHex();
    return bytes
      ? `req_new_fallback_${Date.now().toString(36)}_${bytes}`
      : `req_new_fallback_${Date.now().toString(36)}_${Math.random()
          .toString(36)
          .slice(2, 10)}`;
  };

  const wait = () =>
    latencyMs > 0
      ? new Promise((resolve) => {
          setTimeout(resolve, latencyMs);
        })
      : Promise.resolve();

  const requireUser = (currentUser) => {
    const user = resolveCurrentUser(currentUser);
    if (!user) throw unauthorizedError();
    return user;
  };

  const findRequest = (id) => {
    const request = requests.find((item) => item.id === id);
    if (!request) throw notFoundError();
    return request;
  };

  const toView = (request, viewerId) => {
    const { voterIds, requester, ...rest } = request;
    // Copy every nested object so consumers cannot mutate the service's
    // internal mock state through a returned view.
    return {
      ...rest,
      requester: { ...requester },
      voteCount: voterIds.length,
      hasVoted: Boolean(viewerId && voterIds.includes(viewerId)),
    };
  };

  const touch = (request) => {
    request.updatedAt = new Date().toISOString();
  };

  function validateRequestFields({ title, description }) {
    const cleanTitle = String(title || '').trim();
    const cleanDescription = String(description || '').trim();

    if (cleanTitle.length < REQUEST_LIMITS.TITLE_MIN) {
      throw validationError(
        `Title must be at least ${REQUEST_LIMITS.TITLE_MIN} characters.`,
      );
    }
    if (cleanTitle.length > REQUEST_LIMITS.TITLE_MAX) {
      throw validationError(
        `Title must be ${REQUEST_LIMITS.TITLE_MAX} characters or less.`,
      );
    }
    if (cleanDescription.length < REQUEST_LIMITS.DESCRIPTION_MIN) {
      throw validationError(
        `Description must be at least ${REQUEST_LIMITS.DESCRIPTION_MIN} characters.`,
      );
    }
    if (cleanDescription.length > REQUEST_LIMITS.DESCRIPTION_MAX) {
      throw validationError(
        `Description must be ${REQUEST_LIMITS.DESCRIPTION_MAX} characters or less.`,
      );
    }

    return { title: cleanTitle, description: cleanDescription };
  }

  /**
   * GET /requests
   * Assumed query params: page, limit, search, courseId, status.
   */
  async function listRequests({
    page = 1,
    limit = REQUEST_LIMITS.PAGE_SIZE,
    search = '',
    courseId = '',
    status = '',
    viewerId = null,
  } = {}) {
    await wait();

    const safeLimit = Math.min(50, Math.max(1, Number(limit) || REQUEST_LIMITS.PAGE_SIZE));
    const term = String(search || '').trim().toLowerCase();

    const filtered = requests
      .filter((request) => !courseId || request.courseId === courseId)
      .filter((request) => !status || request.status === status)
      .filter((request) => !term || request.title.toLowerCase().includes(term))
      .sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));

    const total = filtered.length;
    const totalPages = Math.ceil(total / safeLimit);
    // Normalize to a positive integer first: a fractional page would produce a
    // fractional slice offset and leak into the response metadata.
    const numericPage = Math.trunc(Number(page));
    const requestedPage = Number.isFinite(numericPage) ? Math.max(1, numericPage) : 1;
    const currentPage = Math.min(requestedPage, Math.max(1, totalPages));
    const start = (currentPage - 1) * safeLimit;

    return {
      data: filtered.slice(start, start + safeLimit).map((request) => toView(request, viewerId)),
      meta: { page: currentPage, limit: safeLimit, total, totalPages },
    };
  }

  /** GET /requests/:id */
  async function getRequest(id, { viewerId = null } = {}) {
    await wait();
    return toView(findRequest(id), viewerId);
  }

  /**
   * GET /requests/similar?q=...&courseId=...&wantedType=...
   *
   * Real API integration. The authenticated API client attaches the Bearer
   * access token, and `universityId` is never sent. Matching, filtering and
   * sorting are backend responsibilities; this only sends the confirmed query
   * parameters and normalizes the response.
   *
   * Raw response: { success, data: { similarRequests, existingResources } }
   * - similarRequests items are keyed by `_id` (normalized to `id` for the UI)
   * - existingResources items are keyed by `id`
   */
  async function getSimilarRequests({ q = '', courseId = '', wantedType = '' } = {}) {
    const term = String(q || '').trim();
    if (!term) return { similarRequests: [], existingResources: [] };

    const params = new URLSearchParams({ q: term });
    if (courseId) params.set('courseId', String(courseId));
    if (wantedType) {
      const apiType = wantedType === 'video' ? 'video_link' : String(wantedType);
      params.set('wantedType', apiType);
    }

    const response = await api.get(`/requests/similar?${params.toString()}`);
    const data = response?.data ?? {};

    const similarRequests = Array.isArray(data.similarRequests)
      ? data.similarRequests
          .slice(0, REQUEST_LIMITS.SIMILAR_RESULTS_LIMIT)
          .map((request) => ({ ...request, id: request._id || request.id }))
      : [];

    const existingResources = Array.isArray(data.existingResources)
      ? data.existingResources.slice(0, REQUEST_LIMITS.SIMILAR_RESULTS_LIMIT)
      : [];

    return { similarRequests, existingResources };
  }

  /** POST /requests */
  async function createRequest(input, currentUser) {
    const user = requireUser(currentUser);
    const { courseId, wantedType } = input || {};

    if (!courseId) throw validationError('Course is required.');
    if (!MOCK_COURSES.some((course) => course.id === courseId)) {
      throw validationError('Select a valid course.');
    }
    if (!wantedType) throw validationError('Resource type is required.');
    if (!WANTED_TYPES.some((type) => type.value === wantedType)) {
      throw validationError('Select a valid resource type.');
    }

    const { title, description } = validateRequestFields(input || {});

    await wait();

    const now = new Date().toISOString();
    const request = {
      id: createRequestId(),
      title,
      description,
      courseId,
      wantedType,
      status: REQUEST_STATUS.OPEN,
      requester: { id: user.id, fullName: user.fullName },
      voterIds: [],
      fulfilledResourceId: null,
      createdAt: now,
      updatedAt: now,
    };

    requests = [request, ...requests];
    return toView(request, user.id);
  }

  /**
   * PATCH /requests/:id
   * Only `title` and `description` are editable, only by the owner, and only
   * while the request is open.
   */
  async function updateRequest(id, updates, currentUser) {
    const user = requireUser(currentUser);
    const request = findRequest(id);

    if (request.requester.id !== user.id) throw forbiddenError();
    if (request.status !== REQUEST_STATUS.OPEN) {
      throw new AppError('This request is no longer open and cannot be edited.', {
        code: 'REQUEST_NOT_OPEN',
        status: 409,
      });
    }

    const { title, description } = validateRequestFields({
      title: updates?.title ?? request.title,
      description: updates?.description ?? request.description,
    });

    await wait();

    request.title = title;
    request.description = description;
    touch(request);

    return toView(request, user.id);
  }

  /** POST /requests/:id/vote */
  async function vote(id, currentUser) {
    const user = requireUser(currentUser);
    const request = findRequest(id);

    if (request.voterIds.includes(user.id)) {
      throw new AppError('You have already voted for this request.', {
        code: 'ALREADY_VOTED',
        status: 409,
      });
    }

    await wait();
    // Re-check after the await: another concurrent call may have already added this voter.
    if (request.voterIds.includes(user.id)) {
      throw new AppError('You have already voted for this request.', {
        code: 'ALREADY_VOTED',
        status: 409,
      });
    }
    request.voterIds.push(user.id);
    touch(request);
    return toView(request, user.id);
  }

  /** DELETE /requests/:id/vote */
  async function unvote(id, currentUser) {
    const user = requireUser(currentUser);
    const request = findRequest(id);

    if (!request.voterIds.includes(user.id)) {
      throw new AppError('You have not voted for this request.', {
        code: 'NOT_VOTED',
        status: 409,
      });
    }

    await wait();
    request.voterIds = request.voterIds.filter((voterId) => voterId !== user.id);
    touch(request);
    return toView(request, user.id);
  }

  /**
   * POST /requests/:id/fulfill
   * Intentionally not implemented: who may fulfill a request, and the payload,
   * are not confirmed. No UI exposes this action in this phase.
   */
  async function fulfillRequest() {
    throw new AppError('Fulfillment is not available yet.', {
      code: 'NOT_IMPLEMENTED',
      status: 501,
    });
  }

  /** Course catalog (mock; stands in for an academic-structure endpoint). */
  async function listCourses() {
    await wait();
    return { data: MOCK_COURSES.map((course) => ({ ...course })) };
  }

  return {
    listRequests,
    getRequest,
    getSimilarRequests,
    createRequest,
    updateRequest,
    vote,
    unvote,
    fulfillRequest,
    listCourses,
  };
}

/** Session-wide singleton used by the app (mock state persists across pages). */
export const requestService = createRequestService();
