import { useParams } from 'react-router-dom';
import { useAuth } from '../../../shared/auth/AuthContext.jsx';
import { EmptyState } from '../../../shared/components/EmptyState.jsx';
import { StatusBanner } from '../../../shared/components/StatusBanner.jsx';

export function ProfilePage() {
  const { id } = useParams();
  const { isAuthenticated, user } = useAuth();
  const isOwnProfile = !id;

  if (isOwnProfile) {
    return (
      <div className="page-stack">
        <div className="page-header">
          <p className="eyebrow">Profile</p>
          <h1 className="page-title">Your profile</h1>
          <p className="page-lead">Manage your public profile and account details.</p>
        </div>

        <StatusBanner
          variant="info"
          title="Profile integration pending"
          message="Profile data loading/editing will be connected after the /users/me contract is confirmed."
        />

        <div className="info-card">
          <h2 className="info-card-title">Account</h2>
          <p className="info-card-text">
            {isAuthenticated
              ? `Signed in as ${user?.displayName || user?.email || 'current user'}.`
              : 'No active session.'}
          </p>
          <p className="info-card-meta">Private account details are only visible to you.</p>
        </div>
      </div>
    );
  }

  return (
    <div className="page-stack">
      <div className="page-header">
        <p className="eyebrow">Profile</p>
        <h1 className="page-title">Public profile</h1>
        <p className="page-lead">Public profile details are limited by NEXORA privacy rules.</p>
      </div>

      <EmptyState
        title="Public profile not loaded"
        message="Public profile loading will be connected after the backend profile contract is confirmed. No private fields are shown here."
      />
    </div>
  );
}
