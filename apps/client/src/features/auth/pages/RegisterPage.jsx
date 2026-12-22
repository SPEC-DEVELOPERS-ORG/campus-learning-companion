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
import './login.css';
import './register.css';

// Inline SVG icons (the project has no icon library dependency).
function UniversityBadgeIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="15"
      height="15"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M12 3L2 8l10 5 10-5-10-5z" />
      <path d="M6 10.5v5c0 1.66 2.69 3 6 3s6-1.34 6-3v-5" />
    </svg>
  );
}

function AcademicIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="18"
      height="18"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 1-3 3H2z" />
      <path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 0 3 3h7a3 3 0 0 0 3-3V7a3 3 0 0 0-3-3z" />
    </svg>
  );
}

function CollaborationIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="18"
      height="18"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <path d="M23 21v-2a4 4 0 0 0-3-3.87" />
      <path d="M16 3.13a4 4 0 0 1 0 7.75" />
    </svg>
  );
}

function ServicesIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="18"
      height="18"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="3" y="3" width="7" height="7" rx="1.5" />
      <rect x="14" y="3" width="7" height="7" rx="1.5" />
      <rect x="14" y="14" width="7" height="7" rx="1.5" />
      <rect x="3" y="14" width="7" height="7" rx="1.5" />
    </svg>
  );
}

function UserPlusIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      width="18"
      height="18"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M16 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2" />
      <circle cx="8.5" cy="7" r="4" />
      <line x1="20" y1="8" x2="20" y2="14" />
      <line x1="23" y1="11" x2="17" y2="11" />
    </svg>
  );
}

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
    <div className="login-shell">
      {/* Decorative backdrop matching LoginPage */}
      <div className="login-backdrop" aria-hidden="true">
        <span className="login-glow login-glow-left" />
        <span className="login-glow login-glow-right" />
        <span className="login-ring login-ring-outer" />
        <span className="login-ring login-ring-inner" />
        <span className="login-arc" />
      </div>

      <div className="login-container">
        {/* Left welcome section aligned with HomePage and LoginPage */}
        <section className="login-intro" aria-labelledby="register-intro-heading">
          <div className="login-intro-content">
            <p className="login-intro-badge">
              <span className="login-intro-badge-icon" aria-hidden="true">
                <UniversityBadgeIcon />
              </span>
              <span>Jimma University</span>
            </p>

            <h1 id="register-intro-heading" className="login-intro-title">
              Join NEXORA.
            </h1>

            <p className="login-intro-lead">
              Create your campus account to request resources, collaborate with classmates, and stay
              connected.
            </p>

            <ul className="login-benefits">
              <li className="login-benefit">
                <span className="login-benefit-icon" aria-hidden="true">
                  <AcademicIcon />
                </span>
                <span>Academic resources and learning materials.</span>
              </li>
              <li className="login-benefit">
                <span className="login-benefit-icon" aria-hidden="true">
                  <CollaborationIcon />
                </span>
                <span>Campus requests and student collaboration.</span>
              </li>
              <li className="login-benefit">
                <span className="login-benefit-icon" aria-hidden="true">
                  <ServicesIcon />
                </span>
                <span>Connected university services.</span>
              </li>
            </ul>

            <Link to="/" className="register-back-link">
              ← Back to home
            </Link>
          </div>
        </section>

        {/* Right registration card with curved royal-blue wave cap */}
        <section className="login-panel" aria-label="Create account">
          <div className="login-card register-card">
            <div className="login-card-cap" aria-hidden="true">
              <svg
                className="login-card-wave"
                viewBox="0 0 420 76"
                preserveAspectRatio="none"
              >
                <path
                  d="M0 0H420V60C342 36 276 28 210 28C144 28 78 36 0 60V0Z"
                  fill="url(#nexora-register-cap-gradient)"
                />
                <defs>
                  <linearGradient id="nexora-register-cap-gradient" x1="0" y1="0" x2="420" y2="76">
                    <stop offset="0%" stopColor="#0824a8" />
                    <stop offset="50%" stopColor="#1646e6" />
                    <stop offset="100%" stopColor="#0a2ec0" />
                  </linearGradient>
                </defs>
              </svg>
            </div>

            <div className="login-card-body">
              <div className="login-card-header">
                {/* Circular placeholder monogram: no verified Jimma University
                    logo asset is present in this repository. */}
                <div className="login-logo-ring" aria-hidden="true">
                  <span className="login-logo">JU</span>
                </div>
                <p className="login-card-brand">NEXORA</p>
                <p className="login-subtitle">Create your campus account.</p>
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

              <form className="form login-form" onSubmit={handleSubmit} noValidate>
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
                  placeholder="Minimum 8 characters"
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
                  placeholder="Re-enter your password"
                  autoComplete="new-password"
                  required
                  error={errors.confirmPassword}
                />

                <p className="field-note-inline">
                  University/department selection is not included yet because the backend contract
                  is not confirmed.
                </p>

                <button type="submit" className="login-button">
                  <UserPlusIcon />
                  <span>Create account</span>
                </button>
              </form>

              <p className="form-note register-disclaimer">
                UI preview only: this form does not create an account or contact the backend.
              </p>

              <div className="auth-links">
                <p>
                  Already have an account? <Link to="/login">Log in</Link>
                </p>
              </div>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
