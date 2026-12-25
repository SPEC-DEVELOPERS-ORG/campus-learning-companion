import { useState } from 'react';
import { Link } from 'react-router-dom';
import { getErrorMessage } from '../../../shared/utils/errors.js';
import { formatDate } from '../utils/format.js';
import { getWantedTypeLabel, REQUEST_LIMITS } from '../requestConstants.js';
import { downloadResourceFile, safeExternalUrl } from '../utils/resourceLinks.js';
import { StatusBadge } from './StatusBadge.jsx';

/**
 * Approved resource from GET /requests/similar.
 * Video resources open their external URL; file-backed resources download
 * through the authenticated API. No Library detail route is assumed.
 */
function ResourceItem({ resource, courseLabelFor }) {
  const [downloadState, setDownloadState] = useState('idle'); // idle | downloading | error
  const [downloadError, setDownloadError] = useState('');
  const externalUrl = resource.type === 'video' ? safeExternalUrl(resource.externalUrl) : null;

  const handleDownload = async () => {
    setDownloadState('downloading');
    setDownloadError('');
    try {
      await downloadResourceFile(resource.downloadPath, resource.title || 'resource');
      setDownloadState('idle');
    } catch (error) {
      setDownloadState('error');
      setDownloadError(getErrorMessage(error, 'Could not download the file.'));
    }
  };

  return (
    <article className="similar-item">
      <p className="similar-item-title">{resource.title || 'Untitled resource'}</p>
      <p className="similar-item-meta">
        {getWantedTypeLabel(resource.type)} · {courseLabelFor(resource.courseId)}
      </p>

      {resource.type === 'video' ? (
        externalUrl ? (
          <a
            className="resource-action"
            href={externalUrl}
            target="_blank"
            rel="noopener noreferrer"
          >
            Watch video
          </a>
        ) : (
          <p className="form-note">Video link unavailable.</p>
        )
      ) : null}

      {resource.type !== 'video' && resource.downloadPath ? (
        <div className="resource-actions">
          <button
            type="button"
            className="button button-secondary button-small"
            onClick={handleDownload}
            disabled={downloadState === 'downloading'}
          >
            {downloadState === 'downloading' ? 'Downloading…' : 'Download file'}
          </button>
          {downloadState === 'error' ? (
            <p className="field-error" role="alert">
              {downloadError}
            </p>
          ) : null}
        </div>
      ) : null}
    </article>
  );
}

/**
 * "Before you post" panel from GET /requests/similar.
 * Renders Similar Requests and Existing Resources as two independent sections,
 * each capped at five items. Purely presentational; the page owns fetching.
 */
export function SimilarRequests({
  similarRequests = [],
  existingResources = [],
  loading = false,
  error = null,
  courseLabelFor = () => 'Unknown course',
}) {
  const requests = similarRequests.slice(0, REQUEST_LIMITS.SIMILAR_RESULTS_LIMIT);
  const resources = existingResources.slice(0, REQUEST_LIMITS.SIMILAR_RESULTS_LIMIT);

  return (
    <section
      className="similar-panel"
      aria-live="polite"
      aria-label="Similar requests and existing resources"
    >
      <h2 className="section-title">Before you post</h2>

      {loading ? <p className="form-note">Checking for similar requests and resources…</p> : null}

      {error ? (
        <p className="field-error" role="alert">
          {error}
        </p>
      ) : null}

      {!loading && !error ? (
        <>
          <div className="similar-category" aria-label="Similar requests">
            <h3 className="similar-category-title">Similar requests</h3>
            {requests.length === 0 ? (
              <p className="form-note">No similar requests found.</p>
            ) : (
              <>
                <p className="form-note">
                  Someone may already be asking for this. Vote on an existing request instead of
                  creating a duplicate.
                </p>
                <ul className="similar-list">
                  {requests.map((item) => (
                    <li key={item.id}>
                      <article className="similar-item">
                        <Link className="similar-item-title" to={`/requests/${item.id}`}>
                          {item.title}
                        </Link>
                        <p className="similar-item-meta">
                          <StatusBadge status={item.status} /> {courseLabelFor(item.courseId)} ·{' '}
                          {item.voteCount} {item.voteCount === 1 ? 'vote' : 'votes'} ·{' '}
                          {formatDate(item.createdAt)}
                        </p>
                      </article>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>

          <div className="similar-category" aria-label="Existing resources">
            <h3 className="similar-category-title">Existing resources</h3>
            {resources.length === 0 ? (
              <p className="form-note">No existing resources found.</p>
            ) : (
              <>
                <p className="form-note">
                  Approved resources already in the library. Open one before uploading a duplicate.
                </p>
                <ul className="similar-list">
                  {resources.map((resource) => (
                    <li key={resource.id}>
                      <ResourceItem resource={resource} courseLabelFor={courseLabelFor} />
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>
        </>
      ) : null}
    </section>
  );
}
