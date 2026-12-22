import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { RequestDetailsPage } from './RequestDetailsPage.jsx';
import { createRequestService } from '../services/requestService.js';

const auth = vi.hoisted(() => ({
  user: { id: 'user_owner', fullName: 'Owner Student' },
}));

vi.mock('../../../shared/auth/AuthContext.jsx', () => ({
  useAuth: () => ({ user: auth.user }),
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

function renderDetailsPage(service, requestId = 'req_test_1') {
  render(
    <MemoryRouter initialEntries={[`/requests/${requestId}`]}>
      <Routes>
        <Route path="/requests/:id" element={<RequestDetailsPage service={service} />} />
        <Route path="/requests/:id/edit" element={<div>Edit request page</div>} />
        <Route path="/requests" element={<div>Request list page</div>} />
      </Routes>
    </MemoryRouter>,
  );
}

describe('RequestDetailsPage', () => {
  beforeEach(() => {
    auth.user = { id: 'user_owner', fullName: 'Owner Student' };
  });

  it('renders request details and course information', async () => {
    const service = createRequestService({ seed: [makeRequest()], latencyMs: 0 });

    renderDetailsPage(service);

    expect(
      await screen.findByRole('heading', { level: 1, name: 'Need database notes' }),
    ).toBeInTheDocument();
    expect(
      screen.getByText('Detailed description of the missing database notes.'),
    ).toBeInTheDocument();
    expect(screen.getByText('Owner Student')).toBeInTheDocument();
    expect(screen.getByText('SE310 · Database Systems')).toBeInTheDocument();
    expect(screen.getAllByText('Lecture notes').length).toBeGreaterThan(0);
    expect(screen.getAllByText('Open').length).toBeGreaterThan(0);
  });

  it('votes and unvotes on the request', async () => {
    const user = userEvent.setup();
    const service = createRequestService({
      seed: [makeRequest({ voterIds: [] })],
      latencyMs: 0,
    });

    renderDetailsPage(service);

    const voteButton = await screen.findByRole('button', {
      name: /Vote for this request \(0 votes\)/,
    });
    await user.click(voteButton);

    expect(
      await screen.findByRole('button', { name: /Remove your vote \(1 vote\)/ }),
    ).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Remove your vote \(1 vote\)/ }));

    expect(
      await screen.findByRole('button', { name: /Vote for this request \(0 votes\)/ }),
    ).toBeInTheDocument();

    const { data } = await service.listRequests();
    expect(data[0].voteCount).toBe(0);
    expect(data[0].hasVoted).toBe(false);
  });

  it('shows a not-found state for an unknown request', async () => {
    const service = createRequestService({ seed: [], latencyMs: 0 });

    renderDetailsPage(service, 'missing');

    expect(await screen.findByText('Request not found')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to requests' })).toBeInTheDocument();
  });

  it('shows the fulfilled resource id', async () => {
    const service = createRequestService({
      seed: [makeRequest({ status: 'fulfilled', fulfilledResourceId: 'res_5012' })],
      latencyMs: 0,
    });

    renderDetailsPage(service);

    expect(await screen.findByText('Fulfilled resource')).toBeInTheDocument();
    expect(screen.getByText('res_5012')).toBeInTheDocument();
  });

  it('offers an edit action to the owner of an open request', async () => {
    const user = userEvent.setup();
    const service = createRequestService({ seed: [makeRequest()], latencyMs: 0 });

    renderDetailsPage(service);

    const editLink = await screen.findByRole('link', { name: 'Edit request' });
    expect(editLink).toHaveAttribute('href', '/requests/req_test_1/edit');

    await user.click(editLink);

    expect(await screen.findByText('Edit request page')).toBeInTheDocument();
  });

  it('does not offer editing to a non-owner', async () => {
    auth.user = { id: 'user_other', fullName: 'Other Student' };
    const service = createRequestService({ seed: [makeRequest()], latencyMs: 0 });

    renderDetailsPage(service);

    await screen.findByRole('heading', { level: 1, name: 'Need database notes' });
    expect(screen.queryByRole('link', { name: 'Edit request' })).not.toBeInTheDocument();
    expect(screen.queryByText('Editing unavailable')).not.toBeInTheDocument();
  });

  it('explains that a closed request cannot be edited', async () => {
    const service = createRequestService({
      seed: [makeRequest({ status: 'closed' })],
      latencyMs: 0,
    });

    renderDetailsPage(service);

    expect(await screen.findByText('Editing unavailable')).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Edit request' })).not.toBeInTheDocument();
  });
});
