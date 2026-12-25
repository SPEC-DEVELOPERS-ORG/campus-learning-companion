import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { PasswordField } from '../../../shared/components/PasswordField.jsx';
import { StatusBanner } from '../../../shared/components/StatusBanner.jsx';
import { validatePassword, validatePasswordMatch } from '../../../shared/utils/validation.js';
import { resetPassword } from '../services/authService.js';
import '../../../shared/components/form.css';

export function ResetPasswordPage() {
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token') || '';
  const [values, setValues] = useState({ password: '', confirmPassword: '' });
  const [errors, setErrors] = useState({});
  const [submitState, setSubmitState] = useState('idle');
  const [submitError, setSubmitError] = useState('');

  function handleChange(event) {
    const { name, value } = event.target;
    const nextValues = { ...values, [name]: value };
    setValues(nextValues);
    setErrors((prev) => {
      const next = { ...prev, [name]: '' };
      // Changing the password can fix (or break) an already-shown mismatch.
      // Revalidate the confirmation only when it was flagged, so new errors
      // are not shown while the user is still typing.
      if (name === 'password' && prev.confirmPassword) {
        next.confirmPassword = validatePasswordMatch(value, nextValues.confirmPassword);
      }
      return next;
    });
    // Keep the pending submit state while a request is in flight so a field
    // edit cannot re-enable submission during a pending request.
    setSubmitState((prev) => (prev === 'submitting' ? prev : 'idle'));
    setSubmitError((prev) => (prev === 'submitting' ? prev : ''));
  }

  async function handleSubmit(event) {
    event.preventDefault();
    if (submitState === 'submitting') {
      return;
    }
    const nextErrors = {
      password: validatePassword(values.password),
      confirmPassword: validatePasswordMatch(values.password, values.confirmPassword),
    };
    setErrors(nextErrors);
    if (nextErrors.password || nextErrors.confirmPassword) {
      setSubmitState('invalid');
      return;
    }

    if (!token) {
      setSubmitState('error');
      setSubmitError('This password reset link is missing its token.');
      return;
    }

    setSubmitState('submitting');
    setSubmitError('');
    try {
      await resetPassword({ token, newPassword: values.password });
      setSubmitState('success');
    } catch (error) {
      setSubmitState('error');
      setSubmitError(error.message || 'Unable to reset password. The link may have expired.');
    }
  }

  return (
    <div className="auth-card">
      <div className="auth-card-header">
        <p className="eyebrow">Account</p>
        <h1 className="auth-card-title">Set a new password</h1>
        <p className="auth-card-subtitle">Choose a new password for your account.</p>
      </div>

      {submitState === 'success' ? (
        <StatusBanner
          variant="success"
          title="Password updated"
          message="Your password has been reset. You can now log in with your new password."
        />
      ) : null}

      {submitState === 'error' ? (
        <StatusBanner variant="error" title="Password reset failed" message={submitError} />
      ) : null}

      {submitState === 'invalid' ? (
        <StatusBanner variant="error" title="Check the form" message="Please fix the highlighted fields." />
      ) : null}

      <form className="form" onSubmit={handleSubmit} noValidate>
        <PasswordField
          id="reset-password"
          label="New password"
          name="password"
          value={values.password}
          onChange={handleChange}
          autoComplete="new-password"
          required
          error={errors.password}
        />

        <PasswordField
          id="reset-confirm-password"
          label="Confirm new password"
          name="confirmPassword"
          value={values.confirmPassword}
          onChange={handleChange}
          autoComplete="new-password"
          required
          error={errors.confirmPassword}
        />

        <div className="form-actions">
          <button
            type="submit"
            className="button button-primary button-block"
            disabled={submitState === 'submitting'}
          >
            {submitState === 'submitting' ? 'Updating…' : 'Update password'}
          </button>
        </div>
      </form>

      <div className="auth-links">
        <p>
          Back to <Link to="/login">login</Link>
        </p>
      </div>
    </div>
  );
}
