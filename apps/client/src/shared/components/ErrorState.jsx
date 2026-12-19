export function ErrorState({
  title = 'Something went wrong',
  message = 'An unexpected error occurred. Please try again.',
  onRetry = null,
  retryLabel = 'Try again',
}) {
  return (
    <div className="state state-card state-error" role="alert">
      <h2 className="state-title">{title}</h2>
      <p className="state-message">{message}</p>
      {onRetry ? (
        <div className="state-action">
          <button type="button" className="button button-secondary" onClick={onRetry}>
            {retryLabel}
          </button>
        </div>
      ) : null}
    </div>
  );
}
