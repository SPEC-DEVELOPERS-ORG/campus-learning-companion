import { Link } from 'react-router-dom';
import { StatusBanner } from '../../../shared/components/StatusBanner.jsx';

export function VerifyEmailPage() {
  return (
    <div className="auth-card">
      <div className="auth-card-header">
        <p className="eyebrow">Account</p>
        <h1 className="auth-card-title">Verify your email</h1>
        <p className="auth-card-subtitle">Email verification is required before protected access.</p>
      </div>

      <StatusBanner
        variant="info"
        title="Verification pending backend contract"
        message="This page will handle verification status and token confirmation once the backend verification endpoint and link format are confirmed."
      />

      <div className="auth-links">
        <p>
          Back to <Link to="/login">login</Link>
        </p>
      </div>
    </div>
  );
}
