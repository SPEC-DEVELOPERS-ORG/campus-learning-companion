import { Link } from 'react-router-dom';
import { StatusBanner } from '../../../shared/components/StatusBanner.jsx';

export function ForgotPasswordPage() {
  return (
    <div className="auth-card">
      <div className="auth-card-header">
        <p className="eyebrow">Account</p>
        <h1 className="auth-card-title">Reset your password</h1>
        <p className="auth-card-subtitle">Request a password reset link.</p>
      </div>

      <StatusBanner
        variant="warning"
        title="Password reset not connected yet"
        message="This flow will be connected after the backend forgot-password contract is confirmed."
      />

      <div className="auth-links">
        <p>
          Remembered it? <Link to="/login">Back to login</Link>
        </p>
      </div>
    </div>
  );
}
