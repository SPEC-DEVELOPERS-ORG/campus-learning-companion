import { StrictMode } from 'react';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { CreateRequestPage } from './CreateRequestPage.jsx';
import { createRequestService } from '../services/requestService.js';

vi.mock('../../../shared/auth/AuthContext.jsx', () => ({
  useAuth: () => ({ user: { id: 'user_creator', fullName: 'Creator Student' } }),
}));

function renderCreatePage() {
  const service = createRequestService({ seed: [], latencyMs: 0 });
  render(
    <MemoryRouter initialEntries={['/requests/create']}>
      <Routes>
        <Route path="/requests/create" element={<CreateRequestPage service={service} />} />
        <Route path="/requests/:id" element={<div>Request detail page</div>} />
        <Route path="/requests" element={<div>Request list page</div>} />
      </Routes>
    </MemoryRouter>,
  );
  return service;
}

function renderWithService(service) {
  render(
    <MemoryRouter initialEntries={['/requests/create']}>
      <Routes>
        <Route path="/requests/create" element={<CreateRequestPage service={service} />} />
        <Route path="/requests/:id" element={<div>Request detail page</div>} />
        <Route path="/requests" element={<div>Request list page</div>} />
      </Routes>
    </MemoryRouter>,
  );
  return service;
}

function makeStubService(overrides = {}) {
  return {
    listCourses: async () => ({
      data: [{ id: 'course_se310', code: 'SE310', title: 'Database Systems' }],
    }),
    getSimilarRequests: vi.fn().mockResolvedValue({ similarRequests: [], existingResources: [] }),
    createRequest: vi.fn(),
    ...overrides,
  };
}

function deferred() {
  let resolve;
  const promise = new Promise((promiseResolve) => {
    resolve = promiseResolve;
  });
  return { promise, resolve };
}

function similarView(overrides = {}) {
  return {
    id: 'req_2',
    title: 'Similar request',
    status: 'open',
    courseId: 'course_se310',
    voteCount: 1,
    createdAt: '2026-12-01T10:00:00.000Z',
    ...overrides,
  };
}

describe('CreateRequestPage', () => {
  it('explains that creation uses mock storage while similarity searches reach the backend', () => {
    renderWithService(makeStubService());

    expect(screen.getByText('Demonstration data')).toBeInTheDocument();
    const notice = screen.getByText(/temporary in-memory mock storage/i);
    expect(notice).toBeInTheDocument();
    expect(notice).toHaveTextContent(/Similarity searches send your title, course, and resource type to the backend/i);
    expect(notice).not.toHaveTextContent(/Nothing is sent to the backend yet/i);
  });

  it('shows validation errors when submitting an empty form', async () => {
    const user = userEvent.setup();
    renderCreatePage();

    await user.click(screen.getByRole('button', { name: 'Create request' }));

    expect(await screen.findByText('Title is required.')).toBeInTheDocument();
    expect(screen.getByText('Description is required.')).toBeInTheDocument();
    expect(screen.getByText('Select a course.')).toBeInTheDocument();
    expect(screen.getByText('Select the resource type you need.')).toBeInTheDocument();
  });

  it('creates a request and navigates to its details page', async () => {
    const user = userEvent.setup();
    const service = renderCreatePage();

    await user.type(screen.getByLabelText(/Request title/i), 'Need database notes');
    await user.type(
      screen.getByLabelText(/Description/i),
      'Chapter summaries for normalization would help a lot.',
    );
    await user.selectOptions(await screen.findByLabelText(/Course/i), 'course_se310');
    await user.selectOptions(screen.getByLabelText(/Wanted resource type/i), 'notes');
    await user.click(screen.getByRole('button', { name: 'Create request' }));

    expect(await screen.findByText('Request detail page')).toBeInTheDocument();

    const { data } = await service.listRequests();
    expect(data).toHaveLength(1);
    expect(data[0].title).toBe('Need database notes');
    expect(data[0].requester.id).toBe('user_creator');
  });

  it('does not search before the title is long enough', async () => {
    const user = userEvent.setup();
    const service = makeStubService();
    renderWithService(service);

    await user.type(screen.getByLabelText(/Request title/i), 'ab');
    await new Promise((resolve) => setTimeout(resolve, 500));

    expect(service.getSimilarRequests).not.toHaveBeenCalled();
  });

  it('passes q, courseId and wantedType to the similar search', async () => {
    const user = userEvent.setup();
    const service = makeStubService();
    renderWithService(service);

    await user.type(screen.getByLabelText(/Request title/i), 'Database notes');
    await user.selectOptions(await screen.findByLabelText(/Course/i), 'course_se310');
    await user.selectOptions(screen.getByLabelText(/Wanted resource type/i), 'notes');

    await waitFor(
      () =>
        expect(service.getSimilarRequests).toHaveBeenLastCalledWith(
          expect.objectContaining({
            q: 'Database notes',
            courseId: 'course_se310',
            wantedType: 'notes',
          }),
        ),
      { timeout: 2000 },
    );
  });

  it('renders similar requests and existing resources independently', async () => {
    const user = userEvent.setup();
    const service = makeStubService({
      getSimilarRequests: vi.fn().mockResolvedValue({
        similarRequests: [similarView()],
        existingResources: [
          {
            id: 'res_9',
            requestId: 'req_2',
            title: 'Existing resource',
            courseId: 'course_se310',
            wantedType: 'book',
          },
        ],
      }),
    });
    renderWithService(service);

    await user.type(screen.getByLabelText(/Request title/i), 'Database notes');

    expect(await screen.findByText('Similar request')).toBeInTheDocument();
    expect(screen.getByText('Existing resource')).toBeInTheDocument();
  });

  it('ignores a stale similar response', async () => {
    const user = userEvent.setup();
    const first = deferred();
    const second = deferred();
    const getSimilarRequests = vi
      .fn()
      .mockReturnValueOnce(first.promise)
      .mockReturnValueOnce(second.promise);
    renderWithService(makeStubService({ getSimilarRequests }));

    const title = screen.getByLabelText(/Request title/i);
    await user.type(title, 'Database notes');
    await waitFor(() => expect(getSimilarRequests).toHaveBeenCalledTimes(1), { timeout: 2000 });

    await user.clear(title);
    await user.type(title, 'Python exercises');
    await waitFor(() => expect(getSimilarRequests).toHaveBeenCalledTimes(2), { timeout: 2000 });

    await act(async () => {
      second.resolve({
        similarRequests: [similarView({ id: 'req_new', title: 'Newest result' })],
        existingResources: [],
      });
    });
    expect(await screen.findByText('Newest result')).toBeInTheDocument();

    await act(async () => {
      first.resolve({
        similarRequests: [similarView({ id: 'req_old', title: 'Stale result' })],
        existingResources: [],
      });
    });

    expect(screen.queryByText('Stale result')).not.toBeInTheDocument();
    expect(screen.getByText('Newest result')).toBeInTheDocument();
  });

  it('does not redirect after unmount when submission resolves late', async () => {
    const user = userEvent.setup();
    const pending = deferred();
    const service = makeStubService({
      createRequest: vi.fn().mockReturnValue(pending.promise),
    });

    function CreateRoute() {
      const navigate = useNavigate();
      return (
        <div>
          <CreateRequestPage service={service} />
          <button type="button" onClick={() => navigate('/other')}>
            Leave page
          </button>
        </div>
      );
    }

    render(
      <MemoryRouter initialEntries={['/requests/create']}>
        <Routes>
          <Route path="/requests/create" element={<CreateRoute />} />
          <Route path="/requests/:id" element={<div>Request detail page</div>} />
          <Route path="/other" element={<div>Other page</div>} />
        </Routes>
      </MemoryRouter>,
    );

    await user.type(screen.getByLabelText(/Request title/i), 'Need database notes');
    await user.type(
      screen.getByLabelText(/Description/i),
      'Chapter summaries for normalization would help a lot.',
    );
    await user.selectOptions(await screen.findByLabelText(/Course/i), 'course_se310');
    await user.selectOptions(screen.getByLabelText(/Wanted resource type/i), 'notes');
    await user.click(screen.getByRole('button', { name: 'Create request' }));

    // Navigate away before the request resolves.
    await user.click(screen.getByRole('button', { name: 'Leave page' }));
    expect(await screen.findByText('Other page')).toBeInTheDocument();

    await act(async () => {
      pending.resolve({ id: 'req_new' });
    });

    // Should remain on the other page; no redirect to the detail page.
    expect(screen.getByText('Other page')).toBeInTheDocument();
    expect(screen.queryByText('Request detail page')).not.toBeInTheDocument();
  });

  it('navigates on success in StrictMode', async () => {
    const user = userEvent.setup();
    const service = makeStubService({
      createRequest: vi.fn().mockResolvedValue({ id: 'req_new' }),
    });

    render(
      <StrictMode>
        <MemoryRouter initialEntries={['/requests/create']}>
          <Routes>
            <Route path="/requests/create" element={<CreateRequestPage service={service} />} />
            <Route path="/requests/:id" element={<div>Request detail page</div>} />
          </Routes>
        </MemoryRouter>
      </StrictMode>,
    );

    await user.type(screen.getByLabelText(/Request title/i), 'Need database notes');
    await user.type(
      screen.getByLabelText(/Description/i),
      'Chapter summaries for normalization would help a lot.',
    );
    await user.selectOptions(await screen.findByLabelText(/Course/i), 'course_se310');
    await user.selectOptions(screen.getByLabelText(/Wanted resource type/i), 'notes');
    await user.click(screen.getByRole('button', { name: 'Create request' }));

    expect(await screen.findByText('Request detail page')).toBeInTheDocument();
  });

  it('shows errors and allows retrying in StrictMode', async () => {
    const user = userEvent.setup();
    const service = makeStubService({
      createRequest: vi
        .fn()
        .mockRejectedValueOnce(new Error('Server unavailable'))
        .mockResolvedValueOnce({ id: 'req_new' }),
    });

    render(
      <StrictMode>
        <MemoryRouter initialEntries={['/requests/create']}>
          <Routes>
            <Route path="/requests/create" element={<CreateRequestPage service={service} />} />
            <Route path="/requests/:id" element={<div>Request detail page</div>} />
          </Routes>
        </MemoryRouter>
      </StrictMode>,
    );

    await user.type(screen.getByLabelText(/Request title/i), 'Need database notes');
    await user.type(
      screen.getByLabelText(/Description/i),
      'Chapter summaries for normalization would help a lot.',
    );
    await user.selectOptions(await screen.findByLabelText(/Course/i), 'course_se310');
    await user.selectOptions(screen.getByLabelText(/Wanted resource type/i), 'notes');

    await user.click(screen.getByRole('button', { name: 'Create request' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Server unavailable');

    await user.click(screen.getByRole('button', { name: 'Create request' }));
    expect(await screen.findByText('Request detail page')).toBeInTheDocument();
    expect(service.createRequest).toHaveBeenCalledTimes(2);
  });
});
