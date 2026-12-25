import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { PasswordField } from '../../../shared/components/PasswordField.jsx';
import { TextField } from '../../../shared/components/TextField.jsx';
import { StatusBanner } from '../../../shared/components/StatusBanner.jsx';
import {
  validateEmail,
  validatePassword,
  validatePasswordMatch,
} from '../../../shared/utils/validation.js';
import {
  resendVerificationEmail,
  verifyEmail,
} from '../services/authService.js';
import '../../../shared/components/form.css';

export function VerifyEmailPage() {
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token') || '';
  const [values, setValues] = useState({ password: '', confirmPassword: '' });
  const [errors, setErrors] = useState({});
  const [submitState, setSubmitState] = useState('idle');
  const [submitError, setSubmitError] = useState('');

  const [resendValues, setResendValues] = useState({ email: '', universityId: '' });
  const [resendErrors, setResendErrors] = useState({});
  const [resendState, setResendState] = useState('idle');
  const [resendMessage, setResendMessage] = useState('');

  function handleChange(event) {
    const { name, value } = event.target;
    const nextValues = { ...values, [name]: value };
    setValues(nextValues);
    setErrors((prev) => {
      const next = { ...prev, [name]: '' };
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
    if (!token) {
      setSubmitState('error');
      setSubmitError('This verification link is missing its token.');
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

    setSubmitState('submitting');
    setSubmitError('');
    try {
      await verifyEmail({ token, password: values.password });
      setSubmitState('success');
    } catch (error) {
      setSubmitState('error');
      setSubmitError(error.message || 'Unable to verify email. Please try again.');
    }
  }

  function handleResendChange(event) {
    const { name, value } = event.target;
    setResendValues((prev) => ({ ...prev, [name]: value }));
    setResendErrors((prev) => ({ ...prev, [name]: '' }));
    // Keep the pending resend state while a request is in flight.
    setResendState((prev) => (prev === 'submitting' ? prev : 'idle'));
    setResendMessage((prev) => (prev === 'submitting' ? prev : ''));
  }

  async function handleResend(event) {
    event.preventDefault();
    if (resendState === 'submitting') {
      return;
    }
    const emailError = validateEmail(resendValues.email);
    const universityId = resendValues.universityId.trim();
    const universityIdError = /^[a-fA-F0-9]{24}$/.test(universityId)
      ? ''
      : 'Enter the 24-character university ID.';
    const nextErrors = { email: emailError, universityId: universityIdError };
    setResendErrors(nextErrors);
    if (emailError || universityIdError) {
      setResendState('invalid');
      return;
    }

    setResendState('submitting');
    setResendMessage('');
    try {
      const data = await resendVerificationEmail({
        email: resendValues.email.trim(),
        universityId,
      });
      setResendState('success');
      setResendMessage(
        data?.message ||
          'If an unverified account with that email exists, a verification email has been sent.'
      );
    } catch (error) {
      setResendState('error');
      setResendMessage(error.message || 'Unable to request a new verification email.');
    }
  }

  return (
    <div className="auth-card">
      <div className="auth-card-header">
        <p className="eyebrow">Account</p>
        <h1 className="auth-card-title">Verify your email</h1>
        <p className="auth-card-subtitle">
          University email verification is required before you can access protected NEXORA features.
        </p>
      </div>

      {submitState === 'success' ? (
        <StatusBanner
          variant="success"
          title="Email verified"
          message="Your email has been verified. You can now log in with the password you just set."
        />
      ) : null}

      {submitState === 'error' ? (
        <StatusBanner variant="error" title="Verification failed" message={submitError} />
      ) : null}

      {submitState === 'invalid' ? (
        <StatusBanner variant="error" title="Check the form" message="Please fix the highlighted fields." />
      ) : null}

      {token ? (
        <form className="form" onSubmit={handleSubmit} noValidate>
          <p className="form-note">
            Choose the password you will use to sign in. Setting it here confirms you control the
            mailbox that received the link.
          </p>
          <PasswordField
            id="verify-password"
            label="Password"
            name="password"
            value={values.password}
            onChange={handleChange}
            autoComplete="new-password"
            required
            error={errors.password}
          />
          <PasswordField
            id="verify-confirm-password"
            label="Confirm password"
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
              {submitState === 'submitting' ? 'Verifying…' : 'Verify email'}
            </button>
          </div>
        </form>
      ) : (
        <div className="verify-steps" aria-label="Verification steps">
          <ol className="verify-list">
            <li>Check your university email inbox for a NEXORA verification message.</li>
            <li>Open the verification link in that message and choose your password.</li>
            <li>Return to NEXORA and log in after your email is verified.</li>
          </ol>
        </div>
      )}

      {resendState === 'success' || resendState === 'error' ? (
        <StatusBanner
          variant={resendState === 'success' ? 'info' : 'error'}
          title={resendState === 'success' ? 'Resend requested' : 'Resend failed'}
          message={resendMessage}
        />
      ) : null}

      <form className="form" onSubmit={handleResend} noValidate>
        <p className="form-note">Need a new link? Request one below.</p>
        <TextField
          id="verify-resend-email"
          label="University email"
          type="email"
          name="email"
          value={resendValues.email}
          onChange={handleResendChange}
          autoComplete="email"
          required
          error={resendErrors.email}
        />
        <TextField
          id="verify-resend-university"
          label="University ID"
          name="universityId"
          value={resendValues.universityId}
          onChange={handleResendChange}
          required
          error={resendErrors.universityId}
        />
        <div className="form-actions">
          <button
            type="submit"
            className="button button-secondary button-block"
            disabled={resendState === 'submitting'}
          >
            {resendState === 'submitting' ? 'Requesting…' : 'Resend verification email'}
          </button>
          <Link to="/login" className="button button-primary button-block">
            Back to login
          </Link>
        </div>
      </form>
    </div>
  );
}
