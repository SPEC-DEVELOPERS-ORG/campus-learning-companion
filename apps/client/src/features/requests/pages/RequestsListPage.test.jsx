import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { RequestsListPage } from './RequestsListPage.jsx';
import { createRequestService } from '../services/requestService.js';
import { AppError } from '../../../shared/utils/errors.js';

vi.mock('../../../shared/auth/AuthContext.jsx', () => ({
  useAuth: () => ({ user: { id: 'user_viewer', fullName: 'Viewer Student' } }),
}));

function makeRequest(overrides = {}) {
  return {
    id: 'req_test_1',
    title: 'Need database notes',
    description: 'Detailed description of the missing database notes.',
    courseId: 'course_se310',
    wantedType: 'notes',
    status: 'open',
    requester: { id: 'user_owner', fullName: 'Owner Student' },
    voterIds: [],
    fulfilledResourceId: null,
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-01T10:00:00.000Z',
    ...overrides,
  };
}

function renderListPage(service, initialEntries = ['/requests']) {
  render(
    <MemoryRouter initialEntries={initialEntries}>
      <Routes>
        <Route path="/requests" element={<RequestsListPage service={service} />} />
        <Route path="/requests/create" element={<div>Create request page</div>} />
        <Route path="/requests/:id" element={<div>Request detail page</div>} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('RequestsListPage', () => {
  it('renders the requests returned by the service', async () => {
    const service = createRequestService({
      seed: [
        makeRequest({ id: 'req_a', title: 'Database notes' }),
        makeRequest({ id: 'req_b', title: 'Python exercises', courseId: 'course_cs101' }),
      ],
      latencyMs: 0,
    });

    renderListPage(service);

    const titleLink = await screen.findByRole('link', { name: 'Database notes' });
    expect(titleLink).toBeInTheDocument();
    expect(screen.getByText('Python exercises')).toBeInTheDocument();
    const card = titleLink.closest('article');
    expect(within(card).getByText('SE310 · Database Systems')).toBeInTheDocument();
  });

  it('shows the empty state when there are no requests', async () => {
    const service = createRequestService({ seed: [], latencyMs: 0 });

    renderListPage(service);

    expect(await screen.findByText('No requests found')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Create a request' })).toBeInTheDocument();
  });

  it('filters the list by search term', async () => {
    const user = userEvent.setup();
    const service = createRequestService({
      seed: [
        makeRequest({ id: 'req_a', title: 'Database notes' }),
        makeRequest({ id: 'req_b', title: 'Python exercises', courseId: 'course_cs101' }),
      ],
      latencyMs: 0,
    });

    renderListPage(service);
    await screen.findByText('Database notes');

    await user.type(screen.getByLabelText(/Search requests by title/i), 'python');
    await user.click(screen.getByRole('button', { name: 'Search' }));

    expect(await screen.findByText('Python exercises')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText('Database notes')).not.toBeInTheDocument());
  });

  it('filters by course and status', async () => {
    const user = userEvent.setup();
    const service = createRequestService({
      seed: [
        makeRequest({ id: 'req_a', title: 'Database notes', courseId: 'course_se310' }),
        makeRequest({ id: 'req_b', title: 'Python exercises', courseId: 'course_cs101' }),
        makeRequest({
          id: 'req_c',
          title: 'Database slides',
          courseId: 'course_se310',
          status: 'fulfilled',
        }),
      ],
      latencyMs: 0,
    });

    renderListPage(service);
    await screen.findByText('Database notes');

    await user.selectOptions(screen.getByLabelText('Course'), 'course_cs101');
    expect(await screen.findByText('Python exercises')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText('Database notes')).not.toBeInTheDocument());

    await user.selectOptions(screen.getByLabelText('Course'), '');
    await screen.findByText('Database notes');
    await user.selectOptions(screen.getByLabelText('Status'), 'fulfilled');

    expect(await screen.findByText('Database slides')).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText('Database notes')).not.toBeInTheDocument());
  });

  it('paginates results', async () => {
    const user = userEvent.setup();
    const seed = Array.from({ length: 7 }, (_, index) =>
      makeRequest({
        id: `req_${index + 1}`,
        title: `Request number ${index + 1}`,
        createdAt: `2026-12-0${index + 1}T10:00:00.000Z`,
      }),
    );
    const service = createRequestService({ seed, latencyMs: 0 });

    renderListPage(service);

    expect(await screen.findByText(/Page 1 of 2/)).toBeInTheDocument();
    expect(screen.getByText('Request number 7')).toBeInTheDocument();
    expect(screen.queryByText('Request number 1')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Next' }));

    expect(await screen.findByText(/Page 2 of 2/)).toBeInTheDocument();
    expect(await screen.findByText('Request number 1')).toBeInTheDocument();
  });

  it('shows an error state and retries the request', async () => {
    const user = userEvent.setup();
    const listRequests = vi
      .fn()
      .mockRejectedValueOnce(
        new AppError('Could not load requests.', { code: 'SERVER_ERROR', status: 500 }),
      )
      .mockResolvedValueOnce({
        data: [makeRequest({ id: 'req_a', title: 'Recovered request' })],
        meta: { page: 1, limit: 6, total: 1, totalPages: 1 },
      });
    const service = {
      listCourses: async () => ({ data: [] }),
      listRequests,
    };

    renderListPage(service);

    expect(await screen.findByRole('alert')).toHaveTextContent('Could not load requests.');

    await user.click(screen.getByRole('button', { name: 'Try again' }));

    expect(await screen.findByText('Recovered request')).toBeInTheDocument();
    expect(listRequests).toHaveBeenCalledTimes(2);
  });

  it('clears an unsubmitted search draft when the empty-state Clear filters action is used', async () => {
    const user = userEvent.setup();
    const service = createRequestService({
      seed: [
        makeRequest({ id: 'req_a', title: 'Database notes', courseId: 'course_se310', status: 'open' }),
      ],
      latencyMs: 0,
    });

    // Apply a status filter that yields no results (empty state shows Clear filters action),
    // but do NOT apply any search. Then type an unsubmitted draft and clear via empty-state action.
    renderListPage(service);
    await screen.findByText('Database notes');

    await user.selectOptions(screen.getByLabelText('Status'), 'closed');
    expect(await screen.findByText('No requests found')).toBeInTheDocument();

    const searchInput = screen.getByLabelText(/Search requests by title/i);
    await user.type(searchInput, 'draft-not-applied');
    expect(searchInput).toHaveValue('draft-not-applied');

    // There are two "Clear filters" controls (filters bar + empty-state action).
    // Trigger the empty-state action specifically.
    const clearButtons = screen.getAllByRole('button', { name: 'Clear filters' });
    await user.click(clearButtons[clearButtons.length - 1]);

    await screen.findByText('Database notes');
    expect(screen.getByLabelText(/Search requests by title/i)).toHaveValue('');
  });

  it('preserves an unsubmitted search draft when course or status filters change', async () => {
    const user = userEvent.setup();
    const service = createRequestService({
      seed: [
        makeRequest({ id: 'req_a', title: 'Database notes', courseId: 'course_se310' }),
        makeRequest({ id: 'req_b', title: 'Python exercises', courseId: 'course_cs101' }),
      ],
      latencyMs: 0,
    });

    renderListPage(service);
    await screen.findByText('Database notes');

    const searchInput = screen.getByLabelText(/Search requests by title/i);
    await user.type(searchInput, 'draft text');

    // Changing course/status should not wipe the unsubmitted draft.
    await user.selectOptions(screen.getByLabelText('Course'), 'course_cs101');
    expect(await screen.findByText('Python exercises')).toBeInTheDocument();
    expect(screen.getByLabelText(/Search requests by title/i)).toHaveValue('draft text');

    await user.selectOptions(screen.getByLabelText('Status'), 'open');
    expect(screen.getByLabelText(/Search requests by title/i)).toHaveValue('draft text');
  });
});
