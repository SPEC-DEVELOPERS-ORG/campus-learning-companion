import { Link } from 'react-router-dom';
import { StatusBanner } from '../../../shared/components/StatusBanner.jsx';

export function LoginPage() {
  return (
    <div className="auth-card">
      <div className="auth-card-header">
        <p className="eyebrow">Account</p>
        <h1 className="auth-card-title">Log in</h1>
        <p className="auth-card-subtitle">Access your NEXORA account.</p>
      </div>

      <StatusBanner
        variant="warning"
        title="Sign-in not connected yet"
        message="The login form will be enabled after the backend authentication contract is confirmed by Fuad.S."
      />

      <div className="auth-links">
        <p>
          Need an account? <Link to="/register">Create one</Link>
        </p>
        <p>
          Forgot your password? <Link to="/forgot-password">Reset it</Link>
        </p>
      </div>
    </div>
  );
}
