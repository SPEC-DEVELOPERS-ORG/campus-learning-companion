import { MemoryRouter } from 'react-router-dom';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { RegisterPage } from './RegisterPage.jsx';

function renderPage() {
  render(
    <MemoryRouter>
      <RegisterPage />
    </MemoryRouter>,
  );
}

describe('RegisterPage password confirmation', () => {
  it('clears the mismatch error when the password is changed to match', async () => {
    const user = userEvent.setup();
    renderPage();

    await user.type(screen.getByLabelText(/^Full name/), 'Test Student');
    await user.type(screen.getByLabelText(/^University email/), 'student@ju.edu.et');
    await user.type(screen.getByLabelText(/^Password/), 'Password123');
    await user.type(screen.getByLabelText(/^Confirm password/), 'OtherPass123');
    await user.click(screen.getByRole('button', { name: 'Create account' }));

    expect(await screen.findByText('Passwords do not match.')).toBeInTheDocument();

    const passwordInput = screen.getByLabelText(/^Password/);
    await user.clear(passwordInput);
    await user.type(passwordInput, 'OtherPass123');

    expect(screen.queryByText('Passwords do not match.')).not.toBeInTheDocument();
    expect(screen.getByLabelText(/^Confirm password/)).toHaveAttribute('aria-invalid', 'false');

    await user.click(screen.getByRole('button', { name: 'Create account' }));
    expect(await screen.findByText('Form validated (UI preview)')).toBeInTheDocument();
  });

  it('keeps unrelated validation errors when the password changes', async () => {
    const user = userEvent.setup();
    renderPage();

    await user.type(screen.getByLabelText(/^Password/), 'Password123');
    await user.type(screen.getByLabelText(/^Confirm password/), 'OtherPass123');
    await user.click(screen.getByRole('button', { name: 'Create account' }));

    expect(await screen.findByText('Full name is required.')).toBeInTheDocument();

    const passwordInput = screen.getByLabelText(/^Password/);
    await user.clear(passwordInput);
    await user.type(passwordInput, 'OtherPass123');

    expect(screen.queryByText('Passwords do not match.')).not.toBeInTheDocument();
    expect(screen.getByText('Full name is required.')).toBeInTheDocument();
    expect(screen.getByText('Email is required.')).toBeInTheDocument();
  });
});
