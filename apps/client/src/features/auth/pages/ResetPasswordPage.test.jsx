import { MemoryRouter } from 'react-router-dom';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { ResetPasswordPage } from './ResetPasswordPage.jsx';

vi.mock('../services/authService.js', () => ({
  resetPassword: vi.fn().mockResolvedValue({ message: 'Password reset successful.' }),
}));

function renderPage(entry = '/reset-password?token=reset-token') {
  render(
    <MemoryRouter initialEntries={[entry]}>
      <ResetPasswordPage />
    </MemoryRouter>,
  );
}

describe('ResetPasswordPage password confirmation', () => {
  it('clears the mismatch error when the new password is changed to match', async () => {
    const user = userEvent.setup();
    renderPage();

    await user.type(screen.getByLabelText(/^New password/), 'Password123');
    await user.type(screen.getByLabelText(/^Confirm new password/), 'OtherPass123');
    await user.click(screen.getByRole('button', { name: 'Update password' }));

    expect(await screen.findByText('Passwords do not match.')).toBeInTheDocument();

    const passwordInput = screen.getByLabelText(/^New password/);
    await user.clear(passwordInput);
    await user.type(passwordInput, 'OtherPass123');

    expect(screen.queryByText('Passwords do not match.')).not.toBeInTheDocument();
    expect(screen.getByLabelText(/^Confirm new password/)).toHaveAttribute(
      'aria-invalid',
      'false',
    );

    await user.click(screen.getByRole('button', { name: 'Update password' }));
    expect(await screen.findByText('Password updated')).toBeInTheDocument();
  });

  it('still enforces the provisional minimum password length', async () => {
    const user = userEvent.setup();
    renderPage();

    await user.type(screen.getByLabelText(/^New password/), 'short');
    await user.type(screen.getByLabelText(/^Confirm new password/), 'short');
    await user.click(screen.getByRole('button', { name: 'Update password' }));

    expect(
      await screen.findByText('Password must be at least 8 characters.'),
    ).toBeInTheDocument();
  });
});
