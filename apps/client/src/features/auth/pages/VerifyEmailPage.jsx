import { useState } from 'react';
import { Link } from 'react-router-dom';
import { StatusBanner } from '../../../shared/components/StatusBanner.jsx';

export function VerifyEmailPage() {
  const [resendMessage, setResendMessage] = useState('');

  function handleResend() {
    // UI-only placeholder: no backend call and no resend contract assumed.
    setResendMessage(
      'Resend verification is not connected yet. This will be enabled after backend contract confirmation.',
    );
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

      <div className="verify-steps" aria-label="Verification steps">
        <ol className="verify-list">
          <li>Check your university email inbox for a NEXORA verification message.</li>
          <li>Open the verification link in that message.</li>
          <li>Return to NEXORA and log in after your email is verified.</li>
        </ol>
      </div>

      {resendMessage ? <StatusBanner variant="info" title="Resend unavailable" message={resendMessage} /> : null}

      <div className="form-actions">
        <button type="button" className="button button-secondary button-block" onClick={handleResend}>
          Resend verification email
        </button>
        <Link to="/login" className="button button-primary button-block">
          Back to login
        </Link>
      </div>

      <p className="form-note">
        UI preview only: this page does not verify tokens or send emails.
      </p>
    </div>
  );
}
