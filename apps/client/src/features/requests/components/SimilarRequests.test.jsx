import { MemoryRouter } from 'react-router-dom';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { SimilarRequests } from './SimilarRequests.jsx';

function renderSimilar(props) {
  return render(
    <MemoryRouter>
      <SimilarRequests courseLabelFor={() => 'SE310 · Database Systems'} {...props} />
    </MemoryRouter>,
  );
}

describe('SimilarRequests', () => {
  it('renders nothing when there are no suggestions', () => {
    const { container } = renderSimilar({ items: [], loading: false, error: null });

    expect(container).toBeEmptyDOMElement();
  });

  it('shows a loading message while suggestions are fetched', () => {
    renderSimilar({ items: [], loading: true, error: null });

    expect(screen.getByText('Checking for similar requests…')).toBeInTheDocument();
  });

  it('lists suggestions with links and vote counts', () => {
    renderSimilar({
      items: [
        {
          id: 'req_1',
          title: 'Existing request',
          status: 'open',
          courseId: 'course_se310',
          voteCount: 2,
          createdAt: '2026-12-01T10:00:00.000Z',
        },
      ],
      loading: false,
      error: null,
    });

    expect(screen.getByRole('link', { name: 'Existing request' })).toHaveAttribute(
      'href',
      '/requests/req_1',
    );
    expect(screen.getByText(/2 votes/)).toBeInTheDocument();
  });

  it('shows an error message', () => {
    renderSimilar({
      items: [],
      loading: false,
      error: 'Could not load similar requests.',
    });

    expect(screen.getByRole('alert')).toHaveTextContent('Could not load similar requests.');
  });
});
