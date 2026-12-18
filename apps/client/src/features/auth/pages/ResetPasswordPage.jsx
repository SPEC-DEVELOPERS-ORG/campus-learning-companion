import { Link } from 'react-router-dom';
import { StatusBanner } from '../../../shared/components/StatusBanner.jsx';

export function ResetPasswordPage() {
  return (
    <div className="auth-card">
      <div className="auth-card-header">
        <p className="eyebrow">Account</p>
        <h1 className="auth-card-title">Set a new password</h1>
        <p className="auth-card-subtitle">Use the reset link sent to your email.</p>
      </div>

      <StatusBanner
        variant="warning"
        title="Password reset not connected yet"
        message="This page will accept a confirmed reset token and new password once the backend contract is finalized."
      />

      <div className="auth-links">
        <p>
          Back to <Link to="/login">login</Link>
        </p>
      </div>
    </div>
  );
}
