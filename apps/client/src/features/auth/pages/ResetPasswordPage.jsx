import { useState } from 'react';
import { Link } from 'react-router-dom';
import { PasswordField } from '../../../shared/components/PasswordField.jsx';
import { StatusBanner } from '../../../shared/components/StatusBanner.jsx';
import { validatePassword, validatePasswordMatch } from '../../../shared/utils/validation.js';
import '../../../shared/components/form.css';

export function ResetPasswordPage() {
  const [values, setValues] = useState({ password: '', confirmPassword: '' });
  const [errors, setErrors] = useState({});
  const [submitState, setSubmitState] = useState('idle');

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
    setSubmitState('idle');
  }

  function handleSubmit(event) {
    event.preventDefault();
    const nextErrors = {
      password: validatePassword(values.password),
      confirmPassword: validatePasswordMatch(values.password, values.confirmPassword),
    };
    setErrors(nextErrors);
    if (nextErrors.password || nextErrors.confirmPassword) {
      setSubmitState('invalid');
      return;
    }
    // UI-only: no token handling, no backend request.
    setSubmitState('ready');
  }

  return (
    <div className="auth-card">
      <div className="auth-card-header">
        <p className="eyebrow">Account</p>
        <h1 className="auth-card-title">Set a new password</h1>
        <p className="auth-card-subtitle">Choose a new password for your account.</p>
      </div>

      {submitState === 'ready' ? (
        <StatusBanner
          variant="info"
          title="Password form validated (UI preview)"
          message="Password reset is not connected yet. No password was changed. This will be enabled after backend reset-token and endpoint confirmation."
        />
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
          hint="Provisional UI check: minimum 8 characters. Final password policy will follow backend security requirements."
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
          <button type="submit" className="button button-primary button-block">
            Update password
          </button>
        </div>

        <p className="form-note">
          UI preview only: this page does not read a reset token or contact the backend.
        </p>
      </form>

      <div className="auth-links">
        <p>
          Back to <Link to="/login">login</Link>
        </p>
      </div>
    </div>
  );
}
