import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { render, screen } from '@testing-library/react';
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
});
