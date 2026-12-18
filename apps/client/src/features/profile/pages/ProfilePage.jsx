import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { useAuth } from '../../../shared/auth/AuthContext.jsx';
import { StatusBanner } from '../../../shared/components/StatusBanner.jsx';
import '../../../shared/components/form.css';
import './profile.css';

const DEMO_PROFILE = {
  displayName: 'Sample Student',
  email: 'sample.student@ju.edu.et (private demo value)',
  university: 'Jimma University',
  department: 'Software Engineering',
  role: 'Student',
  githubUrl: 'https://github.com/sample-student',
  isPublic: true,
  projects: [
    {
      title: 'Sample Campus Study Planner',
      course: 'Software Engineering (demo)',
      status: 'In progress',
      githubUrl: 'https://github.com/sample-student/study-planner-demo',
    },
  ],
};

function ProfileField({ label, value }) {
  return (
    <div className="profile-field">
      <dt className="profile-field-label">{label}</dt>
      <dd className="profile-field-value">{value || 'Not provided'}</dd>
    </div>
  );
}

export function ProfilePage() {
  const { id } = useParams();
  const { user } = useAuth();
  const isOwnProfile = !id;
  const [visibility, setVisibility] = useState(DEMO_PROFILE.isPublic);
  const [saveMessage, setSaveMessage] = useState('');

  const profile = {
    ...DEMO_PROFILE,
    displayName: user?.displayName || DEMO_PROFILE.displayName,
  };

  if (isOwnProfile) {
    return (
      <div className="page-stack">
        <div className="page-header">
          <p className="eyebrow">Profile</p>
          <h1 className="page-title">Your profile</h1>
          <p className="page-lead">Manage how you appear on NEXORA.</p>
        </div>

        <StatusBanner
          variant="warning"
          title="Demonstration data"
          message="This page shows sample profile data for UI review only. It is not loaded from or saved to the backend."
        />

        <section className="profile-card">
          <div className="profile-summary">
            <div className="profile-avatar" aria-hidden="true">
              {profile.displayName
                .split(' ')
                .filter(Boolean)
                .slice(0, 2)
                .map((part) => part[0])
                .join('')}
            </div>
            <div>
              <p className="profile-name">{profile.displayName}</p>
              <p className="profile-meta">
                {profile.department} · {profile.university}
              </p>
              <div className="profile-badges">
                <span className="profile-badge">{profile.role}</span>
                <span className={`profile-badge ${visibility ? 'profile-badge-public' : ''}`}>
                  {visibility ? 'Public profile (demo)' : 'Hidden profile (demo)'}
                </span>
              </div>
            </div>
          </div>

          <dl className="profile-fields">
            <ProfileField label="Full name (demo)" value={profile.displayName} />
            <ProfileField label="University (demo)" value={profile.university} />
            <ProfileField label="Department (demo)" value={profile.department} />
            <ProfileField label="GitHub (demo)" value={profile.githubUrl} />
            <ProfileField
              label="Email (private, not shown publicly)"
              value={profile.email}
            />
          </dl>

          <div className="profile-actions">
            <label className="profile-toggle">
              <input
                type="checkbox"
                checked={visibility}
                onChange={(e) => {
                  setVisibility(e.target.checked);
                  setSaveMessage('');
                }}
                disabled
              />
              <span>Make my public profile visible (demo control, disabled)</span>
            </label>

            <button
              type="button"
              className="button button-primary"
              onClick={() =>
                setSaveMessage(
                  'Profile saving is not connected yet. No changes were saved. Backend profile contract confirmation is required.',
                )
              }
              disabled
            >
              Save changes
            </button>

            <p className="form-note">
              Controls are disabled until backend profile endpoints/fields are confirmed.
            </p>
            {saveMessage ? <p className="form-note">{saveMessage}</p> : null}
          </div>
        </section>

        <section className="profile-card">
          <div className="section-header">
            <h2 className="section-title">Projects</h2>
            <p className="section-subtitle">Demonstration project entries only.</p>
          </div>

          {profile.projects.length === 0 ? (
            <p className="state-message">No projects to show.</p>
          ) : (
            <div className="project-list">
              {profile.projects.map((project) => (
                <article className="project-item" key={project.title}>
                  <h3 className="project-title">{project.title}</h3>
                  <p className="project-meta">
                    {project.course} · {project.status}
                  </p>
                  <a className="project-link" href={project.githubUrl} target="_blank" rel="noreferrer">
                    GitHub (demo link)
                  </a>
                </article>
              ))}
            </div>
          )}
        </section>

        <StatusBanner
          variant="info"
          title="Privacy rule"
          message="Public profiles may show display name, university, department, projects, and GitHub links. They must not show email, academic year, semester, or private contact details."
        />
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

      <StatusBanner
        variant="warning"
        title="Demonstration data"
        message="This is sample public profile data for UI review only. No real user profile is loaded."
      />

      <section className="profile-card">
        <div className="profile-summary">
          <div className="profile-avatar" aria-hidden="true">
            SS
          </div>
          <div>
            <p className="profile-name">Sample Student (demo)</p>
            <p className="profile-meta">Software Engineering · Jimma University</p>
          </div>
        </div>

        <dl className="profile-fields">
          <ProfileField label="Display name (demo)" value="Sample Student" />
          <ProfileField label="University (demo)" value="Jimma University" />
          <ProfileField label="Department (demo)" value="Software Engineering" />
          <ProfileField label="GitHub (demo)" value="https://github.com/sample-student" />
        </dl>
      </section>

      <section className="profile-card">
        <div className="section-header">
          <h2 className="section-title">Projects</h2>
          <p className="section-subtitle">Demonstration project entries only.</p>
        </div>
        <div className="project-list">
          <article className="project-item">
            <h3 className="project-title">Sample Campus Study Planner</h3>
            <p className="project-meta">Software Engineering (demo) · In progress</p>
            <span className="form-note">Public-safe demo project information only.</span>
          </article>
        </div>
      </section>
    </div>
  );
}
