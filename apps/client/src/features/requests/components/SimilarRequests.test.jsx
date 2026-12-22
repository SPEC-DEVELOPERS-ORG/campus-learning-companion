import { MemoryRouter } from 'react-router-dom';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { SimilarRequests } from './SimilarRequests.jsx';
import { downloadResourceFile } from '../utils/resourceLinks.js';

vi.mock('../utils/resourceLinks.js', async (importOriginal) => {
  const actual = await importOriginal();
  return { ...actual, downloadResourceFile: vi.fn().mockResolvedValue(undefined) };
});

function makeRequest(overrides = {}) {
  return {
    id: 'req_1',
    title: 'Existing request',
    status: 'open',
    courseId: 'course_se310',
    voteCount: 2,
    createdAt: '2026-12-01T10:00:00.000Z',
    ...overrides,
  };
}

function makeResource(overrides = {}) {
  return {
    id: 'res_1',
    title: 'Database book',
    type: 'book',
    courseId: 'course_se310',
    externalUrl: null,
    downloadPath: '/resources/res_1/file',
    ...overrides,
  };
}

function renderSimilar(props = {}) {
  return render(
    <MemoryRouter>
      <SimilarRequests courseLabelFor={() => 'SE310 · Database Systems'} {...props} />
    </MemoryRouter>,
  );
}

describe('SimilarRequests', () => {
  it('shows a loading message while the search runs', () => {
    renderSimilar({ loading: true });

    expect(
      screen.getByText('Checking for similar requests and resources…'),
    ).toBeInTheDocument();
  });

  it('shows an error message', () => {
    renderSimilar({ error: 'Could not load similar requests.' });

    expect(screen.getByRole('alert')).toHaveTextContent('Could not load similar requests.');
  });

  it('shows an empty message for each category', () => {
    renderSimilar({ similarRequests: [], existingResources: [] });

    expect(screen.getByText('No similar requests found.')).toBeInTheDocument();
    expect(screen.getByText('No existing resources found.')).toBeInTheDocument();
  });

  it('renders similar requests when there are no existing resources', () => {
    renderSimilar({ similarRequests: [makeRequest()], existingResources: [] });

    expect(screen.getByRole('link', { name: 'Existing request' })).toHaveAttribute(
      'href',
      '/requests/req_1',
    );
    expect(screen.getByText(/2 votes/)).toBeInTheDocument();
    expect(screen.getByText('No existing resources found.')).toBeInTheDocument();
  });

  it('renders existing resources when there are no similar requests', () => {
    renderSimilar({ similarRequests: [], existingResources: [makeResource()] });

    expect(screen.getByText('Database book')).toBeInTheDocument();
    expect(screen.getByText(/Book ·/)).toBeInTheDocument();
    expect(screen.getByText('No similar requests found.')).toBeInTheDocument();
  });

  it('opens a video resource through a safe external link', () => {
    renderSimilar({
      existingResources: [
        makeResource({ type: 'video', externalUrl: 'https://example.com/lecture' }),
      ],
    });

    const link = screen.getByRole('link', { name: 'Watch video' });
    expect(link).toHaveAttribute('href', 'https://example.com/lecture');
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  });

  it('does not render an unsafe video URL', () => {
    renderSimilar({
      existingResources: [makeResource({ type: 'video', externalUrl: 'javascript:alert(1)' })],
    });

    expect(screen.queryByRole('link', { name: 'Watch video' })).not.toBeInTheDocument();
    expect(screen.getByText('Video link unavailable.')).toBeInTheDocument();
  });

  it('downloads a file-backed resource through the authenticated helper', async () => {
    const user = userEvent.setup();
    renderSimilar({
      existingResources: [makeResource({ downloadPath: '/resources/res_9/file' })],
    });

    await user.click(screen.getByRole('button', { name: 'Download file' }));

    await waitFor(() =>
      expect(downloadResourceFile).toHaveBeenCalledWith('/resources/res_9/file', 'Database book'),
    );
  });

  it('displays at most five items per category', () => {
    const similarRequests = Array.from({ length: 7 }, (_, index) =>
      makeRequest({ id: `req_${index}`, title: `Request ${index}` }),
    );
    const existingResources = Array.from({ length: 7 }, (_, index) =>
      makeResource({ id: `res_${index}`, title: `Resource ${index}` }),
    );

    renderSimilar({ similarRequests, existingResources });

    expect(screen.getAllByRole('link', { name: /^Request \d/ })).toHaveLength(5);
    expect(screen.getAllByText(/^Resource \d/)).toHaveLength(5);
  });
});
