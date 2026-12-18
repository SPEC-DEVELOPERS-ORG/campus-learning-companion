import { Link } from 'react-router-dom';
import { StatusBanner } from '../../../shared/components/StatusBanner.jsx';

export function RegisterPage() {
  return (
    <div className="auth-card">
      <div className="auth-card-header">
        <p className="eyebrow">Account</p>
        <h1 className="auth-card-title">Create account</h1>
        <p className="auth-card-subtitle">Register with your university email.</p>
      </div>

      <StatusBanner
        variant="warning"
        title="Registration not connected yet"
        message="The registration form will be enabled after the backend contract confirms required fields, email verification flow, and endpoint details."
      />

      <div className="auth-links">
        <p>
          Already have an account? <Link to="/login">Log in</Link>
        </p>
      </div>
    </div>
  );
}
