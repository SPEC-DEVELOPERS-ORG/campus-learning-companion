import { afterEach, describe, expect, it, vi } from 'vitest';
import { createRequestService } from './requestService.js';

const owner = { id: 'user_owner', fullName: 'Owner Student' };
const other = { id: 'user_other', fullName: 'Other Student' };

function makeRequest(overrides = {}) {
  return {
    id: 'req_test_1',
    title: 'Need database notes',
    description: 'Detailed description of the missing database notes.',
    courseId: 'course_se310',
    wantedType: 'notes',
    status: 'open',
    requester: { ...owner },
    voterIds: [],
    fulfilledResourceId: null,
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-01T10:00:00.000Z',
    ...overrides,
  };
}

function makeService(seed = [makeRequest()]) {
  return createRequestService({ seed, latencyMs: 0 });
}

describe('requestService listing', () => {
  it('returns the locked pagination shape', async () => {
    const seed = Array.from({ length: 7 }, (_, index) =>
      makeRequest({
        id: `req_${index + 1}`,
        title: `Request number ${index + 1}`,
        createdAt: `2026-12-0${index + 1}T10:00:00.000Z`,
      }),
    );
    const service = makeService(seed);

    const firstPage = await service.listRequests({ page: 1, limit: 3 });
    expect(firstPage.meta).toEqual({ page: 1, limit: 3, total: 7, totalPages: 3 });
    expect(firstPage.data).toHaveLength(3);

    const lastPage = await service.listRequests({ page: 3, limit: 3 });
    expect(lastPage.data).toHaveLength(1);
    expect(lastPage.meta.page).toBe(3);
  });

  it('normalizes fractional page numbers before slicing', async () => {
    const seed = Array.from({ length: 7 }, (_, index) =>
      makeRequest({
        id: `req_${index + 1}`,
        title: `Request number ${index + 1}`,
        createdAt: `2026-12-0${index + 1}T10:00:00.000Z`,
      }),
    );
    const service = makeService(seed);

    const first = await service.listRequests({ page: 1.9, limit: 3 });
    expect(first.meta.page).toBe(1);
    expect(first.data.map((item) => item.id)).toEqual(['req_7', 'req_6', 'req_5']);

    const second = await service.listRequests({ page: 2.7, limit: 3 });
    expect(second.meta.page).toBe(2);
    expect(second.data.map((item) => item.id)).toEqual(['req_4', 'req_3', 'req_2']);
  });

  it('searches by title, filters by course and status', async () => {
    const service = makeService([
      makeRequest({ id: 'req_a', title: 'Database notes', courseId: 'course_se310' }),
      makeRequest({
        id: 'req_b',
        title: 'Python exercises',
        courseId: 'course_cs101',
        status: 'fulfilled',
      }),
      makeRequest({ id: 'req_c', title: 'Database slides', courseId: 'course_cs101' }),
    ]);

    const byTitle = await service.listRequests({ search: 'database' });
    expect(byTitle.data.map((item) => item.id)).toEqual(['req_a', 'req_c']);

    const byCourse = await service.listRequests({ courseId: 'course_cs101' });
    expect(byCourse.data.map((item) => item.id)).toEqual(['req_b', 'req_c']);

    const byStatus = await service.listRequests({ status: 'fulfilled' });
    expect(byStatus.data.map((item) => item.id)).toEqual(['req_b']);
  });

  it('rejects an unknown request id with NOT_FOUND', async () => {
    const service = makeService();
    await expect(service.getRequest('missing')).rejects.toMatchObject({
      code: 'NOT_FOUND',
      status: 404,
    });
  });

});

describe('requestService similar requests', () => {
  it('matches title or description and applies optional filters', async () => {
    const service = makeService([
      makeRequest({
        id: 'req_match',
        title: 'Need database notes',
        courseId: 'course_se310',
        wantedType: 'notes',
      }),
      makeRequest({
        id: 'req_other_course',
        title: 'Need database notes',
        courseId: 'course_se201',
        wantedType: 'notes',
      }),
      makeRequest({
        id: 'req_other_type',
        title: 'Need database notes',
        courseId: 'course_se310',
        wantedType: 'exam',
      }),
    ]);

    const result = await service.getSimilarRequests({
      q: '  DATABASE  ',
      courseId: 'course_se310',
      wantedType: 'notes',
    });

    expect(result.similarRequests.map((request) => request.id)).toEqual(['req_match']);
    expect(result.existingResources).toEqual([]);
  });

  it('requires a non-empty q', async () => {
    const service = makeService([]);

    await expect(service.getSimilarRequests({ q: '   ' })).resolves.toEqual({
      similarRequests: [],
      existingResources: [],
    });
  });

  it('returns records that details and voting can open from the same store', async () => {
    const service = makeService([
      makeRequest({ id: 'req_similar', title: 'Database textbook request' }),
    ]);

    const { similarRequests } = await service.getSimilarRequests({ q: 'database' });
    const details = await service.getRequest(similarRequests[0].id, { viewerId: other.id });
    const voted = await service.vote(details.id, other);

    expect(details.title).toBe('Database textbook request');
    expect(voted.hasVoted).toBe(true);
    expect(voted.voteCount).toBe(1);
  });

  it('caps similar requests at five results', async () => {
    const service = makeService(
      Array.from({ length: 7 }, (_, index) =>
        makeRequest({
          id: `req_${index}`,
          title: `Database request ${index}`,
        }),
      ),
    );

    const { similarRequests } = await service.getSimilarRequests({ q: 'database' });
    expect(similarRequests).toHaveLength(5);
  });

  it('handles empty results', async () => {
    await expect(makeService([]).getSimilarRequests({ q: 'database' })).resolves.toEqual({
      similarRequests: [],
      existingResources: [],
    });
  });
});

describe('requestService creation', () => {
  it('creates a request owned by the current user', async () => {
    const service = makeService([]);

    const created = await service.createRequest(
      {
        title: '  Need linear algebra notes  ',
        description: 'Chapter summaries for eigenvalues and eigenvectors.',
        courseId: 'course_math150',
        wantedType: 'notes',
      },
      owner,
    );

    expect(created.title).toBe('Need linear algebra notes');
    expect(created.requester).toEqual(owner);
    expect(created.status).toBe('open');
    expect(created.voteCount).toBe(0);

    const list = await service.listRequests();
    expect(list.meta.total).toBe(1);
  });

  it('rejects invalid payloads with VALIDATION_ERROR', async () => {
    const service = makeService([]);
    await expect(
      service.createRequest(
        { title: 'Valid title', description: 'Valid description here.', wantedType: 'notes' },
        owner,
      ),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR', status: 400 });
  });

  it('rejects a resource type outside the allowed set', async () => {
    const service = makeService([]);

    await expect(
      service.createRequest(
        {
          title: 'Valid title',
          description: 'Valid description here.',
          courseId: 'course_math150',
          wantedType: 'spaceship',
        },
        owner,
      ),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR', status: 400 });
  });
});

describe('requestService request ids', () => {
  const payload = {
    title: 'Need linear algebra notes',
    description: 'Chapter summaries for eigenvalues and eigenvectors.',
    courseId: 'course_math150',
    wantedType: 'notes',
  };

  it('generates unique ids across independent service instances', async () => {
    const first = createRequestService({ seed: [], latencyMs: 0 });
    const second = createRequestService({ seed: [], latencyMs: 0 });

    const created = await Promise.all([
      first.createRequest(payload, owner),
      first.createRequest(payload, owner),
      second.createRequest(payload, owner),
      second.createRequest(payload, owner),
    ]);

    const ids = created.map((request) => request.id);
    expect(new Set(ids).size).toBe(ids.length);
    ids.forEach((id) => expect(id).toMatch(/^req_/));
  });

  it('does not reuse an id already present in the seed', async () => {
    const service = makeService([makeRequest({ id: 'req_new_1' })]);

    const created = await service.createRequest(payload, owner);

    expect(created.id).not.toBe('req_new_1');
  });

  function disableRandomUUID() {
    const crypto = globalThis.crypto;
    const originalDescriptor = Object.getOwnPropertyDescriptor(crypto, 'randomUUID');
    // Shadow randomUUID because jsdom defines it on Crypto.prototype, so `delete` is a no-op.
    Object.defineProperty(crypto, 'randomUUID', {
      value: undefined,
      configurable: true,
      writable: true,
    });
    return () => {
      if (originalDescriptor) {
        Object.defineProperty(crypto, 'randomUUID', originalDescriptor);
      } else {
        delete crypto.randomUUID;
      }
    };
  }

  it('generates unique ids across independent service instances when randomUUID is unavailable', async () => {
    // Force the getRandomValues fallback path while keeping crypto.getRandomValues available.
    let restoreRandomUUID;
    let getRandomValuesSpy;
    try {
      restoreRandomUUID = disableRandomUUID();
      getRandomValuesSpy = vi.spyOn(globalThis.crypto, 'getRandomValues');
      expect(globalThis.crypto.randomUUID).toBeUndefined();

      const first = createRequestService({ seed: [], latencyMs: 0 });
      const second = createRequestService({ seed: [], latencyMs: 0 });

      const created = await Promise.all([
        first.createRequest(payload, owner),
        first.createRequest(payload, owner),
        second.createRequest(payload, owner),
        second.createRequest(payload, owner),
      ]);

      expect(getRandomValuesSpy).toHaveBeenCalledTimes(4);
      const ids = created.map((request) => request.id);
      expect(new Set(ids).size).toBe(ids.length);
      ids.forEach((id) => expect(id).toMatch(/^req_new_[0-9a-z]+_[0-9a-f]{12}$/));
    } finally {
      getRandomValuesSpy?.mockRestore();
      restoreRandomUUID?.();
    }
  });

  it('does not reuse the last created id when a new service instance starts', async () => {
    let restoreRandomUUID;
    let getRandomValuesSpy;
    try {
      restoreRandomUUID = disableRandomUUID();
      getRandomValuesSpy = vi.spyOn(globalThis.crypto, 'getRandomValues');
      expect(globalThis.crypto.randomUUID).toBeUndefined();

      const first = createRequestService({ seed: [], latencyMs: 0 });
      const createdFirst = await first.createRequest(payload, owner);
      const lastId = createdFirst.id;

      const second = createRequestService({ seed: [], latencyMs: 0 });
      const createdSecond = await second.createRequest(payload, owner);

      expect(getRandomValuesSpy).toHaveBeenCalledTimes(2);
      expect(createdSecond.id).not.toBe(lastId);
      expect(createdFirst.id).toMatch(/^req_new_[0-9a-z]+_[0-9a-f]{12}$/);
      expect(createdSecond.id).toMatch(/^req_new_[0-9a-z]+_[0-9a-f]{12}$/);
    } finally {
      getRandomValuesSpy?.mockRestore();
      restoreRandomUUID?.();
    }
  });

  it('generates unique ids when both randomUUID and getRandomValues are unavailable', async () => {
    // Force the last-resort Math.random + per-instance counter path.
    let restoreRandomUUID;
    let getRandomValuesSpy;
    try {
      restoreRandomUUID = disableRandomUUID();
      getRandomValuesSpy = vi
        .spyOn(globalThis.crypto, 'getRandomValues')
        .mockImplementation(() => {
          throw new Error('getRandomValues unavailable');
        });
      expect(globalThis.crypto.randomUUID).toBeUndefined();

      const first = createRequestService({ seed: [], latencyMs: 0 });
      const second = createRequestService({ seed: [], latencyMs: 0 });

      const created = await Promise.all([
        first.createRequest(payload, owner),
        first.createRequest(payload, owner),
        second.createRequest(payload, owner),
        second.createRequest(payload, owner),
      ]);

      expect(getRandomValuesSpy).toHaveBeenCalledTimes(4);
      const ids = created.map((request) => request.id);
      expect(new Set(ids).size).toBe(ids.length);
      ids.forEach((id) => expect(id).toMatch(/^req_new_[0-9a-z]+_\d+_[0-9a-z]+$/));
    } finally {
      getRandomValuesSpy?.mockRestore();
      restoreRandomUUID?.();
    }
  });
});

describe('requestService view isolation', () => {
  it('does not expose internal request objects for mutation', async () => {
    const service = makeService([makeRequest()]);

    const view = await service.getRequest('req_test_1');
    view.requester.fullName = 'Mutated Name';
    view.requester.id = 'user_mutated';

    const fresh = await service.getRequest('req_test_1');
    expect(fresh.requester).toEqual(owner);
  });

  it('isolates requester objects returned by listRequests', async () => {
    const service = makeService([makeRequest()]);

    const { data } = await service.listRequests();
    data[0].requester.fullName = 'Mutated Name';

    const fresh = await service.getRequest('req_test_1');
    expect(fresh.requester.fullName).toBe('Owner Student');
  });
});

describe('requestService editing rules', () => {
  it('prevents editing requests owned by someone else', async () => {
    const service = makeService([makeRequest({ requester: { ...owner } })]);

    await expect(
      service.updateRequest('req_test_1', { title: 'Hijacked title' }, other),
    ).rejects.toMatchObject({ code: 'FORBIDDEN', status: 403 });
  });

  it('prevents editing closed requests even for the owner', async () => {
    const service = makeService([makeRequest({ status: 'closed' })]);

    await expect(
      service.updateRequest('req_test_1', { title: 'New title after close' }, owner),
    ).rejects.toMatchObject({ code: 'REQUEST_NOT_OPEN', status: 409 });
  });

  it('allows the owner to edit title and description of an open request', async () => {
    const service = makeService([makeRequest()]);

    const updated = await service.updateRequest(
      'req_test_1',
      { title: 'Updated database notes', description: 'Updated description for the request.', courseId: 'course_cs101' },
      owner,
    );

    expect(updated.title).toBe('Updated database notes');
    expect(updated.description).toBe('Updated description for the request.');
    expect(updated.courseId).toBe('course_se310');
  });
});

describe('requestService voting', () => {
  it('votes once and rejects duplicate votes', async () => {
    const service = makeService([makeRequest()]);

    const voted = await service.vote('req_test_1', owner);
    expect(voted.voteCount).toBe(1);
    expect(voted.hasVoted).toBe(true);

    await expect(service.vote('req_test_1', owner)).rejects.toMatchObject({
      code: 'ALREADY_VOTED',
      status: 409,
    });
  });

  it('unvotes and rejects unvoting without a vote', async () => {
    const service = makeService([makeRequest()]);

    await service.vote('req_test_1', owner);
    const unvoted = await service.unvote('req_test_1', owner);
    expect(unvoted.voteCount).toBe(0);
    expect(unvoted.hasVoted).toBe(false);

    await expect(service.unvote('req_test_1', owner)).rejects.toMatchObject({
      code: 'NOT_VOTED',
      status: 409,
    });
  });

  it('rejects a concurrent duplicate vote from the same user', async () => {
    // Use a real (non-zero) latency so both calls overlap in flight; the post-wait
    // membership check ensures only one succeeds and the second rejects.
    const service = createRequestService({ seed: [makeRequest()], latencyMs: 20 });

    const [first, second] = await Promise.allSettled([
      service.vote('req_test_1', owner),
      service.vote('req_test_1', owner),
    ]);

    const fulfilled = [first, second].filter((result) => result.status === 'fulfilled');
    const rejected = [first, second].filter((result) => result.status === 'rejected');

    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0].reason).toMatchObject({ code: 'ALREADY_VOTED', status: 409 });

    const final = await service.getRequest('req_test_1');
    expect(final.voteCount).toBe(1);
  });

  it('rejects a concurrent duplicate unvote from the same user', async () => {
    const service = createRequestService({
      seed: [makeRequest({ voterIds: [owner.id] })],
      latencyMs: 20,
    });

    const [first, second] = await Promise.allSettled([
      service.unvote('req_test_1', owner),
      service.unvote('req_test_1', owner),
    ]);

    const fulfilled = [first, second].filter((result) => result.status === 'fulfilled');
    const rejected = [first, second].filter((result) => result.status === 'rejected');

    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect(rejected[0].reason).toMatchObject({ code: 'NOT_VOTED', status: 409 });

    const final = await service.getRequest('req_test_1');
    expect(final.voteCount).toBe(0);
  });

  it('requires an authenticated user', async () => {
    const service = makeService([makeRequest()]);
    await expect(service.vote('req_test_1', null)).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
      status: 401,
    });
  });
});
