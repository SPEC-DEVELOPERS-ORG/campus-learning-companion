import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { render, screen } from '@testing-library/react';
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

describe('CreateRequestPage', () => {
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
});
