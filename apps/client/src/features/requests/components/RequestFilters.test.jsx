import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { RequestFilters } from './RequestFilters.jsx';

function renderFilters(overrides = {}) {
  const handlers = {
    onSearch: vi.fn(),
    onChangeCourse: vi.fn(),
    onChangeStatus: vi.fn(),
    onClear: vi.fn(),
  };

  render(
    <RequestFilters
      search=""
      courseId=""
      status=""
      courses={[{ id: 'course_se310', code: 'SE310', title: 'Database Systems' }]}
      hasActiveFilters={false}
      {...handlers}
      {...overrides}
    />,
  );

  return handlers;
}

describe('RequestFilters', () => {
  it('submits the trimmed search term', async () => {
    const user = userEvent.setup();
    const { onSearch } = renderFilters();

    await user.type(screen.getByLabelText(/Search requests by title/i), '  database  ');
    await user.click(screen.getByRole('button', { name: 'Search' }));

    expect(onSearch).toHaveBeenCalledWith('database');
  });

  it('reports course and status changes immediately', async () => {
    const user = userEvent.setup();
    const { onChangeCourse, onChangeStatus } = renderFilters();

    await user.selectOptions(screen.getByLabelText('Course'), 'course_se310');
    await user.selectOptions(screen.getByLabelText('Status'), 'open');

    expect(onChangeCourse).toHaveBeenCalledWith('course_se310');
    expect(onChangeStatus).toHaveBeenCalledWith('open');
  });

  it('hides the clear action when no filters are active', () => {
    renderFilters();

    expect(screen.queryByRole('button', { name: 'Clear filters' })).not.toBeInTheDocument();
  });

  it('clears active filters', async () => {
    const user = userEvent.setup();
    const { onClear } = renderFilters({ search: 'database', hasActiveFilters: true });

    await user.click(screen.getByRole('button', { name: 'Clear filters' }));

    expect(onClear).toHaveBeenCalledTimes(1);
  });

  it('clears the local search draft when clearing filters', async () => {
    const user = userEvent.setup();
    const { onClear } = renderFilters({ search: 'database', hasActiveFilters: true });

    const input = screen.getByLabelText(/Search requests by title/i);
    await user.clear(input);
    await user.type(input, 'unsaved draft');

    await user.click(screen.getByRole('button', { name: 'Clear filters' }));

    expect(input).toHaveValue('');
    expect(onClear).toHaveBeenCalledTimes(1);
  });
});
