import { useState } from 'react';
import { Link } from 'react-router-dom';
import { PasswordField } from '../../../shared/components/PasswordField.jsx';
import { TextField } from '../../../shared/components/TextField.jsx';
import { StatusBanner } from '../../../shared/components/StatusBanner.jsx';
import {
  validateDisplayName,
  validateEmail,
  validatePassword,
  validatePasswordMatch,
} from '../../../shared/utils/validation.js';
import '../../../shared/components/form.css';

export function RegisterPage() {
  const [values, setValues] = useState({
    fullName: '',
    email: '',
    password: '',
    confirmPassword: '',
  });
  const [errors, setErrors] = useState({});
  const [submitState, setSubmitState] = useState('idle'); // idle | invalid | ready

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

  function validate() {
    const nextErrors = {
      fullName: validateDisplayName(values.fullName),
      email: validateEmail(values.email),
      password: validatePassword(values.password),
      confirmPassword: validatePasswordMatch(values.password, values.confirmPassword),
    };
    setErrors(nextErrors);
    return Object.values(nextErrors).every((value) => !value);
  }

  function handleSubmit(event) {
    event.preventDefault();
    if (!validate()) {
      setSubmitState('invalid');
      return;
    }
    // UI-only: no backend call, no fake authentication/session.
    setSubmitState('ready');
  }

  return (
    <div className="auth-card">
      <div className="auth-card-header">
        <p className="eyebrow">Account</p>
        <h1 className="auth-card-title">Create account</h1>
        <p className="auth-card-subtitle">Register with your university email.</p>
      </div>

      {submitState === 'ready' ? (
        <StatusBanner
          variant="info"
          title="Form validated (UI preview)"
          message="Registration is not connected yet. No account was created. Account creation will be connected after backend contract confirmation."
        />
      ) : null}

      {submitState === 'invalid' ? (
        <StatusBanner
          variant="error"
          title="Check the form"
          message="Please fix the highlighted fields before continuing."
        />
      ) : null}

      <form className="form" onSubmit={handleSubmit} noValidate>
        <TextField
          id="register-full-name"
          label="Full name"
          name="fullName"
          value={values.fullName}
          onChange={handleChange}
          placeholder="Your full name"
          autoComplete="name"
          required
          error={errors.fullName}
          hint="Provisional field. Final required fields will follow the confirmed backend contract."
        />

        <TextField
          id="register-email"
          label="University email"
          type="email"
          name="email"
          value={values.email}
          onChange={handleChange}
          placeholder="name@university.edu.et"
          autoComplete="email"
          required
          error={errors.email}
          hint="Use your university email. It will not be shown on your public profile."
        />

        <PasswordField
          id="register-password"
          label="Password"
          name="password"
          value={values.password}
          onChange={handleChange}
          autoComplete="new-password"
          required
          error={errors.password}
          hint="Provisional UI check: minimum 8 characters. Final password policy will follow backend security requirements."
        />

        <PasswordField
          id="register-confirm-password"
          label="Confirm password"
          name="confirmPassword"
          value={values.confirmPassword}
          onChange={handleChange}
          autoComplete="new-password"
          required
          error={errors.confirmPassword}
        />

        <p className="form-note">
          University/department selection is not included yet because the backend contract is not
          confirmed.
        </p>

        <div className="form-actions">
          <button type="submit" className="button button-primary button-block">
            Create account
          </button>
        </div>

        <p className="form-note">
          UI preview only: this form does not create an account or contact the backend.
        </p>
      </form>

      <div className="auth-links">
        <p>
          Already have an account? <Link to="/login">Log in</Link>
        </p>
      </div>
    </div>
  );
}
