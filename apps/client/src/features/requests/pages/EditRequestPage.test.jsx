import { StrictMode } from 'react';
import { MemoryRouter, Route, Routes, useNavigate } from 'react-router-dom';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { EditRequestPage } from './EditRequestPage.jsx';
import { createRequestService } from '../services/requestService.js';

vi.mock('../../../shared/auth/AuthContext.jsx', () => ({
  useAuth: () => ({ user: { id: 'user_owner', fullName: 'Owner Student' } }),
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

function deferred() {
  let resolve;
  const promise = new Promise((r) => { resolve = r; });
  return { promise, resolve };
}

function renderEditPage(seed, requestId) {
  const service = createRequestService({ seed, latencyMs: 0 });
  return render(
    <MemoryRouter initialEntries={[`/requests/${requestId}/edit`]}>
      <Routes>
        <Route path="/requests/:id/edit" element={<EditRequestPage service={service} />} />
        <Route path="/requests/:id" element={<div>Request detail page</div>} />
        <Route path="/requests" element={<div>Request list page</div>} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('EditRequestPage guard', () => {
  it('shows the edit form to the owner of an open request', async () => {
    renderEditPage([makeRequest()], 'req_test_1');

    expect(await screen.findByLabelText(/Request title/i)).toHaveValue('Need database notes');
  });

  it('does not show the edit form for requests owned by someone else', async () => {
    renderEditPage([makeRequest({ requester: { id: 'user_other', fullName: 'Other Student' } })], 'req_test_1');

    expect(await screen.findByText(/only edit requests that you created/i)).toBeInTheDocument();
    expect(screen.queryByLabelText(/Request title/i)).not.toBeInTheDocument();
  });

  it('does not show the edit form for closed requests', async () => {
    renderEditPage([makeRequest({ status: 'closed' })], 'req_test_1');

    expect(await screen.findByText(/no longer open/i)).toBeInTheDocument();
    expect(screen.queryByLabelText(/Request title/i)).not.toBeInTheDocument();
  });

  it('redirects to the detail page after a successful save when still mounted', async () => {
    const user = userEvent.setup();
    const service = createRequestService({ seed: [makeRequest()], latencyMs: 0 });

    render(
      <MemoryRouter initialEntries={['/requests/req_test_1/edit']}>
        <Routes>
          <Route path="/requests/:id/edit" element={<EditRequestPage service={service} />} />
          <Route path="/requests/:id" element={<div>Request detail page</div>} />
        </Routes>
      </MemoryRouter>,
    );

    const title = await screen.findByLabelText(/Request title/i);
    await user.clear(title);
    await user.type(title, 'Updated database notes');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    expect(await screen.findByText('Request detail page')).toBeInTheDocument();
  });

  it('does not redirect after unmount when save resolves late', async () => {
    const user = userEvent.setup();
    const pending = deferred();
    const service = {
      listCourses: async () => ({ data: [{ id: 'course_se310', code: 'SE310', title: 'Database Systems' }] }),
      getRequest: async () => makeRequest(),
      updateRequest: vi.fn().mockReturnValue(pending.promise),
    };

    // Render with an extra leave button so we can navigate away while submitting.
    function EditRouteWithLeave() {
      const navigate = useNavigate();
      return (
        <div>
          <EditRequestPage service={service} />
          <button type="button" onClick={() => navigate('/other')}>
            Leave page
          </button>
        </div>
      );
    }

    render(
      <MemoryRouter initialEntries={['/requests/req_test_1/edit']}>
        <Routes>
          <Route path="/requests/:id/edit" element={<EditRouteWithLeave />} />
          <Route path="/requests/:id" element={<div>Request detail page</div>} />
          <Route path="/other" element={<div>Other page</div>} />
        </Routes>
      </MemoryRouter>,
    );

    await screen.findByLabelText(/Request title/i);
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    // Navigate away before the update resolves.
    await user.click(screen.getByRole('button', { name: 'Leave page' }));
    expect(await screen.findByText('Other page')).toBeInTheDocument();

    await act(async () => {
      pending.resolve(makeRequest({ title: 'Updated database notes' }));
    });

    // Should remain on the other page; no redirect to the detail page.
    expect(screen.getByText('Other page')).toBeInTheDocument();
    expect(screen.queryByText('Request detail page')).not.toBeInTheDocument();
  });

  it('redirects on successful save in StrictMode', async () => {
    const user = userEvent.setup();
    const service = createRequestService({ seed: [makeRequest()], latencyMs: 0 });

    render(
      <StrictMode>
        <MemoryRouter initialEntries={['/requests/req_test_1/edit']}>
          <Routes>
            <Route path="/requests/:id/edit" element={<EditRequestPage service={service} />} />
            <Route path="/requests/:id" element={<div>Request detail page</div>} />
          </Routes>
        </MemoryRouter>
      </StrictMode>,
    );

    const title = await screen.findByLabelText(/Request title/i);
    await user.clear(title);
    await user.type(title, 'Updated database notes');
    await user.click(screen.getByRole('button', { name: 'Save changes' }));

    expect(await screen.findByText('Request detail page')).toBeInTheDocument();
  });

  it('shows errors and allows retrying in StrictMode', async () => {
    const user = userEvent.setup();
    const updateRequest = vi
      .fn()
      .mockRejectedValueOnce(new Error('Server unavailable'))
      .mockResolvedValueOnce(makeRequest({ title: 'Updated database notes' }));
    const service = {
      listCourses: async () => ({ data: [{ id: 'course_se310', code: 'SE310', title: 'Database Systems' }] }),
      getRequest: async () => makeRequest(),
      updateRequest,
    };

    render(
      <StrictMode>
        <MemoryRouter initialEntries={['/requests/req_test_1/edit']}>
          <Routes>
            <Route path="/requests/:id/edit" element={<EditRequestPage service={service} />} />
            <Route path="/requests/:id" element={<div>Request detail page</div>} />
          </Routes>
        </MemoryRouter>
      </StrictMode>,
    );

    const title = await screen.findByLabelText(/Request title/i);
    await user.clear(title);
    await user.type(title, 'Updated database notes');

    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Server unavailable');

    await user.click(screen.getByRole('button', { name: 'Save changes' }));
    expect(await screen.findByText('Request detail page')).toBeInTheDocument();
    expect(updateRequest).toHaveBeenCalledTimes(2);
  });
});
