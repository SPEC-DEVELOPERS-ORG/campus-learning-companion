export function Pagination({ meta, onPageChange }) {
  if (!meta || !meta.totalPages || meta.totalPages <= 1) return null;

  const { page, totalPages, total } = meta;

  return (
    <nav className="pagination" aria-label="Request results pages">
      <p className="pagination-info" aria-live="polite">
        Page {page} of {totalPages} · {total} {total === 1 ? 'request' : 'requests'}
      </p>
      <div className="pagination-actions">
        <button
          type="button"
          className="button button-secondary button-small"
          onClick={() => onPageChange(page - 1)}
          disabled={page <= 1}
        >
          Previous
        </button>
        <button
          type="button"
          className="button button-secondary button-small"
          onClick={() => onPageChange(page + 1)}
          disabled={page >= totalPages}
        >
          Next
        </button>
      </div>
    </nav>
  );
}
