import { useState } from 'react';
import { Link } from 'react-router-dom';
import { PasswordField } from '../../../shared/components/PasswordField.jsx';
import { TextField } from '../../../shared/components/TextField.jsx';
import { StatusBanner } from '../../../shared/components/StatusBanner.jsx';
import { validateEmail, validatePassword } from '../../../shared/utils/validation.js';
import '../../../shared/components/form.css';

export function LoginPage() {
  const [values, setValues] = useState({ email: '', password: '' });
  const [errors, setErrors] = useState({});
  const [submitState, setSubmitState] = useState('idle'); // idle | invalid | ready

  function handleChange(event) {
    const { name, value } = event.target;
    setValues((prev) => ({ ...prev, [name]: value }));
    setErrors((prev) => ({ ...prev, [name]: '' }));
    setSubmitState('idle');
  }

  function validate() {
    const nextErrors = {
      email: validateEmail(values.email),
      password: validatePassword(values.password),
    };
    setErrors(nextErrors);
    return !nextErrors.email && !nextErrors.password;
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
        <h1 className="auth-card-title">Log in</h1>
        <p className="auth-card-subtitle">Access your NEXORA account.</p>
      </div>

      {submitState === 'ready' ? (
        <StatusBanner
          variant="info"
          title="Form validated (UI preview)"
          message="Sign-in is not connected yet. No account was signed in. Backend authentication will be connected after contract confirmation."
        />
      ) : null}

      {submitState === 'invalid' ? (
        <StatusBanner
          variant="error"
          title="Check the form"
          message="Please fix the highlighted fields and try again."
        />
      ) : null}

      <form className="form" onSubmit={handleSubmit} noValidate>
        <TextField
          id="login-email"
          label="University email"
          type="email"
          name="email"
          value={values.email}
          onChange={handleChange}
          placeholder="name@university.edu.et"
          autoComplete="email"
          required
          error={errors.email}
          hint="Use the university email associated with your account."
        />

        <PasswordField
          id="login-password"
          label="Password"
          name="password"
          value={values.password}
          onChange={handleChange}
          autoComplete="current-password"
          required
          error={errors.password}
          hint="Password rules shown here are provisional UI checks only."
        />

        <div className="auth-inline-link">
          <Link to="/forgot-password">Forgot password?</Link>
        </div>

        <div className="form-actions">
          <button type="submit" className="button button-primary button-block">
            Log in
          </button>
        </div>

        <p className="form-note">
          UI preview only: this form does not sign you in or contact the backend.
        </p>
      </form>

      <div className="auth-links">
        <p>
          Need an account? <Link to="/register">Create one</Link>
        </p>
      </div>
    </div>
  );
}
