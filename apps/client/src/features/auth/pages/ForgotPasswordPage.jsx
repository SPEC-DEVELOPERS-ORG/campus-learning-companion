import { useState } from 'react';
import { Link } from 'react-router-dom';
import { TextField } from '../../../shared/components/TextField.jsx';
import { StatusBanner } from '../../../shared/components/StatusBanner.jsx';
import { validateEmail } from '../../../shared/utils/validation.js';
import '../../../shared/components/form.css';

export function ForgotPasswordPage() {
  const [email, setEmail] = useState('');
  const [error, setError] = useState('');
  const [submittedEmail, setSubmittedEmail] = useState('');

  function handleSubmit(event) {
    event.preventDefault();
    const nextError = validateEmail(email);
    setError(nextError);
    if (nextError) return;
    // UI-only: no backend request is sent.
    setSubmittedEmail(email.trim());
  }

  return (
    <div className="auth-card">
      <div className="auth-card-header">
        <p className="eyebrow">Account</p>
        <h1 className="auth-card-title">Reset your password</h1>
        <p className="auth-card-subtitle">Request a password reset link.</p>
      </div>

      {submittedEmail ? (
        <StatusBanner
          variant="success"
          title="Check your email (UI preview)"
          message={`If an account exists for ${submittedEmail}, a reset link will be sent after backend integration is connected.`}
        />
      ) : null}

      <form className="form" onSubmit={handleSubmit} noValidate>
        <TextField
          id="forgot-email"
          label="University email"
          type="email"
          name="email"
          value={email}
          onChange={(e) => {
            setEmail(e.target.value);
            setError('');
            setSubmittedEmail('');
          }}
          placeholder="name@university.edu.et"
          autoComplete="email"
          required
          error={error}
          hint="Enter the email you use for NEXORA."
        />

        <div className="form-actions">
          <button type="submit" className="button button-primary button-block">
            Send reset link
          </button>
          {submittedEmail ? (
            <button
              type="button"
              className="button button-secondary button-block"
              onClick={() => {
                setSubmittedEmail('');
                setEmail('');
                setError('');
              }}
            >
              Use a different email
            </button>
          ) : null}
        </div>

        <p className="form-note">UI preview only: no reset email is sent by this page.</p>
      </form>

      <div className="auth-links">
        <p>
          Remembered it? <Link to="/login">Back to login</Link>
        </p>
      </div>
    </div>
  );
}
