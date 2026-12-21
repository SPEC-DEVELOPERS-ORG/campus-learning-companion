import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { EmptyState } from './EmptyState.jsx';
import { ErrorState } from './ErrorState.jsx';
import { LoadingState } from './LoadingState.jsx';

describe('UI states', () => {
  it('renders loading state', () => {
    render(<LoadingState label="Loading data…" />);
    expect(screen.getByRole('status')).toHaveTextContent('Loading data…');
  });

  it('renders empty state', () => {
    render(<EmptyState title="No items" message="Nothing to show." />);
    expect(screen.getByRole('heading', { name: 'No items' })).toBeInTheDocument();
    expect(screen.getByText('Nothing to show.')).toBeInTheDocument();
  });

  it('renders error state and retry action', () => {
    const onRetry = vi.fn();
    render(<ErrorState title="Oops" message="Failed." onRetry={onRetry} />);
    screen.getByRole('button', { name: 'Try again' }).click();
    expect(onRetry).toHaveBeenCalledOnce();
  });
});
