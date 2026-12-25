import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { Pagination } from './Pagination.jsx';

describe('Pagination', () => {
  it('renders nothing when there is only one page', () => {
    const { container } = render(
      <Pagination meta={{ page: 1, totalPages: 1, total: 3 }} onPageChange={vi.fn()} />,
    );

    expect(container).toBeEmptyDOMElement();
  });

  it('disables Previous on the first page and reports the next page', async () => {
    const user = userEvent.setup();
    const onPageChange = vi.fn();

    render(<Pagination meta={{ page: 1, totalPages: 3, total: 12 }} onPageChange={onPageChange} />);

    expect(screen.getByText(/Page 1 of 3/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Previous' })).toBeDisabled();

    await user.click(screen.getByRole('button', { name: 'Next' }));

    expect(onPageChange).toHaveBeenCalledWith(2);
  });

  it('disables Next on the last page and reports the previous page', async () => {
    const user = userEvent.setup();
    const onPageChange = vi.fn();

    render(<Pagination meta={{ page: 3, totalPages: 3, total: 12 }} onPageChange={onPageChange} />);

    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();

    await user.click(screen.getByRole('button', { name: 'Previous' }));

    expect(onPageChange).toHaveBeenCalledWith(2);
  });
});
