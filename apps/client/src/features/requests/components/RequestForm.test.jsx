import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { RequestForm } from './RequestForm.jsx';

const baseProps = {
  values: { title: '', description: '', courseId: '', wantedType: '' },
  errors: {},
  onChange: vi.fn(),
  onSubmit: (event) => event.preventDefault(),
  onCancel: vi.fn(),
  courseOptions: [{ id: 'course_se310', code: 'SE310', title: 'Database Systems' }],
  typeOptions: [{ value: 'notes', label: 'Lecture notes' }],
};

describe('RequestForm', () => {
  it('marks all mandatory controls as required while keeping noValidate for custom validation', () => {
    const { container } = render(<RequestForm {...baseProps} />);

    expect(container.querySelector('form')).toHaveAttribute('novalidate');
    expect(screen.getByLabelText(/Request title/i)).toBeRequired();
    expect(screen.getByLabelText(/Description/i)).toBeRequired();
    expect(screen.getByLabelText(/Course/i)).toBeRequired();
    expect(screen.getByLabelText(/Wanted resource type/i)).toBeRequired();
  });

  it('keeps custom validation active for an empty form', async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();
    render(<RequestForm {...baseProps} onSubmit={onSubmit} />);

    await user.click(screen.getByRole('button', { name: 'Submit request' }));

    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it('only marks title and description as required in edit mode', () => {
    render(<RequestForm {...baseProps} showCourseAndType={false} />);

    expect(screen.getByLabelText(/Request title/i)).toBeRequired();
    expect(screen.getByLabelText(/Description/i)).toBeRequired();
    expect(screen.queryByLabelText(/Course/i)).not.toBeInTheDocument();
    expect(screen.queryByLabelText(/Wanted resource type/i)).not.toBeInTheDocument();
  });
});
